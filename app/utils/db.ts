import Dexie, { type EntityTable } from 'dexie'
import type {
  Account,
  Category,
  Connection,
  Goal,
  Holding,
  Institution,
  NetWorthSnapshot,
  Operation,
  PriceQuote,
  Rule,
  Setting,
  SyncMeta,
  Transaction
} from '~/types/finance'

export const DB_NAME = 'finemix'

/** Version courante du schéma IndexedDB. À incrémenter à chaque migration. */
export const DB_SCHEMA_VERSION = 1

/**
 * Index Dexie par table (la première entrée est la clé primaire).
 * Seuls les champs interrogés sont indexés ; les autres sont stockés tels quels.
 */
export const DB_SCHEMA = {
  institutions: 'id, name',
  connections: 'id, institutionId',
  accounts: 'id, institutionId, type',
  transactions: 'id, accountId, date, [accountId+date], categoryId, merchantKey, hash, externalId, transferPairId',
  categories: 'id, parentId, kind, system',
  rules: 'id, categoryId, priority',
  holdings: 'id, accountId, isin',
  operations: 'id, holdingId, date',
  priceQuotes: 'key, symbol, date',
  goals: 'id',
  netWorthSnapshots: 'date',
  settings: 'key',
  syncMeta: '[table+id], updatedAt'
} as const

export type TableName = keyof typeof DB_SCHEMA

export const TABLE_NAMES = Object.keys(DB_SCHEMA) as TableName[]

export class FinemixDB extends Dexie {
  institutions!: EntityTable<Institution, 'id'>
  connections!: EntityTable<Connection, 'id'>
  accounts!: EntityTable<Account, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  categories!: EntityTable<Category, 'id'>
  rules!: EntityTable<Rule, 'id'>
  holdings!: EntityTable<Holding, 'id'>
  operations!: EntityTable<Operation, 'id'>
  priceQuotes!: EntityTable<PriceQuote, 'key'>
  goals!: EntityTable<Goal, 'id'>
  netWorthSnapshots!: EntityTable<NetWorthSnapshot, 'date'>
  settings!: EntityTable<Setting, 'key'>
  syncMeta!: Dexie.Table<SyncMeta, [string, string]>

  constructor(name: string = DB_NAME) {
    super(name)
    this.version(DB_SCHEMA_VERSION).stores(DB_SCHEMA)
  }
}

let instance: FinemixDB | undefined

/** Base locale unique de l'application (créée à la première utilisation). */
export function getDb(): FinemixDB {
  instance ??= new FinemixDB()
  return instance
}
