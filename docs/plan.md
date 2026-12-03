# Finemix — Plan de réalisation

> Document de travail dérivé de [specifications.md](./specifications.md), mis à jour avec les décisions validées le 2026-11-23 (voir [§9](#9-décisions-validées)).
> Les points marqués **(implicite)** ne sont pas écrits dans les specs mais en découlent ; ceux marqués **(hypothèse)** restent à confirmer.

---

## 1. Ce que je comprends du besoin

Finemix est un **clone gratuit de Finary, à usage strictement personnel** (un seul utilisateur), en **français** et en **EUR**.

| Pilier | Besoin | Ce que ça implique |
|---|---|---|
| **Budget** | Entrées et sorties d'argent dans un graphe, revenus à gauche, puis 2 niveaux de catégories au maximum | Un **diagramme de Sankey** : revenus → budget → catégories → sous-catégories **(implicite)** |
| **Catégorisation** | Les dépenses arrivent dans « Dépenses inconnues ». Quand l'utilisateur en déplace une, toutes les dépenses « identiques » passées et futures suivent | Un **moteur de règles** basé sur un libellé bancaire normalisé, pas sur le montant **(implicite)** |
| **Patrimoine** | Rendement des investissements à partir des montants investis et de leurs dates | Un historique d'opérations datées + des cours publics → plus-values et rendement annualisé **(implicite)** |
| **Objectifs** | Objectifs d'épargne **et** plafonds de dépenses par catégorie | Progression, projection et alertes de dépassement |

**Périmètre réel :**
- **LCL** : banque principale (compte courant + Livret A).
- **Trade Republic** : épargne et investissement (compte espèces rémunéré + titres).

Le multi-banques reste possible dans le modèle, mais seuls ces deux établissements sont développés et testés.

### Conséquences implicites importantes

1. **Pas de synchronisation bancaire en arrière-plan.** Sans serveur qui stocke les données, les comptes se rafraîchissent **à l'ouverture de l'app**.
2. **Risque de perte des données.** Le navigateur peut vider l'IndexedDB. Il faut donc un **export/import de sauvegarde JSON** dès le départ et demander le stockage persistant (`navigator.storage.persist()`).
3. **Virements internes.** Un virement LCL courant → Livret A ou → Trade Republic n'est pas une « dépense » classique. Il doit apparaître comme **Épargne** et non comme une dépense inconnue. Or, côté LCL, ces virements portent **ton propre nom** (`VIR INST <TON NOM>`) et non « Trade Republic » : ils se reconnaissent par **appariement** avec l'import Trade Republic (§4.2).
4. **PSD2 ne couvre pas les titres.** Les positions Trade Republic passent par l'**export CSV officiel** de Trade Republic (voir §4.5).

---

## 2. Contraintes structurantes et choix qui en découlent

### 2.1 Une URL publique pour un usage personnel

L'app sera accessible à tous sur `finemix.vercel.app`. **Ce n'est pas un problème**, à condition de respecter ces principes :

- **Le déploiement ne contient aucune donnée.** C'est une SPA statique. Un visiteur ouvre une app vide, et ce qu'il y saisirait resterait dans *son* navigateur.
- **Aucun secret dans Vercel.** Les identifiants Enable Banking ne sont **pas** des variables d'environnement. S'ils l'étaient, n'importe quel visiteur pourrait faire appeler l'API bancaire avec ta clé. Ils sont stockés uniquement dans ton navigateur (BYOK) et chiffrés par la phrase secrète.
- **Les routes `/api/*` sont des proxys limités** :
  - liste blanche d'hôtes et de chemins (Enable Banking, Yahoo Finance) ;
  - vérification de l'en-tête `Origin` ;
  - aucun log de contenu.
  Sans la clé privée, un tiers ne peut rien en tirer.
- **Sync (phase 5) :** les inscriptions Supabase sont **désactivées** une fois ton compte créé. Personne d'autre ne peut s'inscrire.
- Option ultérieure : la protection par mot de passe Vercel n'existe pas pour la production en Hobby. Un écran de verrouillage local (phrase secrète) suffit.

### 2.2 Connexion bancaire gratuite

Un particulier ne peut pas appeler directement les API PSD2 des banques : il faut un agrégateur agréé.

| Agrégateur | Gratuit ? | Remarque |
|---|---|---|
| **Enable Banking** | ✅ Oui, en **mode « restreint »** pour un usage personnel, sur ses propres comptes liés | **Choix retenu.** Ton cas d'usage correspond exactement aux CGU. |
| GoCardless Bank Account Data (ex-Nordigen) | ❌ Inscriptions fermées | — |
| Powens, Bridge, Tink, TrueLayer, Plaid | ❌ Payant | — |

**À vérifier au début de la phase 2**, dans la liste des banques d'Enable Banking :
- **LCL** : le compte courant est quasi certain. Le **Livret A** n'est pas un compte de paiement, donc pas forcément exposé.
- **Trade Republic** : **disponible en BETA** chez Enable Banking (constaté le 2026-11-23). Utile pour le **compte espèces** : solde et virements à jour sans export manuel, donc appariement automatique avec LCL. Les **titres (PEA)** ne sont pas couverts par PSD2 et restent importés par CSV (§4.5). Comme le connecteur est en BETA, l'import CSV reste la référence en cas de panne.

Repli : import de fichiers.

### 2.3 Hébergement Vercel Hobby

- App en **SPA** (`ssr: false`).
- Les **server routes Nitro** sont des fonctions serverless **sans état**, utilisées uniquement comme proxy CORS (voir §2.1).
- Le JWT Enable Banking (RS256) est **signé dans le navigateur** avec WebCrypto. La clé privée ne quitte jamais l'appareil.
- Usage non commercial : compatible avec l'offre Hobby.

### 2.4 Synchronisation entre appareils

- **Supabase** (offre gratuite : Auth + Postgres).
- **Chiffrement de bout en bout par phrase secrète** (AES-GCM, clé dérivée par PBKDF2). Le serveur ne voit que des blobs chiffrés. **Phrase perdue = données cloud irrécupérables** ; il reste les données locales et les sauvegardes JSON.
- Limite de l'offre gratuite : mise en pause après 7 jours d'inactivité, réactivable depuis le dashboard Supabase.

---

## 3. Architecture technique

```
┌──────────────────────── Navigateur (PWA) ────────────────────────┐
│  Nuxt UI (pages, composants)                                     │
│      │                                                           │
│  Composables métier (budget, règles, patrimoine, objectifs)      │
│      │                                                           │
│  Dexie.js ── IndexedDB (source de vérité locale)                 │
│      │                         │                                 │
│  Connecteurs : CSV LCL, CSV Trade Republic,                      │
│                Enable Banking (JWT signé en local), cours        │
│      │                         │                                 │
│  Moteur de sync (chiffrement E2E) ───────────────┐               │
└──────┼───────────────────────────────────────────┼───────────────┘
       │ HTTPS                                     │
┌──────▼─────────── Vercel (fonctions sans état) ┐ │
│ /api/eb/**      → proxy api.enablebanking.com  │ │
│ /api/quotes/**  → proxy Yahoo Finance          │ │
└────────────────────────────────────────────────┘ │
                                    ┌──────────────▼───────────┐
                                    │ Supabase (Auth + blobs   │
                                    │ chiffrés) — phase 5      │
                                    └──────────────────────────┘
```

### 3.1 Stack

| Besoin | Choix | Pourquoi |
|---|---|---|
| Framework / UI | Nuxt 4 + Nuxt UI 4 | Déjà en place. Composants dashboard (`UDashboardGroup`, `UDashboardSidebar`…). |
| Stockage local | **Dexie.js** (IndexedDB) | Requêtes indexées, `liveQuery` réactif, migrations de schéma. |
| Graphiques | **vue-echarts** (ECharts) | Sankey, courbes, camemberts et barres dans une seule lib. |
| Dates | `date-fns` (locale `fr`) | Léger. |
| Parsing CSV | `papaparse` | Gère les encodages et le séparateur `;` des exports français. |
| PWA / offline | `@vite-pwa/nuxt` | App installable sur téléphone et PC. |
| Tests | Vitest | Toute la logique métier est pure et testable. |
| Sync (phase 5) | Supabase JS | Auth + stockage gratuits. |

Conventions :

- Montants en **centimes (entiers)**, en **EUR uniquement**, sans gestion de devises. Les cours sont récupérés sur une cotation en EUR (voir §4.3).
- Interface en **français uniquement**, sans module i18n. Formatage via `Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })`.
- Dates au format ISO `YYYY-MM-DD`.

### 3.2 Modèle de données (IndexedDB)

```ts
Institution   { id, name /* 'LCL' | 'Trade Republic' | … */, provider: 'enablebanking' | 'file' | 'manual', aspspName?, logo? }
Connection    { id, institutionId, sessionId, validUntil, lastSyncAt }          // session Enable Banking
Account       { id, institutionId, connectionId?, externalId? /* ex. TR : 'DEFAULT' | 'PEA' */, name,
                type: 'checking' | 'savings' | 'brokerage' | 'crypto' | 'real_estate' | 'loan' | 'other',
                balance, balanceAt,
                includeInBudget: boolean }   // true uniquement pour le compte courant LCL
Transaction   { id, accountId, externalId?, hash,                               // hash = dédoublonnage
                date /* date d'opération : date CB si présente */, bookingDate /* date de débit */,
                amount /* centimes, signé */, rawLabel, merchantKey, counterparty?,
                categoryId, categorySource: 'default' | 'rule' | 'manual', ruleId?,
                transferPairId?, note? }
Category      { id, name, parentId? /* profondeur max 2 */, kind: 'income' | 'expense' | 'savings',
                icon, color, monthlyLimit? /* plafond, centimes */,
                system?: 'unknown_expense' | 'unknown_income' | 'savings' | 'savings_withdrawal' | 'internal_transfer' }
Rule          { id, match: { type: 'merchantKey' | 'contains' | 'regex', value },
                direction: 'in' | 'out' | 'any', accountId?, categoryId, priority, createdAt }
Holding       { id, accountId, assetType: 'stock' | 'etf' | 'crypto' | 'real_estate' | 'other',
                isin?, symbol?, coingeckoId?, name, quantity, manualPrice? }
Operation     { id, holdingId, date, type: 'buy' | 'sell' | 'dividend' | 'fee' | 'interest' | 'valuation',
                quantity?, unitPrice?, amount /* centimes */, source: 'tr_csv' | 'manual' }
PriceQuote    { key /* symbol|date */, symbol, date, close }                    // cache, EUR
Goal          { id, name, targetAmount, targetDate?, accountIds[], startAmount?, icon, color }
NetWorthSnapshot { date, total, byType }                                        // historique du patrimoine
Settings      { key, value }                                                    // identifiants EB chiffrés, préférences
SyncMeta      { table, id, updatedAt, deleted }                                 // phase 5
```

---

## 4. Spécifications fonctionnelles détaillées

### 4.1 Budget — Sankey

**Périmètre :** le **compte courant LCL** et le **compte espèces Trade Republic** alimentent le budget (`includeInBudget`) : ils sont traités comme un seul compte, et les virements entre eux sont masqués (virements internes). Le Livret A et le PEA sont les destinations d'épargne (décision du 2026-11-23, qui remplace « LCL → TR = Épargne »).

```
[Salaire]──────────┐                  ┌─[Logement]────┬─[Loyer]
[Virements         │                  ├─[Abonnements]─┬─[Spotify]
  entrants]────────┼──▶ [Revenus] ────┤               └─[Netflix]
[Retrait           │                  ├─[Voiture]─────┬─[Carburant]
  d'épargne]───────┤                  │               └─[Assurance]
[Autres entrées]───┘                  ├─[Dépenses inconnues]
                                      └─[Épargne]─────┬─[PEA]
                                                      ├─[Livret A]
                                                      └─[Non dépensé]
```

- **Épargne et retrait d'un même compte se compensent** sur la période (ex. −300 € vers le Livret A puis +300 € en retour = rien). Le solde net apparaît en « Épargne / <compte> » s'il est négatif pour le courant, en « Retrait d'épargne / <compte> » sinon.
- **Colonne gauche :**
  - un nœud par source de revenus, reconnue par une règle « entrée » (ex. `VIREMENT EMPLOYEUR` → Salaire, `VIREMENT CAF DE DEPARTEMENT` → Aides CAF, `VIR.PERMANENT XXXXX` → Aide familiale) ;
  - « Virements entrants » ;
  - « Retrait d'épargne » (virement Livret A → courant, ou PEA → TR espèces) ;
  - « Autres entrées ».
- **Si les sorties dépassent les entrées**, un nœud **« Déficit »** apparaît à gauche et « Non dépensé » disparaît.
- **Au plus 2 niveaux à droite** : catégorie → sous-catégorie.
- **Épargne** est une catégorie système avec trois sous-catégories :
  - **Trade Republic** : les virements LCL → TR, reconnus par appariement avec l'import TR (§4.2) ;
  - **Livret A** : les virements courant → Livret A ;
  - **Non dépensé** : le reste, soit entrées − sorties, s'il est positif.
- **Sélecteur de période** : **Mois en cours** (par défaut) · **3 derniers mois** · **6 derniers mois** · **12 derniers mois**. Les périodes de plusieurs mois incluent le mois en cours : « 3 derniers mois » au 23/11 couvre du 01/09 au 30/11.
- Sur une période de plusieurs mois, les montants sont affichés en **moyenne mensuelle** par défaut, avec une bascule vers le **total**.
- **Rattachement au mois** : par date d'opération. Un paiement CB du 30/10 débité le 02/11 compte en octobre.
- **Interactions** : un clic sur un nœud ouvre la liste filtrée des transactions.

Vues complémentaires :

- **Évolution** : barres mensuelles entrées, dépenses et épargne, sur la période du sélecteur, avec **6 mois minimum** pour garder une tendance lisible en « Mois en cours ».
- **Moyenne mensuelle** : divisée par le nombre de mois de la période **couverts par des données** (pas par 12 si un seul mois a été importé).
- **Liste des transactions** : filtres, recherche, recatégorisation.

### 4.2 Catégorisation par règles (cœur du produit)

**Normalisation du libellé → `merchantKey`**, à mettre au point **sur les libellés LCL réels** :

```
"CB  KFC NANTES       01/11/26"         → "KFC NANTES"
"CB  LECLERC ATLANTIS 02/11/26"         → "LECLERC ATLANTIS"
"CB  LECLERC STATION  06/11/26"         → "LECLERC STATION"   (≠ courses : bonne séparation)
"CB  SUMUP*CAFEDUQUAI 02/11/26"         → "SUMUP CAFEDUQUAI"
"PRLV SEPA MATMUT 76030 ROUEN CEDE"     → "MATMUT ROUEN CEDE"
"PRLV SEPA Pathe CinePass"              → "PATHE CINEPASS"     (≠ "PATHE ATLANTIS" en CB)
"VIREMENT CAF DE DEPARTEMENT"           → "CAF DE DEPARTEMENT"
"VIR INST YYYYY YYYYY"                  → "YYYYY YYYYY"
```

Étapes :
1. passage en majuscules et suppression des accents ;
2. retrait des préfixes bancaires (`CB`, `PRLV SEPA`, `VIR INST`, `VIR SEPA`, `VIR.PERMANENT`, `VIREMENT`…) ;
3. retrait de la date carte finale `JJ/MM/AA`, conservée comme date d'opération ;
4. retrait des nombres isolés de 4 chiffres ou plus ;
5. remplacement de la ponctuation (`*`, `.`) par des espaces, puis réduction des espaces.

**Recatégoriser une transaction T vers la catégorie C :**

1. Une règle `merchantKey == key(T) → C` est créée (ou mise à jour).
2. Un aperçu s'affiche : *« 14 transactions passées seront aussi classées dans Voiture. »* Le motif reste modifiable avant validation.
3. La règle s'applique **rétroactivement**, puis **à chaque nouvel import ou synchronisation**.
4. Option « uniquement cette transaction » → `categorySource = 'manual'`, une exception sans règle.

**Priorité d'application :** manuel > règle (la plus spécifique d'abord) > défaut (« Dépenses inconnues » ou « Entrées inconnues »).
**Le montant n'intervient jamais** dans le matching.

**Virements entre tes comptes (épargne).** Côté LCL, un virement vers Trade Republic s'affiche `VIR INST <TON NOM>`, de même que le retour en crédit. Le mot « Trade Republic » n'apparaît jamais. La détection se fait donc en deux temps :

1. **Appariement (prioritaire).** Une sortie LCL et une entrée TR (ou l'inverse) de même montant, à ±3 jours d'écart, forment une paire liée (`transferPairId`) :
   - LCL ↔ TR espèces = Virement interne (masqué : deux comptes du budget) ;
   - TR espèces → PEA (« Versement PEA ») = Épargne / PEA, et l'inverse = Retrait d'épargne / PEA ;
   - Livret A ↔ courant : pas d'export disponible, donc reconnaissance par règle (voir plus bas).

   Vérifié sur tes exemples, 4 paires en novembre :
   - −200 € le 02/11 (virement instantané) ↔ TR +200 € le 02/11 ;
   - −200 € le 05/11 (`VIR.PERMANENT`, virement permanent vers TR) ↔ TR +200 € le **06/11** (virement SEPA classique, arrivé le lendemain) ;
   - +200 € le 06/11 ↔ TR −200 € le 06/11 ;
   - +22,30 € le 16/11 ↔ TR −22,30 € le 16/11.

   Le −200 € du 05/11 pourrait aussi s'apparier au +200 € TR du 02/11 (3 jours d'écart). L'appariement est donc **global, par écart de dates croissant** : chaque transaction n'est utilisée qu'une fois, et les paires les plus proches sont retenues en premier.
2. **Repli.** Un virement sans paire trouvée suit les règles, puis tombe dans « Entrées / Dépenses inconnues ». (La catégorie « Virements à mon nom (à confirmer) », fondée sur le nom du titulaire saisi dans les Paramètres, a été retirée après la phase 5 ; ses opérations sont redevenues inconnues.) Une règle vers une sous-catégorie d'épargne liée à un compte (ex. Épargne / Livret A) ne s'applique qu'aux comptes du budget **de la même banque** : une règle « Livret A » sur ton nom ne capte donc pas un virement TR non apparié.

Une règle `merchantKey` sur ton nom serait trop large : elle mélangerait TR, Livret A et tout autre compte à ton nom. C'est pourquoi l'appariement passe en premier.

**Livret A (sans export).** Les virements vers le Livret A s'affichent `VIR SEPA M <TON NOM>` en sortie (−300 € le 02/11) et `VIREMENT M <TON NOM>` au retour (+300 € le 09/11). Ils se distinguent des virements vers TR (`VIR INST …`, `VIR.PERMANENT …`), donc des règles classiques suffisent :
- sortie → Épargne / Livret A ;
- entrée → Retrait d'épargne.

Les transactions concernées sont rattachées au compte Livret A. Son solde est **calculé** : solde initial saisi + Σ de ces virements + intérêts annuels saisis. En phase 2, il sera synchronisé via Enable Banking si LCL l'expose.

**Catégories par défaut** modifiables : Logement, Alimentation, Transport, Abonnements, Loisirs, Santé, Impôts, Épargne (système).

### 4.3 Patrimoine

**Comptes suivis :**
- LCL courant et Livret A (solde) ;
- Trade Republic espèces (solde + intérêts) et titres (positions).

**Vue d'ensemble :**
- patrimoine net ;
- répartition (liquidités, livrets, actions/ETF, crypto…) ;
- courbe d'évolution, reconstituée à partir des opérations et des cours passés (cf. implémentation de la phase 3).

**Par investissement :**

| Donnée | Calcul |
|---|---|
| Montant investi | Σ achats − Σ ventes (au PRU) |
| Valeur actuelle | quantité × dernier cours |
| Plus-value latente | valeur actuelle − coût de revient |
| Plus-value réalisée | ventes − PRU × quantité vendue |
| Rendement total | (PV latente + PV réalisée + dividendes) / investi |
| **Rendement annualisé** | **XIRR** sur les flux datés, qui tient compte des versements réguliers (plans d'investissement TR) |

Les mêmes indicateurs sont calculés au niveau du portefeuille Trade Republic complet.

**Sources des montants investis :**
1. **Export CSV officiel de Trade Republic** (disponible depuis avril 2026 : Profil → Relevés → Export des transactions). Il couvre **le compte titres et le compte espèces** (achats, ventes, plans d'épargne, dividendes, intérêts, frais).
   → Import **entièrement automatique** des opérations, avec dédoublonnage car l'export peut se recouper d'un import à l'autre.
2. Saisie manuelle en complément (actif hors TR, correction).

**Cours de marché (gratuits, en EUR) :**

| Classe | Source | Remarque |
|---|---|---|
| Actions / ETF | Yahoo Finance (non officiel) via le proxy `/api/quotes` | Recherche par **ISIN** (fourni par le CSV TR), en privilégiant une **cotation en EUR** (Xetra `.DE`, Paris `.PA`…). Cours historiques mis en cache. |
| Crypto (si achetée via TR) | CoinGecko (API publique, `vs_currency=eur`) | — |
| Livret A | Solde du compte | Le rendement correspond aux intérêts versés. |

### 4.4 Objectifs

**Objectifs d'épargne :**
- nom, montant cible, date cible (optionnelle) et comptes associés (ex. « Apport immo » = Livret A + TR espèces) ;
- progression = valeur actuelle des comptes associés (espèces + titres) ;
- projection : date d'atteinte au rythme actuel (hausse moyenne mensuelle de la valeur des comptes associés sur 6 mois, reconstituée comme la courbe du patrimoine ; décision du 2026-11-24, qui remplace « moyenne de la catégorie Épargne », mélangeant tous les comptes d'épargne) et effort mensuel nécessaire pour tenir la date cible.

**Matelas de sécurité** (demandé le 2026-11-24) : objectif particulier, toujours affiché, sur un compte choisi (**Livret A par défaut**). Cible = dépenses mensuelles moyennes des **3 derniers mois complets** (comptes du budget, hors épargne) × **nombre de mois** à couvrir (réglable, 3 par défaut). Ex. : 900 € par mois × 5 mois = 4 500 €.

**Plafonds de dépenses :**
- un plafond mensuel optionnel par catégorie ou sous-catégorie (`Category.monthlyLimit`) ;
- jauge de consommation sur le mois en cours (vert < 80 % < orange < 100 % < rouge) ;
- mise en évidence dans le Sankey et sur le tableau de bord ;
- sur une période de plusieurs mois, comparaison avec la moyenne mensuelle.

### 4.5 Trade Republic

L'export TR distingue deux comptes via la colonne `account_type`. Finemix crée donc **deux comptes** :

| `account_type` | Compte Finemix | Contenu |
|---|---|---|
| `DEFAULT` | **TR — Compte espèces** | Virements entrants et sortants, versements vers le PEA, intérêts, carte TR si utilisée |
| `PEA` | **TR — PEA** | Espèces du PEA + positions (ETF MSCI World PEA dans l'exemple) |

| Donnée | Source |
|---|---|
| Opérations titres + espèces (historique complet) | **Export CSV officiel** (Annexe A.2) |
| Soldes espèces | **Recalculés** : Σ (`amount` + `fee` + `tax`) par compte. Vérifié sur l'exemple : 0,00 € sur les deux comptes, ce qui est cohérent puisque tout est investi. |
| Positions | Σ `shares` des achats − ventes, par ISIN (colonne `symbol`) |
| Cours | Yahoo Finance par ISIN (§4.3) |

`pytr` n'est pas nécessaire. Enable Banking (BETA) complète le CSV pour le **compte espèces** uniquement, à partir de la phase 2 :
- **Rôles** : les transactions synchronisées alimentent le compte `DEFAULT` entre deux exports. Le CSV reste la source pour le PEA et pour l'historique complet.
- **Dédoublonnage EB ↔ CSV** : les identifiants diffèrent probablement entre les deux sources, d'où un repli sur l'empreinte (date, montant, sens) avec rang d'occurrence. Au premier import CSV, une transaction déjà synchronisée est rattachée à la ligne CSV, sans doublon.

**Exemple de calcul sur ton export** (PEA, MSCI World `IE0002XZSHO1`) :
- 16/10 : achat de 12 parts à 7,215 € = 86,58 € + 1,00 € de frais ;
- 16/11 : plan d'épargne de 25 parts à 7,108 € = 177,70 €, sans frais ;
- → **37 parts**, coût de revient **265,28 €** (PRU 7,170 € frais inclus).

Deux points de calcul :
- Le bonus d'activation PEA (+1 €, `PEA_MARKETING`) est un **gain**, pas un apport : il améliore le rendement.
- Les **apports réels** au PEA sont les « Versement PEA » (`TRANSFER_IN`) : 86,58 € et 177,70 €. Ce sont les flux utilisés pour le XIRR au niveau du PEA.

---

## 5. Parcours de connexion bancaire (Enable Banking)

1. **Mise en place, une seule fois** :
   1. Créer un compte sur enablebanking.com.
   2. Créer une application de production avec l'URL de redirection `https://finemix.vercel.app/bank/callback` (Enable Banking refuse `localhost` : l'autorisation bancaire se fait depuis le site déployé).
   3. Télécharger la clé privée `.pem`.
   4. Lier tes comptes LCL (et TR si disponible) dans le Control Panel (mode restreint).
2. Dans Finemix → Paramètres → Connexions : coller l'`application_id` et importer le `.pem`. Ils sont stockés en local, **chiffrés par la phrase secrète**.
3. « Ajouter une banque » → `GET /aspsps?country=FR` → LCL → `POST /auth` → authentification forte LCL → retour sur `/bank/callback?code=…` → `POST /sessions` → comptes enregistrés.
4. Synchronisation : soldes + transactions (incrémental depuis `lastSyncAt`), puis dédoublonnage, puis application des règles.
5. Le consentement expire (jusqu'à **180 jours**) : une bannière invite à se reconnecter avant l'échéance.
6. Les banques limitent les appels sans l'utilisateur à ~4 par jour : synchronisation automatique au plus une fois toutes les 6 h.

---

### Implémentation (phase 2)

- **Phrase secrète** : elle est demandée une fois par session (au premier besoin de synchroniser). La clé AES-GCM, dérivée par PBKDF2 avec 600 000 itérations, ne vit qu'en mémoire. Un rechargement de la page, notamment au retour de la banque, reverrouille le coffre.
- **Option « Se souvenir sur cet appareil »** (désactivée par défaut) :
  - la clé du coffre, non exportable, est gardée dans une base IndexedDB propre à l'appareil (`finemix-device`) ;
  - cette base est absente des sauvegardes JSON et de la future synchronisation entre appareils ;
  - au démarrage, le coffre se déverrouille seul et les synchronisations dues se lancent : c'est ce qui remplit le critère « mise à jour à l'ouverture » ;
  - contrepartie : quiconque utilise ce navigateur peut synchroniser les comptes. À réserver à un appareil personnel ;
  - « Verrouiller » oublie la clé.

  Sans cette option, la synchronisation à l'ouverture demande la phrase secrète.
- **Synchronisation automatique** : au déverrouillage, si la dernière synchronisation date de plus de 6 h. Après une erreur (ex. quota de la banque dépassé), elle attend aussi 6 h avant de réessayer seule. Le bouton « Synchroniser » des pages Budget et Transactions la force.
- **Autorisation** :
  - une demande en attente (paramètre `state`) expire au bout d'une heure ;
  - le consentement demandé est plafonné à la durée maximale acceptée par la banque, mémorisée sur la connexion et réutilisée lors des renouvellements ;
  - la liste des banques propose la France et l'Allemagne, au cas où Trade Republic serait rangé sous « DE ».
- **Historique** : suivi **par compte relié** (`syncedAt`). 90 jours à la première synchronisation d'un compte (ou s'il est relié à un autre compte Finemix), puis depuis sa dernière synchronisation moins 10 jours, pour rattraper les opérations comptabilisées en retard. Le renouvellement du consentement conserve cette date.
- **Opérations importées** : seules les opérations `BOOK` (comptabilisées) sont importées.
- **Montant et libellé** : le montant est signé selon `credit_debit_indicator`. Le libellé vient de `remittance_information`, sinon du nom de la contrepartie.
- **Dédoublonnage avec les CSV** : même montant et même date de comptabilisation, à ±1 jour au plus, les dates identiques étant rapprochées en premier. La tolérance est volontairement courte, pour ne pas confondre deux petits achats récurrents.
- **Versions d'une même opération** : une fois le mois clos, LCL renvoie les opérations déjà synchronisées sous le libellé court du relevé et sans `entry_reference`. La même règle (montant, date de débit ±1 jour) rapproche donc aussi deux opérations de même source quand une seule porte un identifiant (`differentVersions`), y compris dans un même lot ; deux achats identiques ont tous deux un identifiant, ou aucun. Les doublons enregistrés avant cette règle sont retirés une fois par `cleanBankDuplicates` (catégorie manuelle, nom choisi et note reportés sur la version gardée).
- **Solde lu à la banque** (`pickBalance`) : le plus récent parmi les soldes comptabilisés (`ITBD`, `CLBD`) et comptable provisoire (`XPCD`), `XPCD` d'abord à date égale ; les soldes disponibles (`CLAV`, `ITAV`), qui peuvent inclure le découvert autorisé, ne servent qu'en repli. LCL renvoie un `CLBD` « au JJ/MM » pris en début de journée (il contenait le salaire du 01/12 mais pas les virements arrivés plus tard ce jour-là, d'où un report faux de 264,84 €) et un `XPCD` du jour. `XPCD` comprend les opérations en attente : la synchronisation les retire, et le solde enregistré reste un solde comptabilisé (les opérations en attente comptent à part dans le budget).
- **Livret A** : un compte relié à la banque passe du solde « calculé depuis les virements » au solde lu à la banque.
- **Proxy** : liste blanche des appels AIS, même origine uniquement, JWT obligatoire. Il transmet `Psu-Ip-Address` et `Psu-User-Agent` (utilisateur présent) et renvoie une erreur 502 propre si Enable Banking est injoignable.

## 6. Feuille de route

Chaque phase produit une app **utilisable et déployée**. Le cœur (budget + règles) est validé avec l'import de fichiers **avant** de dépendre de l'agrégateur.

### Phase 0 — Fondations
- [x] `ssr: false`, layout dashboard Nuxt UI (barre latérale : Tableau de bord, Budget, Transactions, Patrimoine, Objectifs, Paramètres), textes en français.
- [x] Dexie : schéma v1, composable `useLiveQuery`.
- [x] **Export/import de sauvegarde JSON** + `navigator.storage.persist()`.
- [x] Vitest. CI GitHub Actions (lint, typecheck, tests).
- [x] PWA installable.
- [x] Déploiement sur finemix.vercel.app : à faire par toi (import du dépôt sur Vercel, cf. README).

**Terminé quand :** l'app est déployée, installable, et les données survivent à un rechargement et à un export/réimport.

### Phase 1 — Budget MVP (import de fichiers LCL + TR)
- [x] Comptes LCL courant + Livret A (solde initial saisi, puis calculé), TR espèces + TR PEA.
- [x] **Import CSV LCL** (Annexe A.1), avec contrôle de cohérence grâce aux lignes de solde.
- [x] **Import CSV TR, partie espèces** (Annexe A.2), nécessaire à l'appariement des virements d'épargne. Les lignes `TRADING` sont stockées mais exploitées en phase 3.
- [x] Paramètre « nom(s) du titulaire » + appariement des virements entre comptes. *(Paramètre « titulaire » retiré après la phase 5.)*
- [x] Normalisation `merchantKey` + tests sur `tests/fixtures/lcl-courant.sample.csv`.
- [x] Catégories sur 2 niveaux et catégories système (Épargne, Retrait d'épargne, inconnues).
- [x] Moteur de règles : création depuis une transaction, aperçu rétroactif, application à l'import, exceptions, écran de gestion.
- [x] Liste des transactions (filtres, recherche, recatégorisation).
- [x] **Sankey** + sélecteur Mois en cours / 3 / 6 / 12 mois + bascule Moyenne/Total.
- [x] Graphe d'évolution entrées / sorties / épargne.

**Terminé quand :** j'importe 6 mois de relevés LCL, je classe les dépenses inconnues en moins de 15 minutes, et le Sankey reflète mon mois réel avec l'épargne vers TR bien isolée.

### Phase 2 — Synchronisation LCL automatique
- [x] Vérifier dans la liste d'Enable Banking : LCL courant, LCL Livret A, **Trade Republic compte espèces (BETA)** : à faire par toi avec tes identifiants (la liste s'affiche dans « Ajouter une banque »).
- [x] Synchronisation du compte espèces TR + dédoublonnage avec les lignes de l'export CSV TR (§4.5).
- [x] Proxy `/api/eb/[...path]` (liste blanche, vérification de l'`Origin`, aucun log).
- [x] Phrase secrète locale + chiffrement des identifiants.
- [x] Signature JWT RS256 dans le navigateur (WebCrypto).
- [x] Parcours connexion → callback → session → comptes.
- [x] Synchronisation incrémentale + dédoublonnage avec les imports CSV existants + règles.
- [x] Gestion de l'expiration du consentement et des erreurs.

**Terminé quand :** mes comptes LCL se mettent à jour à l'ouverture de l'app sans import manuel.

### Phase 3 — Patrimoine (Trade Republic)
- [x] Exploitation des lignes `TRADING` de l'export TR : positions, PRU, frais. Test de référence sur l'exemple : 37 parts pour 265,28 €.
- [x] Actifs et opérations, plus saisie manuelle complémentaire.
- [x] Proxy des cours `/api/quotes` + recherche par ISIN (cotation en EUR) + cache.
- [x] Calculs PRU, plus-values latentes et réalisées, rendement total, **XIRR** (avec tests).
- [x] Vue d'ensemble : patrimoine net, répartition, courbe historique.

**Implémentation (phase 3)** :
- **Positions calculées**, jamais stockées : à partir des opérations TR importées (colonnes `symbol`, `shares`, `asset_class` conservées dans `raw`) et des placements saisis à la main (tables `holdings` / `operations`). Un réimport du CSV met tout à jour. Méthode du PRU moyen pondéré, frais inclus (`app/utils/portfolio.ts`).
- **Performance d'un compte** (`computePerformances`) : en mode `transactions` (ex. PEA), apports = virements (`kind === 'transfer'`, ex. « Versement PEA ») + solde initial daté + achats saisis à la main, valeur = espèces + titres ; le bonus PEA est un gain. Dans les autres modes (livret, compte courant), seuls les titres sont mesurés, pour ne jamais compter un solde comme plus-value. Les placements manuels ne se rangent que sur un compte de placement (`brokerage`, `crypto`, `real_estate`, `other`).
- **Rendement annualisé (XIRR)** par position, par compte et pour le portefeuille global (union des flux), affiché seulement après **un an** d'historique : annualiser une période plus courte l'exagère (−5 % sur 5 semaines ≈ −70 %/an). Le rendement total d'une position est rapporté au **total des achats** (défini aussi pour une position soldée). Les positions soldées restent affichées (plus-value réalisée, dividendes).
- **Reporté** : cours crypto via CoinGecko (une crypto achetée sur TR sans cotation EUR sur Yahoo se valorise par un cours saisi à la main) ; types TR de fractionnement ou de transfert de titres (une vente supérieure aux parts connues compte tout le produit en plus-value réalisée).
- **Cours** : relais `/api/quotes/search?isin=` et `/api/quotes/chart?symbol=&range=` (même origine, entrées validées, cache CDN), cotation en EUR retenue par ISIN (réglage `quoteSources`), clôtures dans `priceQuotes`, mise à jour au plus une fois par heure à l'ouverture de la page. Cours saisi à la main (réglage `manualPrices`) prioritaire s'il est plus récent. Seul l'ISIN quitte l'appareil (mentionné dans la politique de confidentialité).
- **Placements manuels** : montant toujours positif (total payé ou reçu, frais inclus) ; une **valorisation** donne la valeur totale de la ligne à sa date (immobilier, non coté). Supprimer la dernière opération supprime le placement.
- **Courbe** : reconstituée (un point par fin de mois, le dernier à la date du jour) plutôt que des photos quotidiennes : soldes remontés depuis le solde actuel (`accountBalanceAt`), titres au cours de clôture connu à la date, sinon à leur coût de revient. La table `netWorthSnapshots` reste inutilisée.

**Terminé quand :** je vois, pour chaque position TR et pour le portefeuille global, combien j'ai investi, combien ça vaut et le rendement annualisé.

### Phase 4 — Objectifs et plafonds
- [x] Objectifs d'épargne : CRUD, comptes associés, progression, projection.
- [x] Matelas de sécurité : compte choisi (Livret A par défaut), nombre de mois × dépenses moyennes des 3 derniers mois complets.
- [x] Plafonds mensuels par catégorie, jauges et alertes visuelles.
- [x] Tableau de bord d'accueil : patrimoine net, budget du mois, plafonds en alerte, objectifs.

**Implémentation (phase 4)** :
- Calculs purs : `app/utils/goals.ts` (dépenses moyennes, valeur, rythme, date d'atteinte, effort, statut, comptes partagés) et `app/utils/limits.ts` (dépense nette d'une catégorie, sous-catégories comprises, remboursements déduits, comptes du budget ; niveaux vert < 80 % ≤ orange < 100 % ≤ rouge).
- Le matelas est proposé virtuellement tant qu'il n'est pas réglé (rien n'est écrit en base) ; `Goal.kind = 'emergency'` et `Goal.months` une fois enregistré (sans changement de schéma : champs non indexés).
- Un compte associé à plusieurs objectifs compte en entier dans chacun (avertissement affiché).
- Plafond saisi dans la modification d'une catégorie de dépenses ; Budget : carte « Plafonds » sur la période (moyenne mensuelle sur plusieurs mois), catégories dépassées en rouge dans le Sankey avec le pourcentage en infobulle ; alertes visuelles uniquement.
- Patrimoine : courbe en aires empilées (liquidités + placements = patrimoine net) et graphe « Placements : investi et valeur » ; « Espèces au départ (hors titres) » pour un compte-titres ; virements antérieurs au solde initial exclus des apports.

### Phase 5 — Synchronisation multi-appareils
- [x] Projet Supabase, création de ton compte, puis **désactivation des inscriptions** (étapes dans le README et l'aide « i » ; à faire par toi).
- [x] Clé de chiffrement dérivée de la phrase secrète (la même que la phrase locale) + avertissement en cas de perte.
- [x] Table `records(user_id, table, id, updated_at, deleted, ciphertext)` + RLS.
- [x] Synchronisation push/pull incrémentale, le plus récent gagne par enregistrement.
- [x] Identifiants Enable Banking synchronisés chiffrés. Sessions bancaires propres à chaque appareil.
- [x] Choix « Local uniquement » / « Synchronisé » dans les Paramètres ; aide pas à pas (bouton « i ») pour Enable Banking et la synchronisation.

**Implémentation (phase 5)** :
- **Supabase** (`supabase/migrations/001_sync.sql`) : `records` (clé `user_id, tbl, id` ; `iv`, `ciphertext` ; `synced_at` horodaté par le serveur, curseur de réception) et `sync_meta` (en-tête du coffre : sel et témoin chiffré, aucune clé). RLS : chaque utilisateur ne voit que ses lignes ; `anon` n'a aucun droit. Seules `SUPABASE_URL` et la clé publiable sont utilisées (lues au build). Inscriptions fermées, utilisateurs **invités** par l'administrateur (décision du 2026-11-24 : d'autres personnes peuvent être invitées, leurs données restent illisibles pour toi).
- **Une seule phrase secrète** : le premier appareil (« référence ») publie l'en-tête de son coffre ; les autres l'adoptent (« Récupérer les données du compte ») et dérivent la même clé. Les identifiants Enable Banking, déjà chiffrés par cette clé, se synchronisent tels quels.
- **Moteur** (`app/utils/sync/engine.ts`) : chaque enregistrement est chiffré (AES-GCM) avec `table|id` en données associées (un enregistrement déplacé ne se déchiffre pas). Changements détectés par empreinte (table `syncMeta`), suppressions par pierres tombales. Un passage = réception puis envoi ; conflit (modifié des deux côtés) : la version locale l'emporte et repart. Réseau et chiffrement hors des transactions Dexie.
- **Non synchronisé** : connexions bancaires, cache des cours, demande d'autorisation en cours, date de dernière sauvegarde, en-tête local du coffre (géré par `sync_meta`). État de l'appareil (mode, curseur) dans le `localStorage`.
- **Premier branchement** : « référence » (efface puis remplace les données du compte) ou « récupérer » (vérifie la phrase sur un enregistrement du compte **avant** d'effacer quoi que ce soit, puis remplace les données locales et retire les connexions bancaires de l'appareil). Pas de fusion de deux jeux de données indépendants.
- **Déclenchement** : à l'ouverture et au déverrouillage, 5 s après une modification d'une table synchronisée (`Dexie.on('storagemutated')`), au retour sur l'onglet, toutes les 5 min, et « Synchroniser maintenant ». Mode local : aucune requête vers Supabase (client chargé à la demande).
- **Retour en local** : déconnexion, option de suppression des données du compte (session requise).
- **Garde-fous** (relecture) : avant tout envoi, la clé doit ouvrir le coffre du compte (`keyMatchesVault`) ; les pierres tombales sont chiffrées et vérifiées comme le reste ; application par comparaison d'**empreintes** (pas de dates : horloges des appareils non fiables) ; curseur de réception avec 1 min de recouvrement ; pagination par clé (`synced_at`), indépendante de `max_rows`. La sauvegarde JSON exclut `syncMeta` ; restaurer une sauvegarde ou réinitialiser la phrase secrète **délie** l'appareil (nouveau choix « référence » / « récupérer »). Une nouvelle référence supprime le reste du compte par pierres tombales (les autres appareils les reçoivent). Reconnexion au même compte : l'appareil reste relié.

**Terminé quand :** une modification sur mon téléphone apparaît sur mon PC, et la base Supabase ne contient aucune donnée lisible.

### Phase 6 — Calculateur de patrimoine (intérêts composés)
Page « Calculateur », sur le modèle du calculateur d'intérêts composés de Finary :
- [x] **Saisies** (colonne de gauche, champs numériques avec unité et infobulle) :
  - **Capital initial** (€) : prérempli avec la valeur actuelle des placements (page Patrimoine), modifiable ;
  - **Épargne mensuelle** (€) : préremplie avec le plan d'investissement TR détecté (montant des « Savings plan execution »), modifiable ;
  - **Horizon de placement** : de **1 à 40 ans** ;
  - **Taux d'intérêt** (%/an) : 5 % par défaut, modifiable ; c'est une hypothèse, pas une promesse.
- [x] **Résultat** (colonne de droite) :
  - « **Capital final** » en grand, « après N ans » ;
  - deux pastilles : **Intérêts** et **Versements** (capital initial + épargne mensuelle cumulée) ;
  - **graphe** en aires empilées, Versements en bas et Intérêts au-dessus, de « Aujourd'hui » à « dans N ans », avec infobulle par année ;
  - phrase de synthèse : « Avec un capital initial de X € et en investissant mensuellement Y € pendant N ans à T %, vous obtenez un capital de Z €. » ;
  - mention de la convention de calcul ;
  - « **Partager les résultats** » : copie un lien contenant les paramètres dans l'URL (aucune donnée envoyée).
- [x] **Convention** (identique à Finary) : le taux saisi est un **taux annuel effectif** ; les versements mensuels sont investis **en fin de mois** au taux mensuel équivalent `(1 + T)^(1/12) − 1` ; le capital initial est placé dès le départ.
- [x] Calcul pur testé (`app/utils/projection.ts`). **Cas de référence** : 10 000 €, 100 €/mois, 20 ans, 5 % → **67 113 €** (versements 34 000 €, intérêts 33 113 €). Cas limites : taux nul, horizon d'un an, sans versement, sans capital initial.
- [x] Dernier scénario mémorisé localement ; les paramètres d'un lien partagé l'emportent.

**Implémentation (phase 6)** :
- **Calcul pur** (`app/utils/projection.ts`) : `projectCompound` simule mois par mois (versement en fin de mois au taux mensuel équivalent) et restitue un point par année ; `normalizeScenario` borne les saisies (capital 0 à 100 M€, épargne 0 à 1 M€, horizon de 1 à 40 ans entiers, taux de 0 à 30 %, pas de taux négatif comme Finary). Montants hypothétiques en euros (flottants), jamais stockés en base.
- **Préremplissage**, par priorité : lien partagé > dernier scénario de l'appareil (`localStorage`, clé `finemix-calculator`, non synchronisé) > mes données (valeur des titres, coût de revient si un cours manque ; plan TR = somme des « Savings plan execution » du dernier mois, `detectSavingsPlan`). Bouton « Reprendre mes données ».
- **Lien partagé** : `/calculateur?c=&m=&y=&t=` (`scenarioQuery` / `scenarioFromQuery`), aucune autre donnée ; aucune requête réseau.
- **Page** `app/pages/calculateur.vue` + graphe `app/components/calculator/ProjectionChart.vue` (aires empilées Versements / Intérêts, infobulle par année) ; entrée « Calculateur » dans le menu.

**Terminé quand :** je saisis capital initial, épargne mensuelle, horizon et taux, et je vois le capital final, la part des intérêts composés et leur courbe, avec les mêmes résultats que le calculateur de Finary.

### Phase 7 — Finitions
- [x] **7a — Style visuel et identité** :
  - logo : « F » de 5 barres horizontales blanches à opacité décroissante, sur un carré arrondi en dégradé (`AppLogoMark.vue`, `logoSvg`) ; favicon et icônes PWA régénérés (icône masquable avec marge de sécurité) ;
  - 5 thèmes prédéfinis (Ambre par défaut, Émeraude, Océan, Améthyste, Graphite) : couleur d'accent et gris Nuxt UI, dégradé du logo, couleur des graphiques (`app/utils/themes.ts`) ; seules les couleurs changent, jamais les formes (arrondis identiques pour tous les thèmes) ;
  - choix dans Paramètres › Apparence (mode clair / sombre + thème), propre à l'appareil (`localStorage` `finemix-theme`, jamais synchronisé), appliqué à chaud (`useTheme`, plugin `theme.client.ts`) ; `@import "tailwindcss" theme(static)` pour que toutes les palettes existent (CSS +13 Ko, +3,5 Ko gzip).
- [x] **7b — Mode discret** (masquer les montants). Remplace l'écran de verrouillage et le chiffrement local au repos, écartés. Réglage fixe (pas de liste configurable) :
  - masqués dans le texte lui-même (rien à copier ni à lire dans la page) : montants, cours et PRU, quantités, libellés d'opérations, motifs de règles, nom du titulaire et fin d'IBAN des connexions, e-mail de synchronisation ;
  - visibles : pourcentages, catégories, noms de comptes, formes des graphiques (sans axe des montants ni infobulle), calculateur (hypothèses ; pas de préremplissage avec mes données, « Reprendre mes données » bloqué) ;
  - anti-fuites : recherche des opérations désactivée et ignorée (y compris `?q=`) ; import, export et restauration de sauvegarde, fenêtres d'édition (classement, objectifs, placements, cours manuel, catégories, règles, comptes) bloqués avec un message ;
  - activation : bouton œil (pied de la barre latérale) ou Maj+D ; automatique à l'ouverture et après 1, 5, 15 ou 60 min d'inactivité (onglet caché compris) selon le réglage de l'appareil (Paramètres › Apparence, `localStorage` `finemix-discreet`, jamais synchronisé) ;
  - réaffichage : phrase secrète du coffre vérifiée (sans déverrouiller le coffre bancaire), ou un simple clic si l'option est choisie ou s'il n'existe pas de phrase secrète ; réglages non modifiables tant que les montants sont masqués.

  Implémentation : drapeau module dans `app/utils/format.ts` (`setMasked`, `isMasked`, `maskText`, `formatCents(…, { reveal })`, `formatUnitPrice`, `formatQuantity`) ; état et réglages dans `useDiscreet` (`revision` incrémentée à chaque bascule, clé de `NuxtLayout` dans `app.vue` : l'interface est remontée pour réafficher les valeurs, le drapeau n'étant pas réactif) ; minuterie d'inactivité dans le plugin `discreet.client.ts` ; fenêtre `components/discreet/RevealModal.vue` ; masque en « X » (5 pour une valeur, 20 pour un texte ; `MASK`, `TEXT_MASK`) flouté à partir de 5 « X » de suite (`MASK_MIN_RUN`) par surlignage CSS (`CSS.highlights`, `::highlight(finemix-masked)`) recalculé par un `MutationObserver` tant que les montants sont masqués, sans toucher au DOM de Vue (navigateurs sans cette API : « X » nets) ; pas de sélection de texte en mode discret (classe `finemix-discreet`), flux du budget flouté et inactif, mode discret conservé au rechargement (`finemix-discreet-active`). Tests : `tests/unit/discreet.test.ts`.
- [x] **7c — Ajuster le solde / ajouter des intérêts** d'un compte. Remplace le calendrier des dividendes et le suivi des intérêts. Sans estimation automatique des intérêts :
  - comptes concernés : hors budget et solde calculé (Livret A, PEA) ; ajustement du solde réservé aux livrets (mode `transfers`) ;
  - « Ajuster le solde » : on recopie le solde réel de la banque ; l'écart avec le solde calculé à la date est enregistré en intérêts (positif) ou en ajustement (négatif). Sans solde initial, ou à la date même du solde initial, le solde saisi le remplace (aucune opération) ; une date antérieure est refusée ;
  - « Ajouter des intérêts » : montant positif, date postérieure au solde initial ;
  - nouvelle catégorie système « Intérêts » (revenu) ; les saisies manuelles se suppriment depuis la fenêtre de classement ; boutons bloqués en mode discret ;
  - les intérêts d'un PEA sont un gain, pas un apport ; un livret étant hors budget, ses intérêts n'apparaissent pas dans le budget.

  Implémentation : `TransactionKind` `interest` / `adjustment` (`isManualEntry`, empreinte `manual:<id>`) ; `balances.ts` (saisies du compte lui-même ajoutées au solde en mode `transfers`, retirées symétriquement dans `accountBalanceAt`) ; `ledger.ts` (`acceptsManualEntries`, `addManualEntry`, `acceptsBalanceAdjustment`, `adjustBalance`, `deleteManualEntry`) ; `categorize.ts` (`kind === 'interest'` → Intérêts, après le choix manuel et l'appariement) ; catégories système manquantes créées avec l'identifiant déterministe `system:<clé>` (pas de doublon entre appareils synchronisés) ; fenêtre `components/settings/ManualEntryModal.vue`. Tests : `wealth.test.ts`, `ledger.test.ts`.
- [x] **7d — Notifications** : cloche au pied de la barre latérale (badge du nombre d'alertes, liste, lien vers la page où agir). Calculées à partir des données, jamais stockées, sans montant dans les textes (mode discret) :
  - plafond de catégorie du mois à 80 % puis dépassé ;
  - consentement bancaire expirant dans 7 jours ou moins, ou expiré ; erreur de synchronisation bancaire ou entre appareils ;
  - en mode « Local uniquement » : aucune sauvegarde, ou sauvegarde de plus de 30 jours ;
  - en janvier : rappel d'ajuster le solde des livrets (intérêts de l'année écoulée) ;
  - chaque alerte se masque d'un clic (ou « Tout masquer ») et revient si la situation change (clé stable : mois, niveau, date d'expiration, date d'erreur…) ;
  - option « Notifications système » : notification du navigateur, une seule fois par alerte, quand Finemix est ouvert en arrière-plan (aucun serveur d'envoi).

  Implémentation : `app/utils/notifications.ts` (`buildNotifications`, pur, alertes triées erreur > avertissement > info) ; `useNotifications` (plafonds via `computeLimits`, connexions, état de la synchro, dernière sauvegarde ; horloge rafraîchie toutes les 10 min et au retour sur l'onglet ; clés masquées et déjà signalées dans le `localStorage` `finemix-notifications-*`, propres à l'appareil) ; composant `AppNotifications.vue`. Tests : `tests/unit/notifications.test.ts`.
- [x] **7e — Responsive mobile soigné** (vérifié à 390 px de large, aucune page ne défile horizontalement) :
  - Transactions : sur téléphone, une carte par opération (libellé, date · compte, montant, bouton de catégorie qui ouvre le classement, surbrillance des nouvelles opérations) à la place du tableau ;
  - Budget : indicateurs sur 2 colonnes ; le Sankey est remplacé par la liste des catégories de dépenses (barres proportionnelles, plafond dépassé en rouge, même clic vers les opérations) ;
  - Paramètres : description des cartes sous la ligne titre / actions, sur toute la largeur ; comptes : nom sur toute la ligne, puis solde et actions ;
  - restent défilables dans leur cadre : les onglets de période du Budget et le tableau des positions du Patrimoine.

  Implémentation : `pages/transactions.vue` (liste `sm:hidden`, tableau `hidden sm:block`, bouton de catégorie avec `aria-label`) ; `components/budget/Breakdown.vue` (nœuds de profondeur 2 du Sankey, événement `select`) affiché sous `sm` dans `pages/budget.vue` ; `components/settings/SettingsCard.vue`, `AccountsCard.vue`. Mode discret respecté (`maskText`, `formatCents`). Audit Playwright à 390 px sur le build de production.

---

## 7. Risques

| Risque | Impact | Parade |
|---|---|---|
| Enable Banking supprime son offre gratuite | Plus de sync LCL automatique | L'import CSV LCL reste fonctionnel. Les connecteurs sont abstraits derrière une interface commune. |
| Connecteur Trade Republic (BETA) instable ou retiré | Compte espèces TR non synchronisé | Import CSV TR, qui couvre déjà tout (espèces + PEA). |
| Livret A absent chez Enable Banking | Solde non synchronisé | Import CSV ou saisie du solde. |
| Trade Republic change le format de son export CSV | Import cassé | Parseur tolérant, détection des colonnes et types d'opérations inconnus avec message clair. |
| Yahoo Finance bloque l'accès non officiel | Plus de cours | Abstraction du fournisseur de cours. Repli sur Twelve Data / Alpha Vantage (clé gratuite) ou saisie manuelle. |
| Perte des données locales | Critique | Sauvegarde JSON, stockage persistant, rappel d'export, puis sync en phase 5. |
| Abus des proxys publics | Quota Vercel consommé | Liste blanche stricte, vérification de l'`Origin`. Les proxys sont inutiles sans clé privée. |
| Phrase secrète oubliée | Données cloud perdues | Avertissement explicite. Données locales et exports JSON non affectés. |

---

## 8. Hors périmètre

- Multi-utilisateurs, budget partagé, inscription ouverte au public.
- Multi-devises, multi-langues.
- Banques autres que LCL et Trade Republic (le modèle reste compatible).
- Paiements et virements, conseils d'investissement, fiscalité.
- Application mobile native (la PWA suffit).

---

## 9. Décisions validées

| # | Question | Décision |
|---|---|---|
| 1 | Pour qui ? | **Usage personnel uniquement.** L'URL est publique mais l'app est vide pour les autres (§2.1). BYOK Enable Banking, aucun secret côté Vercel. |
| 2 | Banques | **LCL** (courant + Livret A) et **Trade Republic** (épargne + investissement). |
| 3 | Virements d'épargne | **courant → Livret A** et **TR espèces → PEA** = Épargne ; le sens inverse = « Retrait d'épargne » à gauche du Sankey. **LCL ↔ TR espèces** = virement interne masqué : les deux comptes forment le budget (révisé le 2026-11-23 ; initialement « LCL → TR = Épargne »). |
| 4 | Périodes du budget | Mois en cours (défaut) · 3 derniers mois · 6 derniers mois · 12 derniers mois. Sur plusieurs mois : **moyenne mensuelle** par défaut, total en option. |
| 5 | Objectifs | Objectifs d'épargne **et** plafonds par catégorie. |
| 6 | Couple / multi-revenus | Non : budget strictement personnel. |
| 7 | Sync | Chiffrement de bout en bout par phrase secrète. |
| 8 | Langue / devise | Français et EUR uniquement. |
| 9 | Formats d'import | Exemples LCL et TR fournis, analysés en Annexe A et enregistrés dans `tests/fixtures/`. |

| 10 | Virements LCL identifiés | `VIR SEPA M …` −300 € = **Livret A** · `VIR.PERMANENT …` −200 € = **Trade Republic** (mensuel) · `VIR.PERMANENT …` +150 € = **aide familiale** (revenu). |
| 11 | Export LCL | Pas d'en-tête dans le fichier brut (ajouté par Excel). **Pas d'export du Livret A** : règles + solde calculé (§4.2). |

### Organisation du travail

- Un agent **relecteur** (`.claude/agents/phase-reviewer.md`) vérifie chaque phase :
  - bugs ;
  - conformité au plan ;
  - lint, typecheck, tests, build.
- C'est lui qui **commite** une fois la phase validée. La phase suivante ne démarre qu'après ce commit.

---

## Annexe A — Formats d'import (analysés sur les exemples fournis)

### A.1 LCL — export CSV du compte courant

Fichier exemple : [`tests/fixtures/lcl-courant.sample.csv`](../tests/fixtures/lcl-courant.sample.csv)

Séparateur `;`, décimales à **virgule** (`-28,9`), dates `JJ/MM/AAAA`, **pas d'en-tête** : la ligne `Column1;…` de l'exemple a été ajoutée par Excel, et le parseur l'ignore si elle est présente. Encodage probable Windows-1252 dans le fichier brut : détection automatique, avec repli sur UTF-8.

| # | Contenu | Remarque |
|---|---|---|
| 1 | Date de comptabilisation | → `bookingDate` |
| 2 | Montant signé | Négatif = débit |
| 3 | Type : `Carte`, `Virement` ou vide | Vide pour les frais (`ASSURANCE MOYEN DE PAIEMENT`) |
| 4 | N° de compte (anonymisé `AAAAA`) ou n° de chèque | Renseigné sur les lignes de solde (type vide) et, pour un **chèque** (type `Chèque`, sans libellé), porte le n° du chèque |
| 5 | Libellé des **débits** | Colonnes 5 et 6 exclusives : libellé = col5 ‖ col6 |
| 6 | Libellé des **crédits** | |
| 7 | `0` sur les paiements CB | Ignoré |
| 8 | Catégorie LCL (`Divers`) | Ignorée, sans valeur |

Particularités :

- **Lignes de solde.** La première et la dernière ligne (colonne 4 renseignée) donnent le solde au début et à la fin de la période. Vérifié : 12,50 € + Σ transactions (497,83 €) = **510,33 €** ✔.
  → Elles servent à **contrôler l'import** et à fixer le solde du compte. Elles ne sont pas importées comme transactions.
- **Chèques.** `20/01/2025;-120;Chèque;1234567;;;;` : aucun libellé, n° du chèque en colonne 4. Importés avec le libellé `CHEQUE N° <n°>` (ne pas les confondre avec une ligne de solde, sinon le contrôle de solde échoue).
- **Libellés CB.** Format `CB  <COMMERÇANT tronqué à 16 caractères> JJ/MM/AA`. La date finale est la **date d'achat**, qui peut tomber le mois précédent (Burger King du 30/10 débité le 02/11).
- **Dédoublonnage.** Il n'y a pas d'identifiant unique, d'où un hash (`date de débit`, `montant`, `libellé`, rang d'occurrence dans la journée). Deux achats identiques le même jour sont plausibles (cafés `SUMUP*CAFEDUQUAI` à 1,30 €) : le rang évite de les fusionner à tort.

### A.2 Trade Republic — export des transactions

Fichier exemple : [`tests/fixtures/trade-republic.sample.csv`](../tests/fixtures/trade-republic.sample.csv)

Décimales à **point**, en-tête présent. **Export brut** de Trade Republic : séparateur `,`, valeurs entre guillemets, dates ISO `AAAA-MM-JJ` (`datetime` en ISO UTC). Le fichier exemple a été **réenregistré par Excel** : séparateur `;`, dates `JJ/MM/AAAA`. Les deux formes sont acceptées (séparateur détecté sur l'en-tête) et donnent les mêmes `transaction_id`.

- **`transaction_id`** est unique → dédoublonnage fiable (`externalId`).
- **Colonnes utiles** : `date`, `account_type` (`DEFAULT` | `PEA`), `category` (`CASH` | `TRADING`), `type`, `name`, `symbol` (**ISIN**), `shares`, `price`, `amount`, `fee`, `tax`, `description`, `counterparty_name`, `mcc_code` (paiements carte).
- **Impact espèces** d'une ligne = `amount` + `fee` + `tax`. Les frais sont dans une colonne séparée : l'achat du 16/10 coûte 86,58 € + 1,00 €.

| `type` observé | Interprétation |
|---|---|
| `TRANSFER_INSTANT_INBOUND`, `TRANSFER_INBOUND` | Virement reçu sur le compte espèces |
| `TRANSFER_INSTANT_OUTBOUND` | Virement émis (ex. retour vers LCL) |
| `TRANSFER_OUT` / `TRANSFER_IN` (« Versement PEA ») | Transfert interne espèces → PEA. Les deux lignes s'annulent et sont **exclues** des flux externes. |
| `BUY` | Achat ponctuel, ou plan d'épargne si `description` commence par « Savings plan execution » |
| `PEA_MARKETING` | Bonus d'activation PEA → revenu |

**Types absents de l'exemple mais à prévoir** (noms exacts à découvrir) : ventes, dividendes, intérêts sur espèces, paiements carte TR (`mcc_code`), impôts. Un type inconnu doit être **signalé à l'import**, pas ignoré silencieusement.

**Vérifié** : la somme des impacts espèces vaut **0,00 €** sur `DEFAULT` comme sur `PEA`. L'export couvre donc tout l'historique, et les soldes sont recalculables sans Enable Banking.
