# Finemix

Gestion de finances personnelles (budget, patrimoine, objectifs), inspirée de Finary : gratuite, **local-first** et en français.

- Les données sont stockées **uniquement dans le navigateur** (IndexedDB). Aucun compte n'est nécessaire.
- Installable comme application (PWA) et utilisable hors ligne.
- Spécifications : [docs/specifications.md](docs/specifications.md). Plan et feuille de route : [docs/plan.md](docs/plan.md).

## Stack

Nuxt 4 (SPA, `ssr: false`) · Nuxt UI 4 · Dexie (IndexedDB) · `@vite-pwa/nuxt` · Vitest.

## Développement

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

| Commande | Rôle |
|---|---|
| `pnpm lint` | ESLint |
| `pnpm typecheck` | Vérification TypeScript (vue-tsc) |
| `pnpm test` | Tests unitaires (Vitest, IndexedDB simulé par `fake-indexeddb`) |
| `pnpm build` / `pnpm preview` | Build de production / aperçu local |
| `pnpm icons` | Régénère les icônes PWA de `public/` |

## Organisation du code

```
app/
  types/finance.ts      Modèle de données (montants en centimes, dates ISO)
  utils/db.ts           Base Dexie (schéma versionné)
  utils/backup.ts       Export / restauration JSON
  utils/importers/      Lecture des exports CSV LCL et Trade Republic
  utils/labels.ts       Normalisation des libellés bancaires (clé « commerçant »)
  utils/pairing.ts      Appariement des virements entre comptes
  utils/categorize.ts   Moteur de règles de classement
  utils/budget.ts       Calcul du budget et du diagramme de flux (Sankey)
  utils/ledger.ts       Opérations en base : import, règles, comptes, catégories
  composables/          useLiveQuery (requêtes réactives), useLedger, useStorageStatus
  layouts/default.vue   Layout dashboard (barre latérale)
  pages/                Une page par section
tests/
  unit/                 Tests de la logique métier
  fixtures/             Exemples d'exports bancaires fictifs (LCL, Trade Republic)
```

## Synchronisation entre appareils (facultative)

Chiffrée de bout en bout avec la phrase secrète : Supabase ne stocke que des enregistrements chiffrés.

1. Créer un projet [Supabase](https://supabase.com) (offre gratuite) et exécuter une fois [`supabase/migrations/001_sync.sql`](supabase/migrations/001_sync.sql) dans *SQL Editor*.
2. *Authentication → Users* : créer son utilisateur (*Add user*) ou inviter une personne (*Invite user*), puis **désactiver les inscriptions** (*Sign In / Providers → Allow new users to sign up*).
3. Sur Vercel, définir `SUPABASE_URL` et `SUPABASE_PUBLISHABLE_KEY` (ou `SUPABASE_ANON_KEY`), par exemple via l'intégration Supabase, puis redéployer : elles sont lues au build. **Aucune clé secrète** (`SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `POSTGRES_*`) n'est utilisée ; on peut les retirer du projet Vercel.
4. Dans l'app : *Paramètres → Synchronisation entre appareils → Synchronisé*. Premier appareil : « Cet appareil devient la référence » ; les suivants : « Récupérer les données du compte » avec la même phrase secrète.

Le bouton « i » des Paramètres détaille ces étapes, ainsi que la connexion bancaire Enable Banking.

## Sauvegarde

*Paramètres → Sauvegarde* exporte toutes les données dans un fichier JSON **non chiffré**, et permet de les restaurer. Conservez ce fichier en lieu sûr : c'est la seule copie si le navigateur efface son stockage.
