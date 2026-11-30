import type { IsoDateTime, SyncMeta } from '~/types/finance'
import type { FinemixDB, TableName } from '../db'
import { SettingKey } from '../settings'
import { decryptJson, encryptJson, keyMatchesVault, type VaultHeader } from '../vault'

/**
 * Synchronisation chiffrée de bout en bout entre appareils (cf. docs/plan.md, phase 5).
 *
 * - Chaque enregistrement des tables synchronisées est chiffré (AES-GCM, clé du
 *   coffre) avec son couple table/identifiant en données associées : le serveur
 *   ne peut ni lire, ni déplacer un enregistrement d'une ligne à l'autre.
 * - Détection des changements par empreinte : la table `syncMeta` garde
 *   l'empreinte de la dernière version échangée ; un enregistrement dont
 *   l'empreinte diffère a été modifié localement, un enregistrement disparu a
 *   été supprimé.
 * - Un passage = réception (depuis le curseur serveur) puis envoi. Conflit (même
 *   enregistrement modifié des deux côtés depuis le dernier passage) : la
 *   version locale l'emporte et repart vers le serveur.
 * - Les appels réseau et le chiffrement ont lieu hors des transactions Dexie.
 */

/**
 * Tables synchronisées. Restent propres à l'appareil : `connections` (sessions
 * bancaires), `priceQuotes` (cache des cours), `syncMeta` (état de
 * synchronisation) et `netWorthSnapshots` (inutilisée, courbe reconstituée).
 */
export const SYNCED_TABLES = ['institutions', 'accounts', 'transactions', 'categories', 'rules', 'holdings', 'operations', 'goals', 'settings'] as const satisfies readonly TableName[]
export type SyncedTable = typeof SYNCED_TABLES[number]

/** Réglages partagés entre appareils (les autres sont propres à l'appareil). */
export const SYNCED_SETTINGS: readonly string[] = [
  SettingKey.DefaultCategoriesSeeded,
  SettingKey.EbCredentials,
  SettingKey.QuoteSources,
  SettingKey.ManualPrices,
  SettingKey.MerchantNames
]

/** Enregistrement tel que stocké sur le serveur. */
export interface RemoteRecord {
  tbl: string
  id: string
  updated_at: IsoDateTime
  deleted: boolean
  iv: string
  ciphertext: string
  /** Horodatage serveur (absent à l'envoi). */
  synced_at?: IsoDateTime
}

/** Accès au serveur (Supabase en production, faux serveur en test). */
export interface RemoteStore {
  /** Enregistrements écrits depuis `since` (inclus), par horodatage serveur croissant. */
  pull: (since: IsoDateTime | null) => Promise<RemoteRecord[]>
  push: (records: RemoteRecord[]) => Promise<void>
  getVault: () => Promise<VaultHeader | null>
  setVault: (header: VaultHeader) => Promise<void>
  /** Supprime toutes les données de l'utilisateur sur le serveur. */
  clear: () => Promise<void>
}

export class SyncError extends Error {
  override name = 'SyncError'
}

type Row = Record<string, unknown>

const primaryKey = (table: SyncedTable) => (table === 'settings' ? 'key' : 'id')
const context = (table: string, id: string) => `finemix-sync-v1|${table}|${id}`

/** JSON aux clés triées : même contenu, même texte, quel que soit l'ordre des champs. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(k => (value as Row)[k] !== undefined).map(k => `${JSON.stringify(k)}:${stableStringify((value as Row)[k])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** Empreinte rapide (cyrb53) d'un enregistrement. */
export function recordHash(record: unknown): string {
  const text = stableStringify(record)
  let h1 = 0xDEADBEEF
  let h2 = 0x41C6CE57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const isSynced = (table: SyncedTable, row: Row) => table !== 'settings' || SYNCED_SETTINGS.includes(String(row.key))

/** Contenu local synchronisable : table → identifiant → enregistrement. */
async function localRecords(db: FinemixDB): Promise<Map<string, { table: SyncedTable, id: string, row: Row }>> {
  const result = new Map<string, { table: SyncedTable, id: string, row: Row }>()
  for (const table of SYNCED_TABLES) {
    const rows = await db.table<Row>(table).toArray()
    for (const row of rows) {
      if (!isSynced(table, row)) continue
      const id = String(row[primaryKey(table)])
      result.set(`${table}|${id}`, { table, id, row })
    }
  }
  return result
}

export interface SyncResult {
  pulled: number
  pushed: number
  /** Nouveau curseur serveur (dernier `synced_at` reçu). */
  cursor: IsoDateTime | null
}

/** Marge de recouvrement du curseur (horodatage serveur posé à l'insertion, pas au commit). */
export const CURSOR_OVERLAP_MS = 60_000

const isSyncedTable = (tbl: string): tbl is SyncedTable => (SYNCED_TABLES as readonly string[]).includes(tbl)

/**
 * La clé ouvre-t-elle le coffre du compte ? Contrôle fait avant tout envoi : un
 * appareil dont la phrase a été réinitialisée ne doit jamais écrire avec une
 * autre clé (il rendrait le compte illisible pour les autres appareils).
 */
async function assertKeyMatchesAccount(remote: RemoteStore, key: CryptoKey): Promise<void> {
  const vault = await remote.getVault()
  if (!vault || !(await keyMatchesVault(vault, key))) {
    throw new SyncError('La phrase secrète de cet appareil ne correspond pas à celle du compte : reliez de nouveau l\'appareil (Paramètres, Synchronisation entre appareils).')
  }
}

/** Déchiffre les enregistrements reçus (pierres tombales comprises : elles sont chiffrées aussi). */
async function decryptAll(key: CryptoKey, incoming: RemoteRecord[]): Promise<{ record: RemoteRecord, row: Row | null }[]> {
  const result: { record: RemoteRecord, row: Row | null }[] = []
  for (const record of incoming) {
    if (!isSyncedTable(record.tbl)) continue
    let row: Row | null
    try {
      row = await decryptJson<Row | null>(key, { iv: record.iv, data: record.ciphertext }, context(record.tbl, record.id))
    } catch {
      throw new SyncError('Données de synchronisation illisibles : phrase secrète différente de celle du compte, ou données altérées.')
    }
    result.push({ record, row: record.deleted ? null : row })
  }
  return result
}

/**
 * Applique les enregistrements reçus. Un enregistrement est ignoré s'il est
 * identique à la dernière version échangée (comparaison d'empreintes, et non de
 * dates : les horloges des appareils peuvent différer), ou s'il a été modifié
 * localement depuis (conflit : la version locale repartira au serveur).
 */
async function applyIncoming(db: FinemixDB, decrypted: { record: RemoteRecord, row: Row | null }[]): Promise<number> {
  let applied = 0
  await db.transaction('rw', [...SYNCED_TABLES.map(t => db.table(t)), db.syncMeta], async () => {
    for (const { record, row } of decrypted) {
      const table = record.tbl as SyncedTable
      const meta = await db.syncMeta.get([table, record.id])
      const incomingHash = row ? recordHash(row) : undefined
      if (meta && meta.deleted === record.deleted && meta.hash === incomingHash) continue // déjà connu
      const current = await db.table<Row>(table).get(record.id)
      const locallyChanged = meta
        ? (current ? recordHash(current) !== meta.hash : !meta.deleted)
        : false
      if (locallyChanged) continue
      if (row) await db.table<Row>(table).put(row)
      else await db.table<Row>(table).delete(record.id)
      await db.syncMeta.put({ table, id: record.id, updatedAt: record.updated_at, deleted: record.deleted, ...(incomingHash ? { hash: incomingHash } : {}) })
      applied++
    }
  })
  return applied
}

/**
 * Envoie les changements locaux (créations, modifications, suppressions).
 * @param tombstones identifiants à supprimer en plus sur le serveur (`table|id`)
 */
async function pushChanges(db: FinemixDB, remote: RemoteStore, key: CryptoKey, now: Date, tombstones: Set<string> = new Set()): Promise<number> {
  const [records, metas] = await Promise.all([localRecords(db), db.syncMeta.toArray()])
  const known = new Map(metas.map(m => [`${m.table}|${m.id}`, m]))
  const stamp = now.toISOString()
  const outgoing: { meta: SyncMeta, record: RemoteRecord }[] = []

  for (const [ref, { table, id, row }] of records) {
    const hash = recordHash(row)
    const meta = known.get(ref)
    if (meta && !meta.deleted && meta.hash === hash) continue
    const blob = await encryptJson(key, row, context(table, id))
    outgoing.push({
      meta: { table, id, updatedAt: stamp, deleted: false, hash },
      record: { tbl: table, id, updated_at: stamp, deleted: false, iv: blob.iv, ciphertext: blob.data }
    })
  }
  const deleted = new Set([...known].filter(([ref, meta]) => !meta.deleted && !records.has(ref) && isSyncedTable(meta.table)).map(([ref]) => ref))
  for (const ref of tombstones) if (!records.has(ref)) deleted.add(ref)
  for (const ref of deleted) {
    const separator = ref.indexOf('|')
    const table = ref.slice(0, separator)
    const id = ref.slice(separator + 1)
    // Supprimé : pierre tombale (contenu vide chiffré, pour un format uniforme et authentifié).
    const blob = await encryptJson(key, null, context(table, id))
    outgoing.push({
      meta: { table, id, updatedAt: stamp, deleted: true },
      record: { tbl: table, id, updated_at: stamp, deleted: true, iv: blob.iv, ciphertext: blob.data }
    })
  }

  for (let i = 0; i < outgoing.length; i += 500) {
    await remote.push(outgoing.slice(i, i + 500).map(o => o.record))
  }
  if (outgoing.length > 0) await db.syncMeta.bulkPut(outgoing.map(o => o.meta))
  return outgoing.length
}

const maxCursor = (records: RemoteRecord[], cursor: IsoDateTime | null) =>
  records.reduce<IsoDateTime | null>((max, r) => (r.synced_at && (!max || r.synced_at > max) ? r.synced_at : max), cursor)

/**
 * Un passage de synchronisation : contrôle de la clé, réception puis envoi.
 * @param cursor curseur de réception du passage précédent (`null` : tout recevoir)
 */
export async function syncOnce(db: FinemixDB, remote: RemoteStore, key: CryptoKey, cursor: IsoDateTime | null, now: Date = new Date()): Promise<SyncResult> {
  await assertKeyMatchesAccount(remote, key)
  const since = cursor ? new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString() : null
  const incoming = await remote.pull(since)
  const pulled = await applyIncoming(db, await decryptAll(key, incoming))
  const pushed = await pushChanges(db, remote, key, now)
  return { pulled, pushed, cursor: maxCursor(incoming, cursor) }
}

/**
 * Premier branchement : cet appareil devient la référence. Le coffre du compte
 * devient le sien ; ses données sont envoyées, et tout ce que le compte contient
 * d'autre est supprimé par pierres tombales (que les autres appareils reçoivent).
 */
export async function becomeReference(db: FinemixDB, remote: RemoteStore, key: CryptoKey, vault: VaultHeader, now: Date = new Date()): Promise<SyncResult> {
  const existing = await remote.pull(null)
  await remote.setVault(vault)
  await db.syncMeta.clear()
  const stale = new Set(existing.filter(r => !r.deleted && isSyncedTable(r.tbl)).map(r => `${r.tbl}|${r.id}`))
  const pushed = await pushChanges(db, remote, key, now, stale)
  return { pulled: 0, pushed, cursor: maxCursor(await remote.pull(maxCursor(existing, null)), null) }
}

/**
 * Premier branchement : récupérer les données du compte. Les données locales
 * synchronisables sont effacées (ainsi que les connexions bancaires, liées aux
 * anciens comptes), l'en-tête du coffre du compte est adopté, puis tout est reçu.
 * La clé doit déjà avoir été déverrouillée avec l'en-tête du compte ; elle est
 * vérifiée (coffre et contenu) **avant** tout effacement.
 */
export async function adoptRemote(db: FinemixDB, remote: RemoteStore, key: CryptoKey, vault: VaultHeader, now: Date = new Date()): Promise<SyncResult> {
  if (!(await keyMatchesVault(vault, key))) throw new SyncError('Phrase secrète incorrecte pour les données de ce compte.')
  const incoming = await remote.pull(null)
  let decrypted: Awaited<ReturnType<typeof decryptAll>>
  try {
    decrypted = await decryptAll(key, incoming)
  } catch {
    throw new SyncError('Phrase secrète incorrecte pour les données de ce compte.')
  }
  await db.transaction('rw', [...SYNCED_TABLES.map(t => db.table(t)), db.syncMeta, db.connections], async () => {
    for (const table of SYNCED_TABLES) {
      if (table === 'settings') {
        await db.settings.filter(s => SYNCED_SETTINGS.includes(s.key)).delete()
      } else {
        await db.table(table).clear()
      }
    }
    await db.syncMeta.clear()
    await db.connections.clear()
    await db.settings.put({ key: SettingKey.Vault, value: vault })
  })
  const pulled = await applyIncoming(db, decrypted)
  const pushed = await pushChanges(db, remote, key, now)
  return { pulled, pushed, cursor: maxCursor(incoming, null) }
}
