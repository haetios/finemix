import { describe, expect, it } from 'vitest'
import {
  BackupError,
  backupFileName,
  countBackupRows,
  createBackup,
  parseBackup,
  restoreBackup,
  validateBackup,
  type FinemixBackup
} from '~/utils/backup'
import { DB_SCHEMA_VERSION, TABLE_NAMES, type FinemixDB } from '~/utils/db'
import { SettingKey, getSetting } from '~/utils/settings'
import type { Account, Transaction } from '~/types/finance'
import { createTestDb } from '../helpers'

const NOW = new Date('2026-11-23T10:00:00.000Z')

const account: Account = {
  id: 'acc-lcl',
  institutionId: 'inst-lcl',
  name: 'LCL — Compte courant',
  type: 'checking',
  balance: 51033,
  includeInBudget: true
}

const transaction: Transaction = {
  id: 'tx-1',
  accountId: 'acc-lcl',
  hash: 'abc',
  date: '2026-10-30',
  bookingDate: '2026-11-02',
  amount: -3145,
  rawLabel: 'CB  BURGER KING      30/10/26',
  merchantKey: 'BURGER KING',
  categoryId: 'cat-unknown',
  categorySource: 'default'
}

async function seed(db: FinemixDB) {
  await db.accounts.add(account)
  await db.transactions.add(transaction)
  await db.settings.put({ key: 'holderNames', value: ['M XXXXX XXXXX'] })
  await db.syncMeta.put({ table: 'accounts', id: 'acc-lcl', updatedAt: NOW.toISOString(), deleted: false })
}

function validBackup(overrides: Partial<FinemixBackup> = {}): FinemixBackup {
  return { app: 'finemix', schemaVersion: DB_SCHEMA_VERSION, exportedAt: NOW.toISOString(), tables: {}, ...overrides }
}

describe('createBackup', () => {
  it('exporte toutes les tables et marque la date de sauvegarde', async () => {
    const db = createTestDb()
    await seed(db)

    const backup = await createBackup(db, NOW)

    expect(backup.app).toBe('finemix')
    expect(backup.schemaVersion).toBe(DB_SCHEMA_VERSION)
    expect(backup.exportedAt).toBe(NOW.toISOString())
    // Toutes les tables sauf l'état de synchronisation, propre à l'appareil.
    expect(Object.keys(backup.tables).sort()).toEqual(TABLE_NAMES.filter(n => n !== 'syncMeta').sort())
    expect(backup.tables.accounts).toEqual([account])
    expect(backup.tables.transactions).toEqual([transaction])
    expect(backup.tables.settings).toContainEqual({ key: SettingKey.LastBackupAt, value: NOW.toISOString() })
  })

  it('remplace une ancienne date de sauvegarde au lieu de la dupliquer', async () => {
    const db = createTestDb()
    await db.settings.put({ key: SettingKey.LastBackupAt, value: '2026-01-01T00:00:00.000Z' })

    const backup = await createBackup(db, NOW)

    const entries = backup.tables.settings!.filter(row => row.key === SettingKey.LastBackupAt)
    expect(entries).toEqual([{ key: SettingKey.LastBackupAt, value: NOW.toISOString() }])
  })

  it('ne modifie pas la base', async () => {
    const db = createTestDb()
    await createBackup(db, NOW)
    expect(await getSetting(db, SettingKey.LastBackupAt)).toBeUndefined()
  })
})

describe('restoreBackup', () => {
  it('restaure exactement les données sauvegardées (aller-retour JSON)', async () => {
    const source = createTestDb()
    await seed(source)
    const json = JSON.stringify(await createBackup(source, NOW))

    const target = createTestDb()
    await target.accounts.add({ ...account, id: 'acc-other', name: 'À effacer' })

    await restoreBackup(target, parseBackup(json))

    expect(await target.accounts.toArray()).toEqual([account])
    expect(await target.transactions.toArray()).toEqual([transaction])
    expect(await target.syncMeta.count()).toBe(0) // jamais restauré
    expect(await getSetting(target, SettingKey.LastBackupAt)).toBe(NOW.toISOString())
  })

  it('vide les tables absentes de la sauvegarde', async () => {
    const db = createTestDb()
    await seed(db)

    await restoreBackup(db, validBackup({ tables: { accounts: [{ ...account }] } }))

    expect(await db.accounts.count()).toBe(1)
    expect(await db.transactions.count()).toBe(0)
    expect(await db.settings.count()).toBe(0)
  })

  it('est atomique : en cas d\'erreur, les données actuelles restent intactes', async () => {
    const db = createTestDb()
    await seed(db)

    // Deux transactions avec la même clé primaire → bulkAdd échoue.
    const broken = validBackup({
      tables: {
        accounts: [{ ...account, id: 'acc-new' }],
        transactions: [{ ...transaction }, { ...transaction }]
      }
    })

    await expect(restoreBackup(db, broken)).rejects.toThrow()

    expect(await db.accounts.toArray()).toEqual([account])
    expect(await db.transactions.toArray()).toEqual([transaction])
  })
})

describe('validateBackup / parseBackup', () => {
  it('accepte une sauvegarde valide', () => {
    expect(validateBackup(validBackup({ tables: { accounts: [{ ...account }] } }))).toBeTruthy()
  })

  it.each([
    ['un JSON non objet', [1, 2]],
    ['une autre application', { ...validBackup(), app: 'finary' }],
    ['une version invalide', { ...validBackup(), schemaVersion: 0 }],
    ['une version décimale', { ...validBackup(), schemaVersion: 1.5 }],
    ['une date d\'export invalide', { ...validBackup(), exportedAt: 'hier' }],
    ['des tables manquantes', { ...validBackup(), tables: undefined }],
    ['une table inconnue', validBackup({ tables: { comptes: [] } as never })],
    ['une table qui n\'est pas une liste', validBackup({ tables: { accounts: {} } as never })],
    ['un enregistrement sans clé primaire', validBackup({ tables: { accounts: [{ name: 'Sans id' }] } })],
    ['un enregistrement non objet', validBackup({ tables: { accounts: ['acc'] } as never })],
    ['une clé composée incomplète', validBackup({ tables: { syncMeta: [{ id: 'a1' }] } })]
  ])('refuse %s', (_, data) => {
    expect(() => validateBackup(data)).toThrow(BackupError)
  })

  it('refuse une sauvegarde d\'une version plus récente avec un message explicite', () => {
    expect(() => validateBackup(validBackup({ schemaVersion: DB_SCHEMA_VERSION + 1 })))
      .toThrow(/version plus récente/)
  })

  it('refuse un fichier qui n\'est pas du JSON', () => {
    expect(() => parseBackup('pas du json')).toThrow(/JSON valide/)
  })
})

describe('utilitaires', () => {
  it('compte les enregistrements par table', () => {
    const counts = countBackupRows(validBackup({ tables: { accounts: [{ ...account }], transactions: [] } }))
    expect(counts.accounts).toBe(1)
    expect(counts.transactions).toBe(0)
    expect(counts.goals).toBe(0)
  })

  it('nomme le fichier avec la date', () => {
    expect(backupFileName('2026-11-23')).toBe('finemix-sauvegarde-2026-11-23.json')
  })
})
