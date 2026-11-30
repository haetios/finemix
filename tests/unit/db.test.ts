import { describe, expect, it } from 'vitest'
import { DB_SCHEMA_VERSION, TABLE_NAMES } from '~/utils/db'
import { createTestDb } from '../helpers'

describe('FinemixDB', () => {
  it('ouvre toutes les tables du schéma', async () => {
    const db = createTestDb()
    await db.open()

    expect(db.verno).toBe(DB_SCHEMA_VERSION)
    expect(db.tables.map(t => t.name).sort()).toEqual([...TABLE_NAMES].sort())
  })

  it('interroge les transactions par compte et par période (index composé)', async () => {
    const db = createTestDb()
    const base = { hash: 'h', rawLabel: 'X', merchantKey: 'X', categoryId: 'c', categorySource: 'default' as const }
    await db.transactions.bulkAdd([
      { ...base, id: 't1', accountId: 'lcl', date: '2026-10-30', bookingDate: '2026-11-02', amount: -3145 },
      { ...base, id: 't2', accountId: 'lcl', date: '2026-11-01', bookingDate: '2026-11-02', amount: -2890 },
      { ...base, id: 't3', accountId: 'tr', date: '2026-11-02', bookingDate: '2026-11-02', amount: 20000 }
    ])

    const november = await db.transactions
      .where('[accountId+date]')
      .between(['lcl', '2026-11-01'], ['lcl', '2026-11-30'], true, true)
      .toArray()

    expect(november.map(t => t.id)).toEqual(['t2'])
  })

  it('utilise une clé composée pour syncMeta', async () => {
    const db = createTestDb()
    await db.syncMeta.put({ table: 'accounts', id: 'a1', updatedAt: '2026-11-23T10:00:00.000Z', deleted: false })
    await db.syncMeta.put({ table: 'accounts', id: 'a1', updatedAt: '2026-11-24T10:00:00.000Z', deleted: true })

    expect(await db.syncMeta.count()).toBe(1)
    expect((await db.syncMeta.get(['accounts', 'a1']))?.deleted).toBe(true)
  })
})
