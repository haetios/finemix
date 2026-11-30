import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { createBackup, restoreBackup } from '~/utils/backup'
import type { FinemixDB } from '~/utils/db'
import { parseStatement } from '~/utils/importers'
import { ensureCategories, importStatement, saveRule } from '~/utils/ledger'
import { getSetting, SettingKey, setSetting } from '~/utils/settings'
import { adoptRemote, becomeReference, recordHash, SyncError, syncOnce, type RemoteRecord, type RemoteStore } from '~/utils/sync/engine'
import { createVault, unlockVault, type VaultHeader } from '~/utils/vault'
import { createTestDb, setupDefaultAccounts } from '../helpers'

const LCL = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))
const PASSPHRASE = 'cheval agrafe correct'

/** Faux serveur : mêmes règles que la table `records` (clé user/tbl/id, horodatage serveur croissant). */
class FakeRemote implements RemoteStore {
  rows = new Map<string, RemoteRecord>()
  vault: VaultHeader | null = null
  private clock = 0
  private stamp() {
    return new Date(Date.UTC(2026, 10, 24, 0, 0, 0, ++this.clock)).toISOString()
  }

  async pull(since: string | null) {
    return [...this.rows.values()].filter(r => !since || r.synced_at! >= since).sort((a, b) => a.synced_at!.localeCompare(b.synced_at!))
  }

  async push(records: RemoteRecord[]) {
    for (const r of records) this.rows.set(`${r.tbl}|${r.id}`, { ...r, synced_at: this.stamp() })
  }

  async getVault() {
    return this.vault
  }

  async setVault(header: VaultHeader) {
    this.vault = header
  }

  async clear() {
    this.rows.clear()
    this.vault = null
  }
}

let remote: FakeRemote
let a: FinemixDB
let b: FinemixDB
let header: VaultHeader
let key: CryptoKey

async function seedDevice(db: FinemixDB) {
  await ensureCategories(db)
  await setupDefaultAccounts(db)
  const lcl = (await db.accounts.filter(x => x.name === 'LCL — Compte courant').first())!
  await importStatement(db, LCL, { accountId: lcl.id })
  await setSetting(db, SettingKey.QuoteSources, { XX0000000001: 'TEST.PA' })
  await setSetting(db, SettingKey.LastBackupAt, '2026-11-01T00:00:00.000Z') // propre à l'appareil
}

/** Contenu comparable d'une base (tables synchronisées). */
async function content(db: FinemixDB) {
  const sorted = async (table: 'accounts' | 'transactions' | 'categories' | 'rules') =>
    (await db.table(table).toArray()).map(recordHash).sort()
  return {
    accounts: await sorted('accounts'),
    transactions: await sorted('transactions'),
    categories: await sorted('categories'),
    rules: await sorted('rules'),
    quoteSources: await getSetting(db, SettingKey.QuoteSources)
  }
}

beforeEach(async () => {
  remote = new FakeRemote()
  a = createTestDb()
  b = createTestDb()
  ;({ header, key } = await createVault(PASSPHRASE, 1000))
  await seedDevice(a)
})

describe('synchronisation entre appareils', () => {
  it('ne transmet que du contenu chiffré, sans les données propres à l\'appareil', async () => {
    const result = await becomeReference(a, remote, key, header)
    expect(result.pushed).toBeGreaterThan(50)
    expect(remote.vault).toEqual(header)
    // Recherche de textes impossibles en base64 (espaces, guillemets, tirets longs) :
    // un mot court comme « LCL » pourrait apparaître par hasard dans le chiffré.
    const dump = JSON.stringify([...remote.rows.values()].map(r => r.ciphertext + r.iv)).replace(/\\/g, '')
    for (const plain of ['KFC NANTES', 'XXXXX XXXXX', 'LCL — Compte courant', '"merchantKey"', '"amount"']) {
      expect(dump).not.toContain(plain)
    }
    const tables = new Set([...remote.rows.values()].map(r => r.tbl))
    expect(tables.has('connections')).toBe(false)
    expect(tables.has('priceQuotes')).toBe(false)
    expect([...remote.rows.values()].some(r => r.tbl === 'settings' && r.id === SettingKey.LastBackupAt)).toBe(false)
    expect([...remote.rows.values()].some(r => r.tbl === 'settings' && r.id === SettingKey.QuoteSources)).toBe(true)
  })

  it('reproduit les données sur un second appareil qui récupère le compte', async () => {
    await becomeReference(a, remote, key, header)
    await seedDevice(b) // données locales différentes (autres identifiants) : remplacées
    await b.connections.add({ id: 'c1', institutionId: 'i', aspspName: 'LCL', aspspCountry: 'FR', sessionId: 's', validUntil: '2027-01-01', status: 'active', accounts: [] })

    const remoteHeader = (await remote.getVault())!
    const bKey = await unlockVault(remoteHeader, PASSPHRASE)
    await adoptRemote(b, remote, bKey, remoteHeader)

    expect(await content(b)).toEqual(await content(a))
    expect(await b.connections.count()).toBe(0) // sessions bancaires propres à l'appareil
    expect(await getSetting(b, SettingKey.Vault)).toEqual(remoteHeader)
    expect(await getSetting(b, SettingKey.LastBackupAt)).toBe('2026-11-01T00:00:00.000Z') // réglage local conservé
  })

  it('propage modifications et suppressions dans les deux sens, sans renvoi inutile', async () => {
    const first = await becomeReference(a, remote, key, header)
    const bKey = await unlockVault(header, PASSPHRASE)
    let cursorB = (await adoptRemote(b, remote, bKey, header)).cursor
    let cursorA = first.cursor

    // Rien n'a changé : aucun envoi.
    expect((await syncOnce(a, remote, key, cursorA)).pushed).toBe(0)

    // A crée une règle et supprime une opération.
    const kfc = (await a.transactions.filter(t => t.merchantKey.includes('KFC')).first())!
    const rule = await saveRule(a, { match: { type: 'merchantKey', value: kfc.merchantKey }, direction: 'out', categoryId: (await a.categories.filter(c => c.name === 'Courses').first())!.id })
    const removed = (await a.transactions.filter(t => t.merchantKey.includes('WEEZEVENT')).first())!
    await a.transactions.delete(removed.id)
    const sent = await syncOnce(a, remote, key, cursorA)
    expect(sent.pushed).toBeGreaterThanOrEqual(2) // règle + pierre tombale (+ opérations reclassées)
    cursorA = sent.cursor

    const received = await syncOnce(b, remote, bKey, cursorB)
    cursorB = received.cursor
    expect(received.pushed).toBe(0) // l'appareil B ne renvoie pas ce qu'il vient de recevoir
    expect(await b.rules.get(rule.id)).toBeDefined()
    expect(await b.transactions.get(removed.id)).toBeUndefined()
    expect(await content(b)).toEqual(await content(a))

    // B modifie un réglage partagé : A le reçoit.
    await setSetting(b, SettingKey.QuoteSources, { XX0000000001: 'TEST.PA', XX0000000002: 'AUTRE.PA' })
    await syncOnce(b, remote, bKey, cursorB)
    await syncOnce(a, remote, key, cursorA)
    expect(await getSetting(a, SettingKey.QuoteSources)).toEqual({ XX0000000001: 'TEST.PA', XX0000000002: 'AUTRE.PA' })
  })

  it('garde la version locale en cas de conflit et la renvoie', async () => {
    const first = await becomeReference(a, remote, key, header)
    const bKey = await unlockVault(header, PASSPHRASE)
    const adopted = await adoptRemote(b, remote, bKey, header)
    const account = (await a.accounts.toArray())[0]!

    await a.accounts.update(account.id, { name: 'Nom choisi sur A' })
    await syncOnce(a, remote, key, first.cursor)
    await b.accounts.update(account.id, { name: 'Nom choisi sur B' })
    const result = await syncOnce(b, remote, bKey, adopted.cursor)

    expect((await b.accounts.get(account.id))?.name).toBe('Nom choisi sur B')
    expect(result.pushed).toBe(1)
    await syncOnce(a, remote, key, first.cursor)
    expect((await a.accounts.get(account.id))?.name).toBe('Nom choisi sur B')
  })

  it('refuse une mauvaise phrase sans rien effacer, et détecte un enregistrement déplacé', async () => {
    await becomeReference(a, remote, key, header)
    await seedDevice(b)
    const before = await b.transactions.count()
    const other = await createVault('une autre phrase secrète', 1000)
    await expect(adoptRemote(b, remote, other.key, other.header)).rejects.toThrow(SyncError)
    expect(await b.transactions.count()).toBe(before)

    // Le serveur échange le contenu chiffré de deux opérations : déchiffrement refusé.
    const [x, y] = [...remote.rows.values()].filter(r => r.tbl === 'transactions')
    remote.rows.set(`transactions|${x!.id}`, { ...x!, iv: y!.iv, ciphertext: y!.ciphertext })
    await expect(syncOnce(createTestDb(), remote, key, null)).rejects.toThrow(/illisibles/)
  })
})

describe('corrections de la relecture phase 5', () => {
  it('n\'exporte ni ne restaure l\'état de synchronisation (syncMeta)', async () => {
    await becomeReference(a, remote, key, header)
    expect(await a.syncMeta.count()).toBeGreaterThan(50)
    const backup = await createBackup(a)
    expect(backup.tables.syncMeta).toBeUndefined()
    // Ancienne sauvegarde qui contiendrait syncMeta : ignorée à la restauration.
    await restoreBackup(a, { ...backup, tables: { ...backup.tables, syncMeta: [{ table: 'accounts', id: 'x', updatedAt: '2026-01-01T00:00:00.000Z', deleted: false, hash: 'h' }] } })
    expect(await a.syncMeta.count()).toBe(0)
  })

  it('refuse tout envoi avec une clé qui n\'est pas celle du compte (phrase réinitialisée)', async () => {
    await becomeReference(a, remote, key, header)
    const bKey = await unlockVault(header, PASSPHRASE)
    const linked = await adoptRemote(b, remote, bKey, header)
    // B supprime une opération puis réinitialise sa phrase (nouvelle clé) : rien ne doit partir.
    const removed = (await b.transactions.toArray())[0]!
    await b.transactions.delete(removed.id)
    const other = await createVault('une toute autre phrase', 1000)
    const before = JSON.stringify([...remote.rows.values()])
    await expect(syncOnce(b, remote, other.key, linked.cursor)).rejects.toThrow(/ne correspond pas/)
    expect(JSON.stringify([...remote.rows.values()])).toBe(before)
    // Avec la bonne clé, A et B continuent de fonctionner.
    await syncOnce(b, remote, bKey, linked.cursor)
    await syncOnce(a, remote, key, null)
    expect(await a.transactions.get(removed.id)).toBeUndefined()
  })

  it('propage aux autres appareils les suppressions d\'une nouvelle référence', async () => {
    const first = await becomeReference(a, remote, key, header)
    const bKey = await unlockVault(header, PASSPHRASE)
    await adoptRemote(b, remote, bKey, header)
    // B devient la référence après avoir perdu une opération : A doit la supprimer aussi.
    const gone = (await b.transactions.toArray())[0]!
    await b.transactions.delete(gone.id)
    await b.syncMeta.clear()
    await becomeReference(b, remote, bKey, header)
    await syncOnce(a, remote, key, first.cursor)
    expect(await a.transactions.get(gone.id)).toBeUndefined()
    expect(await content(a)).toEqual(await content(b))
  })

  it('reste correcte malgré des horloges d\'appareils décalées', async () => {
    await becomeReference(a, remote, key, header)
    const bKey = await unlockVault(header, PASSPHRASE)
    const linked = await adoptRemote(b, remote, bKey, header)
    const account = (await a.accounts.toArray())[0]!
    // A est en avance de plusieurs années, B à l'heure.
    await a.accounts.update(account.id, { name: 'Version A' })
    const sentA = await syncOnce(a, remote, key, null, new Date('2031-01-01T00:00:00Z'))
    const receivedB = await syncOnce(b, remote, bKey, linked.cursor, new Date('2026-11-24T10:00:00Z'))
    expect((await b.accounts.get(account.id))?.name).toBe('Version A')
    await b.accounts.update(account.id, { name: 'Version B' })
    await syncOnce(b, remote, bKey, receivedB.cursor, new Date('2026-11-24T10:05:00Z'))
    await syncOnce(a, remote, key, sentA.cursor, new Date('2031-01-01T00:05:00Z'))
    expect((await a.accounts.get(account.id))?.name).toBe('Version B')
  })
})
