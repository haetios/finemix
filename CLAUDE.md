# Finemix

## Contexte

@docs/specifications.md

Plan, décisions validées et feuille de route : `docs/plan.md`. Il est long : repérer la section utile (`grep -n "^##" docs/plan.md`) et ne lire qu'elle. État : phases 0 à 7 terminées (7a à 7e comprises) ; aucune phase suivante prévue (voir le plan).

## Carte du code (à consulter avant d'ouvrir des fichiers)

- `app/types/finance.ts` : modèle (Account, Transaction, Category, Rule, Connection, Holding, Operation, PriceQuote…).
- `app/utils/` : logique pure, testée dans `tests/unit/`.
  - `db.ts` (Dexie, `DB_SCHEMA_VERSION`), `settings.ts` (`SettingKey`), `backup.ts` (sauvegarde JSON).
  - `importers/` : `lcl.ts`, `tradeRepublic.ts`, `decode.ts`, `index.ts` (`parseStatement`, détection du format).
  - `ledger.ts` : toutes les écritures (comptes, `importStatement`/`planImport` + dédoublonnage, `recategorize`, règles, catégories, `replacePendingTransactions` (opérations en attente), `reconcileBalance` (écart de rapprochement)).
  - Noms : `labels.ts` › `displayLabel` (nom choisi > nom du marchand > nom simplifié) ; `ledger.ts` › `renormalizeLabels` (`LABELS_VERSION`), `setMerchantName` / `setTransactionName`. `useLedger` expose aussi `merchantNames` et `nameOf`.
  - `categorize.ts` (moteur de règles), `pairing.ts` (appariement des virements), `labels.ts` (`normalizeLabel`, `foldText`).
  - `budget.ts` (Sankey, flux mensuels), `balances.ts` (soldes selon le mode), `categories.ts` (catégories système et par défaut).
  - `money.ts`, `dates.ts`, `format.ts`, `vault.ts` + `deviceKey.ts` (coffre chiffré).
  - `enablebanking/` : `jwt.ts`, `client.ts`, `mapping.ts`, `sync.ts`.
  - Synchronisation entre appareils : `sync/engine.ts` (chiffrement par enregistrement, empreintes, réception/envoi, premier branchement ; testé avec un faux serveur), `sync/supabase.ts` (accès Supabase).
  - Objectifs : `goals.ts` (matelas de sécurité, progression, rythme, projection, écritures), `limits.ts` (plafonds par catégorie).
  - Calculateur : `projection.ts` (intérêts composés, convention Finary, lien partagé, détection du plan TR).
  - Apparence : `themes.ts` (thèmes prédéfinis, `logoSvg`, `LOGO_BARS`, gris des graphiques) ; composable `useTheme` (thème propre à l'appareil, `localStorage` `finemix-theme`, appliqué à chaud ; `chart` = couleurs des graphiques), plugin `theme`, composant `AppLogoMark`.
  - Mode discret : `format.ts` (`setMasked`, `isMasked`, `maskText`, `formatCents(…, { reveal })`) ; composable `useDiscreet` (réglages `localStorage` `finemix-discreet`, `revision` = clé de `NuxtLayout` dans `app.vue`), plugin `discreet` (inactivité), `components/discreet/RevealModal.vue`.
  - Notifications : `notifications.ts` (`buildNotifications` : alertes calculées, clés stables, sans montant) ; composable `useNotifications` (masquées / déjà signalées dans le `localStorage` `finemix-notifications-*`, propres à l'appareil), composant `AppNotifications` (pied de la barre latérale).
  - Intérêts : `ledger.ts` (`acceptsManualEntries`, `addManualEntry`, `adjustBalance`, `deleteManualEntry`), `balances.ts` (`isManualEntry`) ; fenêtre `components/settings/ManualEntryModal.vue` (boutons dans `AccountsCard`).
  - Patrimoine : `portfolio.ts` (positions, PRU, XIRR, performance d'un compte), `holdings.ts` (placements manuels), `quotes.ts` (cours : cache, cours manuels), `wealth.ts` (patrimoine net, répartition), `wealthHistory.ts` (courbe), `balances.ts` (`accountBalanceAt`, `operationsBalanceAt`, `reconciliationGap`).
- `app/composables/` : `useLedger` (données réactives), `useLiveQuery`, `useBankSync` (coffre et synchro, état partagé), `usePortfolio` (patrimoine réactif), `useGoals` (objectifs, matelas, plafonds du mois), `useCloudSync` (mode local/synchronisé, état dans le `localStorage`), `useStorageStatus`. Plugins : `seed`, `persist-storage`, `bank-autosync`, `cloud-sync` (déclenchements automatiques).
- `app/pages/` : index, budget, transactions, patrimoine, objectifs, calculateur, parametres/{index,categories,regles}, bank/callback, confidentialite, conditions.
- `server/api/eb/[...path].ts` + `server/utils/ebProxy.ts` : relais Enable Banking sans état, avec liste blanche.
- `server/api/quotes/{search,chart}.get.ts` + `server/utils/{quotes,marketProxy}.ts` : relais des cours Yahoo Finance (ISIN ou symbole validés, cache CDN).
- `supabase/migrations/001_sync.sql` : tables `records` et `sync_meta` + RLS (synchronisation chiffrée).
- `tests/fixtures/` : exemples LCL et TR fictifs (le CSV TR d'exemple est au format réenregistré par Excel).

## Règles métier

- Budget = comptes `includeInBudget` : LCL courant + TR Espèces, traités comme un seul compte (virements entre eux = « Virement interne », masqués). Épargne = Livret A et PEA. Épargne et retrait d'un même compte se compensent sur la période.
- Catégorisation, par priorité : manuel > appariement de virement (±3 j, `kind === 'transfer'`) > opération de bourse > règle (compte > regex > merchantKey > contains, puis priorité, puis la plus récente) > inconnu. Une règle vers une sous-catégorie d'épargne liée à un compte ne s'applique qu'aux comptes du budget de la même banque.
- Soldes : `statement` (LCL), `transactions` (TR, somme des opérations), `transfers` (Livret A : solde initial daté + virements classés). Solde bancaire (`pickBalance`) : le plus récent parmi `XPCD` / `ITBD` / `CLBD` (`XPCD` d'abord à date égale ; disponibles en repli) ; `XPCD` comprend les opérations en attente, retirées à la synchronisation (solde enregistré = comptabilisé). Le `CLBD` de LCL est figé en début de journée.
- Formats : LCL `;` sans en-tête, ligne de solde = type vide + col. 4, chèque = type `Chèque` avec n° en col. 4. TR : export brut `,` + guillemets + dates ISO, ou réenregistré par Excel `;` + JJ/MM/AAAA ; `transaction_id` unique.
- Enable Banking : LCL ne fournit que le compte de dépôts ; le connecteur TR (BETA) n'envoie ni libellé ni contrepartie, donc TR passe uniquement par CSV. Opérations `BOOK` importées normalement ; débits `PDNG` remplacés à chaque synchronisation (`pending: true`, catégorie « En attente », hors dédoublonnage, soldes et appariement, non classables ; retirés quand leur version comptabilisée arrive, même par CSV). Historique : 90 j par compte relié (`syncedAt`), puis depuis la dernière synchro − 10 j.
- Comptes à relevé : solde de départ facultatif ; écart relevé − (solde de départ + opérations) enregistré par « Ajuster » (`reconcileBalance`) en « Écart de rapprochement », à la date du relevé, compté dans le budget.
- Dédoublonnage : empreinte ou `externalId` identiques, puis entre versions (`differentVersions` : CSV ↔ EB, ou même source avec identifiant d'un seul côté) par montant et date de débit ±1 j, chaque opération ne servant qu'une fois. LCL renvoie le mois clos en libellés courts sans identifiant : ces versions sont écartées. `cleanBankDuplicates` a retiré une seule fois (`BANK_DUPLICATES_VERSION`, réglage local) les doublons enregistrés avant.
- Synchronisation LCL : libellé « CARTE <n°> CB … JJ/MM/AA CBLM <porteur> » ramené au format du CSV ; préfixes empilés et références de virement retirés. Toute modification de `normalizeLabel` incrémente `LABELS_VERSION` (réglage local `labelsVersion`).
- Noms affichés : `Transaction.displayName` > `merchantNames[merchantKey]` (synchronisé) > `merchantKey`. Catégorisation et dédoublonnage n'utilisent jamais le nom affiché.
- Compte-titres (Paramètres › Comptes) : apports nets affichés, espèces en petit.
- Thème et logo par défaut : Ambre (`theme-color` `#c2410c`).
- Objectifs : progression = valeur des comptes associés (titres compris) ; rythme = hausse moyenne sur 6 mois ; matelas = dépenses moyennes des 3 derniers mois complets × mois choisis (Livret A par défaut).
- Synchronisation : mode « Local uniquement » par défaut (aucune requête vers Supabase). Une seule phrase secrète pour tous les appareils ; tables synchronisées = `SYNCED_TABLES`, réglages = `SYNCED_SETTINGS` (`engine.ts`) : toute nouvelle table ou tout nouveau réglage partagé doit y être ajouté consciemment.
- Intérêts : saisies manuelles (`kind` `interest` / `adjustment`) sur les comptes hors budget à solde calculé, toujours comptées dans le solde du compte ; « Ajuster le solde » (livrets) enregistre l'écart avec le solde calculé (intérêts si positif). Sans solde initial ou à sa date, le solde saisi le remplace ; aucune saisie à une date déjà couverte par le solde initial. Intérêts d'un PEA = gain, pas apport. Catégories système créées avec l'id `system:<clé>`.
- Patrimoine : positions calculées (opérations TR + placements manuels), jamais stockées. Apports d'un compte-titres = virements + achats manuels ; XIRR affiché après 1 an d'historique ; courbe reconstituée par fin de mois.
- Thème : choix de l'appareil, jamais synchronisé. Couleurs des graphiques : `useTheme().chart` (accent et gris), jamais codées en dur.
- Notifications : plafond à 80 % / dépassé, consentement ≤ 7 j (badge de la carte des connexions dès 14 j), erreurs de synchronisation, sauvegarde absente ou > 30 j en mode local, mot de passe provisoire (mode Synchronisé), intérêts des livrets en janvier. Une alerte masquée revient quand sa clé change.

## Conventions

- Interface **entièrement en français**. Devise unique : EUR.
- Montants stockés en **centimes entiers** (`Cents`), jamais en flottants. Dates au format ISO `YYYY-MM-DD`, en date locale (`toIsoDate`, jamais `toISOString().slice(0, 10)`).
- Local-first : `ssr: false`, données dans IndexedDB via Dexie (`app/utils/db.ts`). Toute modification du schéma incrémente `DB_SCHEMA_VERSION` et ajoute une migration.
- Aucun secret ni aucune donnée financière côté serveur. Les routes `/api/*` sont des relais sans état, limités par liste blanche.
- La logique métier pure va dans `app/utils/` et est testée dans `tests/unit/` (Vitest).
- Icônes Lucide (`i-lucide-*`), embarquées dans le bundle (aucun appel à l'API Iconify).
- Ne jamais copier de données réelles de l'utilisateur (noms, IBAN) dans le dépôt.
- Mode discret : tout montant, cours ou quantité passe par `formatCents` / `formatUnitPrice` / `formatQuantity`, tout texte sensible (libellé, nom, IBAN, e-mail) par `maskText`. Un graphique masque son axe des montants et son infobulle (`show: !isMasked()`). Une action qui révélerait des données commence par `if (useDiscreet().blocked()) return`.
- Thèmes : seules les couleurs changent, jamais les formes.

## Pièges connus

- vue-echarts : sa feuille de style l'emporte sur les utilitaires Tailwind ; donner la hauteur d'un graphique en style direct (`:style="{ height: '18rem' }"`).
- IndexedDB refuse les objets réactifs de Vue (Proxy) : copier les tableaux d'un formulaire (`[...form.ids]`) avant d'écrire. fake-indexeddb le détecte aussi (via `structuredClone`).
- Dexie : dans `db.transaction(...)`, n'attendre que des promesses Dexie. Pas de `fetch`, de `crypto`, ni d'`await` répété sur une fonction async → « Transaction committed too early ». fake-indexeddb ne reproduit pas ce bug.
- `main.css` importe `tailwindcss` avec `theme(static)` pour que toutes les palettes existent au changement de thème à chaud : ne pas le retirer.
- Le drapeau du mode discret n'est pas réactif : l'interface est remontée à chaque bascule (`NuxtLayout :key`). Ne pas garder d'état durable dans le layout ou les pages.
- Android : `new Notification()` est interdit, passer par `registration.showNotification()` du service worker.

## Workflow

- Travail sur `develop`. L'agent `phase-reviewer` (`.claude/agents/phase-reviewer.md` : Opus, effort medium) relit et commite ; la phase suivante ne commence qu'après son commit. Aucun push : l'utilisateur pousse, fusionne dans `main`, et Vercel déploie.
- Montrer chaque modification à l'utilisateur et attendre son accord avant de l'appliquer. Pour une phase, le découpage validé vaut accord pour son implémentation.
- Vérifications : `pnpm lint && pnpm typecheck && pnpm test && pnpm build`. Tests de bout en bout Playwright dans le scratchpad, sur le build de production (`PORT=3999 node .output/server/index.mjs`).
