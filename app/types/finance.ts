/**
 * Modèle de données Finemix (cf. docs/plan.md §3.2).
 *
 * Conventions :
 * - montants en centimes d'euro, entiers signés (jamais de flottants) ;
 * - dates au format ISO `YYYY-MM-DD` (date locale, sans fuseau horaire) ;
 * - identifiants : UUID générés côté client (`crypto.randomUUID()`).
 */

/** Montant en centimes d'euro (entier signé). */
export type Cents = number

/** Date locale au format `YYYY-MM-DD`. */
export type IsoDate = string

/** Horodatage ISO 8601 complet (ex. `2026-11-23T10:00:00.000Z`). */
export type IsoDateTime = string

export type InstitutionProvider = 'enablebanking' | 'file' | 'manual'

export interface Institution {
  id: string
  name: string
  provider: InstitutionProvider
  /** Nom de l'établissement côté Enable Banking (ASPSP). */
  aspspName?: string
  logo?: string
}

export type ConnectionStatus = 'active' | 'expired' | 'error'

/** Compte bancaire exposé par une session Enable Banking. */
export interface ConnectionAccount {
  /** Identifiant du compte dans la session (`uid`). */
  uid: string
  name?: string
  /** IBAN masqué (4 derniers caractères), pour l'affichage. */
  ibanEnd?: string
  /** Empreinte stable du compte, pour le retrouver lors d'un renouvellement. */
  identificationHash?: string
  /** Compte Finemix alimenté (absent = ignoré). */
  accountId?: string
  /** Dernière synchronisation réussie de ce lien (ISO) ; effacée si le compte Finemix change. */
  syncedAt?: string
}

/** Session Enable Banking (consentement PSD2). */
export interface Connection {
  id: string
  institutionId: string
  aspspName: string
  aspspCountry: string
  sessionId: string
  validUntil: IsoDateTime
  status: ConnectionStatus
  accounts: ConnectionAccount[]
  lastSyncAt?: IsoDateTime
  lastError?: string
  /** Date de la dernière erreur : évite de relancer la banque en boucle (quota). */
  lastErrorAt?: IsoDateTime
  /** Durée maximale de consentement acceptée par la banque (secondes), pour les renouvellements. */
  maxConsentSeconds?: number
}

export type AccountType = 'checking' | 'savings' | 'brokerage' | 'crypto' | 'real_estate' | 'loan' | 'other'

/**
 * Mode de calcul du solde :
 * - `statement` : solde lu dans les relevés importés (lignes de solde LCL) ;
 * - `transactions` : solde initial + somme des opérations du compte (historique complet, ex. Trade Republic) ;
 * - `transfers` : compte sans relevé (ex. Livret A) — solde initial + virements classés vers / depuis ce compte.
 */
export type BalanceMode = 'statement' | 'transactions' | 'transfers'

export interface Account {
  id: string
  institutionId: string
  connectionId?: string
  /** Identifiant externe (ex. Trade Republic : `DEFAULT` | `PEA`). */
  externalId?: string
  name: string
  type: AccountType
  balanceMode: BalanceMode
  /** Solde connu (mode `statement`) à la date `balanceAt`. */
  balance: Cents
  balanceAt?: IsoDate
  /** Solde de départ (modes `transactions` et `transfers`). */
  initialBalance?: Cents
  /** Date du solde de départ : seuls les mouvements postérieurs s'y ajoutent. */
  initialBalanceDate?: IsoDate
  /** Seul le compte courant alimente le budget. */
  includeInBudget: boolean
}

export type CategorySource = 'default' | 'rule' | 'manual' | 'transfer'

/**
 * Nature d'une opération. Seuls les `transfer` sont candidats à l'appariement
 * entre comptes (un paiement CB ne peut pas être un virement d'épargne).
 */
/**
 * `interest` / `adjustment` : saisies manuelles sur un compte d'épargne (intérêts,
 * écart constaté en ajustant le solde), comptées dans son solde quel que soit son mode.
 */
export type TransactionKind = 'card' | 'transfer' | 'debit' | 'trade' | 'fee' | 'other' | 'interest' | 'adjustment'

export interface Transaction {
  id: string
  accountId: string
  externalId?: string
  /** Empreinte de dédoublonnage (imports sans identifiant unique). */
  hash: string
  /** Date d'opération (date CB si présente). */
  date: IsoDate
  /** Date de comptabilisation / débit. */
  bookingDate: IsoDate
  amount: Cents
  kind: TransactionKind
  rawLabel: string
  merchantKey: string
  counterparty?: string
  /** Ligne d'origine de l'export (Trade Republic), conservée pour la phase Patrimoine. */
  raw?: Record<string, string>
  categoryId: string
  categorySource: CategorySource
  ruleId?: string
  /** Identifiant partagé par les deux jambes d'un virement entre comptes. */
  transferPairId?: string
  note?: string
  /**
   * Opération pas encore comptabilisée par la banque (statut `PDNG` d'Enable Banking) :
   * remplacée à chaque synchronisation, rangée en « En attente », hors dédoublonnage et soldes.
   */
  pending?: true
  /** Nom choisi pour cette opération seulement (prioritaire sur le nom du marchand). */
  displayName?: string
  /** Horodatage de l'import (surbrillance des nouvelles opérations ; absent avant cette version). */
  importedAt?: IsoDateTime
}

export type CategoryKind = 'income' | 'expense' | 'savings' | 'transfer'

export type SystemCategory
  = | 'unknown_expense'
    | 'unknown_income'
    | 'savings'
    | 'savings_withdrawal'
    | 'internal_transfer'
    | 'interest'
    | 'pending'
    | 'reconciliation'
    | 'investment'

export interface Category {
  id: string
  name: string
  /** Catégorie parente : profondeur maximale de 2 niveaux. */
  parentId?: string
  kind: CategoryKind
  icon: string
  /** Couleur hexadécimale (`#rrggbb`), utilisée aussi par les graphiques. */
  color: string
  /** Plafond mensuel de dépenses. */
  monthlyLimit?: Cents
  system?: SystemCategory
  /** Sous-catégorie d'Épargne / Retrait d'épargne liée à un compte d'épargne. */
  accountId?: string
}

export type RuleMatchType = 'merchantKey' | 'contains' | 'regex'

export interface Rule {
  id: string
  match: { type: RuleMatchType, value: string }
  direction: 'in' | 'out' | 'any'
  accountId?: string
  categoryId: string
  priority: number
  createdAt: IsoDateTime
}

export type AssetType = 'stock' | 'etf' | 'crypto' | 'real_estate' | 'other'

export interface Holding {
  id: string
  accountId: string
  assetType: AssetType
  isin?: string
  symbol?: string
  coingeckoId?: string
  name: string
  quantity: number
  manualPrice?: Cents
}

export type OperationType = 'buy' | 'sell' | 'dividend' | 'fee' | 'interest' | 'valuation'

export interface Operation {
  id: string
  holdingId: string
  date: IsoDate
  type: OperationType
  quantity?: number
  /** Prix unitaire en centimes (peut être fractionnaire : 7,215 € = 721,5). */
  unitPrice?: number
  amount: Cents
  source: 'tr_csv' | 'manual'
}

/** Cours de clôture mis en cache (EUR). */
export interface PriceQuote {
  /** `${symbol}|${date}` */
  key: string
  symbol: string
  date: IsoDate
  /** Cours en centimes (peut être fractionnaire). */
  close: number
}

export type GoalKind = 'savings' | 'emergency'

export interface Goal {
  id: string
  /** `emergency` : matelas de sécurité, cible = dépenses mensuelles moyennes × `months` (absent = `savings`). */
  kind?: GoalKind
  name: string
  /** Montant cible (objectif d'épargne) ; recalculé pour le matelas de sécurité. */
  targetAmount: Cents
  /** Durée de cotisation en années, comptée depuis `startDate` (prioritaire sur `targetDate`). */
  years?: number
  startDate?: IsoDate
  /** Échéance (objectifs créés avant la saisie en années). */
  targetDate?: IsoDate
  /** Matelas de sécurité : nombre de mois de dépenses à mettre de côté. */
  months?: number
  accountIds: string[]
  startAmount?: Cents
  icon: string
  color: string
}

export interface NetWorthSnapshot {
  date: IsoDate
  total: Cents
  byType: Partial<Record<AccountType, Cents>>
}

export interface Setting<T = unknown> {
  key: string
  value: T
}

/** État de synchronisation d'un enregistrement (dernière version échangée avec le serveur). */
export interface SyncMeta {
  table: string
  id: string
  updatedAt: IsoDateTime
  deleted: boolean
  /** Empreinte du contenu synchronisé : un enregistrement local dont l'empreinte diffère a changé. */
  hash?: string
}
