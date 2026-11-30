import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Account } from '~/types/finance'
import { accountBalance, accountBalanceAt, operationsBalanceAt, reconciliationGap } from '~/utils/balances'
import { addDays } from '~/utils/dates'
import type { FinemixDB } from '~/utils/db'
import type { EbTransaction } from '~/utils/enablebanking/client'
import { mapTransactions } from '~/utils/enablebanking/mapping'
import { parseStatement } from '~/utils/importers'
import { ensureCategories, importStatement, reconcileBalance, replacePendingTransactions, updateAccount } from '~/utils/ledger'
import { createTestDb, setupDefaultAccounts } from '../helpers'

const LCL = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))

let db: FinemixDB
let lcl: string

const eb = (status: string, amount: string, label: string, date = '2026-11-24'): EbTransaction =>
  ({ status, transaction_amount: { amount, currency: 'EUR' }, credit_debit_indicator: 'DBIT', booking_date: date, remittance_information: [label] }) as EbTransaction

const categoryName = async (id: string) => (await db.categories.get(id))?.name

beforeEach(async () => {
  db = createTestDb()
  await ensureCategories(db)
  await setupDefaultAccounts(db)
  lcl = (await db.accounts.filter(a => a.name === 'LCL — Compte courant').first())!.id
  await importStatement(db, LCL, { accountId: lcl })
})

describe('opérations en attente', () => {
  it('sont lues à part (statut PDNG), sans identifiant durable', () => {
    const raw = [eb('BOOK', '10.00', 'CB FEU VERT 23/11/26'), eb('PDNG', '52.56', 'CARTE 1234567 CB CARREFOUR 23/11/26 CBLM XXXXX')]
    expect(mapTransactions(raw)).toHaveLength(1)
    const [pending] = mapTransactions(raw, 'PDNG')
    expect(pending).toMatchObject({ pending: true, amount: -5256, merchantKey: 'CARREFOUR' })
    expect(pending!.hash.startsWith('ebp|')).toBe(true)
    expect(pending!.externalId).toBeUndefined()
  })

  it('sont rangées en « En attente », remplacées à chaque synchronisation, hors soldes et hors dédoublonnage', async () => {
    const before = await db.transactions.count()
    await replacePendingTransactions(db, lcl, mapTransactions([eb('PDNG', '52.56', 'CB CARREFOUR 23/11/26'), eb('PDNG', '3.00', 'CB SUMUP*CAFEDUQUAI 24/11/26')], 'PDNG'))
    const pending = await db.transactions.filter(t => t.pending === true).toArray()
    expect(pending).toHaveLength(2)
    expect(await categoryName(pending[0]!.categoryId)).toBe('En attente')

    // Synchronisation suivante : l'une est comptabilisée, l'autre toujours en attente.
    await replacePendingTransactions(db, lcl, mapTransactions([eb('PDNG', '3.00', 'CB SUMUP*CAFEDUQUAI 24/11/26')], 'PDNG'))
    expect(await db.transactions.filter(t => t.pending === true).count()).toBe(1)
    // La version comptabilisée n'est pas prise pour un doublon de l'opération en attente.
    const booked = await importStatement(db, { format: 'enable_banking', transactions: mapTransactions([eb('BOOK', '3.00', 'CB SUMUP*CAFEDUQUAI 24/11/26', '2026-11-25')]), issues: [], unknownTypes: [] }, { accountId: lcl })
    expect(booked.added).toBe(1)
    // … et elle remplace sa version en attente (même montant, date proche).
    expect(await db.transactions.filter(t => t.pending === true).count()).toBe(0)
    expect(await db.transactions.count()).toBe(before + 1)

    // Hors solde calculé.
    const account = (await db.accounts.get(lcl))! as Account
    await updateAccount(db, lcl, { initialBalance: 0, initialBalanceDate: '2026-01-01' })
    const all = await db.transactions.toArray()
    const withoutPending = all.filter(t => !t.pending)
    expect(operationsBalanceAt({ ...account, initialBalance: 0, initialBalanceDate: '2026-01-01' }, all, '2026-12-31'))
      .toBe(operationsBalanceAt({ ...account, initialBalance: 0, initialBalanceDate: '2026-01-01' }, withoutPending, '2026-12-31'))
    expect(accountBalance(account, all, [], []).amount).toBe(account.balance)
    // Courbe du patrimoine : un solde passé de compte à relevé ignore aussi les opérations en attente.
    const past = account.balanceAt ? addDays(account.balanceAt, -30) : '2026-10-01'
    expect(accountBalanceAt(account, all, [], [], past)).toBe(accountBalanceAt(account, withoutPending, [], [], past))
  })

  it('une opération comptabilisée importée par CSV retire l\'opération en attente correspondante', async () => {
    await replacePendingTransactions(db, lcl, mapTransactions([eb('PDNG', '7.77', 'CB BOULANGERIE 20/11/26', '2026-11-20')], 'PDNG'))
    const [first] = await db.transactions.filter(t => t.pending === true).toArray()
    // Synchronisation suivante, même opération toujours en attente : même horodatage d'import.
    await replacePendingTransactions(db, lcl, mapTransactions([eb('PDNG', '7.77', 'CB BOULANGERIE 20/11/26', '2026-11-20')], 'PDNG'))
    expect((await db.transactions.filter(t => t.pending === true).first())!.importedAt).toBe(first!.importedAt)
    // Courbe du patrimoine : un solde passé du compte à relevé ignore l'opération en attente.
    const account = (await db.accounts.get(lcl))!
    const all = await db.transactions.toArray()
    const past = addDays(account.balanceAt!, -30)
    expect(accountBalanceAt(account, all, [], [], past)).toBe(accountBalanceAt(account, all.filter(t => !t.pending), [], [], past))

    const csv = { format: 'lcl' as const, transactions: [{ hash: 'lcl|test|1', date: '2026-11-25', bookingDate: '2026-11-26', amount: -777, kind: 'card' as const, rawLabel: 'CB BOULANGERIE 24/11/26', merchantKey: 'BOULANGERIE' }], issues: [], unknownTypes: [] }
    await importStatement(db, csv as never, { accountId: lcl })
    expect(await db.transactions.filter(t => t.pending === true).count()).toBe(0)
  })
})

describe('solde de départ et écart avec la banque', () => {
  it('compare le relevé au solde d\'après les opérations, puis enregistre l\'écart', async () => {
    const account = (await db.accounts.get(lcl))!
    expect(reconciliationGap(account, await db.transactions.toArray())).toBeUndefined() // pas de solde de départ

    // Solde de départ volontairement décalé de 10 € par rapport à la banque.
    const at = account.balanceAt!
    const exact = account.balance! - (await db.transactions.toArray()).filter(t => t.accountId === lcl && t.date > '2026-10-31' && t.date <= at).reduce((s, t) => s + t.amount, 0)
    await updateAccount(db, lcl, { initialBalance: exact - 1000, initialBalanceDate: '2026-10-31' })
    const gap = reconciliationGap((await db.accounts.get(lcl))!, await db.transactions.toArray())!
    expect(gap.gap).toBe(1000)

    expect(await reconcileBalance(db, lcl)).toBe(1000)
    const adjustment = (await db.transactions.filter(t => t.kind === 'adjustment').first())!
    expect(await categoryName(adjustment.categoryId)).toBe('Écart de rapprochement')
    expect(reconciliationGap((await db.accounts.get(lcl))!, await db.transactions.toArray())!.gap).toBe(0)
    expect(await reconcileBalance(db, lcl)).toBe(0)
  })

  it('addDays : date locale, changement de mois', () => {
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})
