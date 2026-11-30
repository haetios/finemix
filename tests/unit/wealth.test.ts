import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Account } from '~/types/finance'
import { accountBalance, accountBalanceAt } from '~/utils/balances'
import type { FinemixDB } from '~/utils/db'
import { addOperation, createHolding, deleteOperation, eventsFromOperations, holdingKey, isQuotable, valuationPrices } from '~/utils/holdings'
import { parseStatement } from '~/utils/importers'
import { acceptsBalanceAdjustment, acceptsManualEntries, addManualEntry, adjustBalance, deleteAccount, deleteManualEntry, ensureCategories, importStatement, saveRule, updateAccount } from '~/utils/ledger'
import { saveGoal } from '~/utils/goals'
import { accountPerformance, computePositions, tradeEventsFromTransactions } from '~/utils/portfolio'
import { computePerformances, computeWealth } from '~/utils/wealth'
import { computeWealthHistory } from '~/utils/wealthHistory'
import { createTestDb, setupDefaultAccounts } from '../helpers'

const LCL = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))
const TR = parseStatement(readFileSync(new URL('../fixtures/trade-republic.sample.csv', import.meta.url), 'utf8'))
const ISIN = 'IE0002XZSHO1'

let db: FinemixDB
let ids: Record<'lcl' | 'livret' | 'trCash' | 'trPea', string>

beforeEach(async () => {
  db = createTestDb()
  await ensureCategories(db)
  await setupDefaultAccounts(db)
  const all = await db.accounts.toArray()
  const id = (name: string) => all.find(a => a.name === name)!.id
  ids = { lcl: id('LCL — Compte courant'), livret: id('LCL — Livret A'), trCash: id('Trade Republic — Espèces'), trPea: id('Trade Republic — PEA') }
  await importStatement(db, LCL, { accountId: ids.lcl })
  await importStatement(db, TR, { accountsByRef: { DEFAULT: ids.trCash, PEA: ids.trPea } })
})

async function load() {
  const [accounts, transactions, categories] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.categories.toArray()])
  return { accounts, transactions, categories, account: (id: string) => accounts.find(a => a.id === id)! as Account }
}

describe('soldes à une date passée', () => {
  it('remonte le relevé LCL : 12,50 € au 31/10, 510,33 € au 22/11', async () => {
    const { accounts, transactions, categories, account } = await load()
    const at = (date: string) => accountBalanceAt(account(ids.lcl), transactions, categories, accounts, date)
    expect(at('2026-12-31')).toBe(51033)
    expect(at('2026-11-22')).toBe(51033)
    expect(at('2026-10-31')).toBe(1250)
  })

  it('reconstitue un compte calculé (TR Espèces : 90 € reçus le 16/10, puis versés au PEA)', async () => {
    const { accounts, transactions, categories, account } = await load()
    const at = (date: string) => accountBalanceAt(account(ids.trCash), transactions, categories, accounts, date)
    expect(at('2026-10-15')).toBe(0)
    expect(at('2026-10-16')).toBe(342) // +90,00 − 86,58 le même jour
    expect(at('2026-10-21')).toBe(0) // −3,42 renvoyés vers LCL
    expect(at('2026-11-02')).toBe(20000)
    expect(at('2026-12-31')).toBe(accountBalance(account(ids.trCash), transactions, categories, accounts).amount)
  })

  it('reconstitue le Livret A (solde initial daté + virements classés)', async () => {
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'out', categoryId: (await db.categories.filter(c => c.name === 'Livret A' && c.kind === 'savings').first())!.id })
    await updateAccount(db, ids.livret, { initialBalance: 100000, initialBalanceDate: '2026-10-31' })
    const { accounts, transactions, categories, account } = await load()
    const at = (date: string) => accountBalanceAt(account(ids.livret), transactions, categories, accounts, date)
    const lclOut = transactions.find(t => t.accountId === ids.lcl && t.merchantKey === 'M XXXXX XXXXX' && t.amount === -30000)!
    expect(at('2026-10-31')).toBe(100000)
    expect(at(lclOut.date)).toBe(130000)
    expect(at('2026-12-31')).toBe(accountBalance(account(ids.livret), transactions, categories, accounts).amount)
  })
})

describe('patrimoine', () => {
  it('additionne espèces et titres, et répartit par classe d\'actif', async () => {
    const { accounts, transactions, categories } = await load()
    const positions = computePositions(tradeEventsFromTransactions(transactions), new Map([[ISIN, 700]]))
    const wealth = computeWealth({ accounts, transactions, categories, positions })
    const pea = wealth.accounts.find(w => w.account.id === ids.trPea)!
    expect(pea).toMatchObject({ cash: 0, securities: 37 * 700, securitiesCost: 26528, total: 37 * 700 })
    expect(wealth.total).toBe(51033 + 37 * 700)
    expect(wealth.missingPrices).toBe(false)
    expect(wealth.allocation.map(s => [s.label, s.value])).toEqual([['Liquidités', 51033], ['ETF et fonds', 37 * 700]])
  })

  it('compte un titre sans cours à son coût de revient et le signale', async () => {
    const { accounts, transactions, categories } = await load()
    const wealth = computeWealth({ accounts, transactions, categories, positions: computePositions(tradeEventsFromTransactions(transactions)) })
    expect(wealth.missingPrices).toBe(true)
    expect(wealth.accounts.find(w => w.account.id === ids.trPea)).toMatchObject({ securities: null, total: null })
    expect(wealth.total).toBe(51033 + 26528)
  })

  it('reconstitue la courbe mois par mois', async () => {
    const { accounts, transactions, categories } = await load()
    const events = tradeEventsFromTransactions(transactions)
    const quotes = [
      { key: 'WPEA.PA|2026-10-31', symbol: 'WPEA.PA', date: '2026-10-31', close: 720 },
      { key: 'WPEA.PA|2026-11-20', symbol: 'WPEA.PA', date: '2026-11-20', close: 700 }
    ]
    const points = computeWealthHistory({ accounts, transactions, categories, events, quotes, sources: { [ISIN]: { symbol: 'WPEA.PA', checkedAt: '' } }, manual: {}, today: '2026-11-24' })
    expect(points.map(p => p.date)).toEqual(['2026-10-31', '2026-11-24'])
    // 31/10 : LCL 12,50 € + TR Espèces 0 € ; 12 parts à 7,20 €.
    expect(points[0]).toMatchObject({ month: '2026-10', cash: 1250, securities: 12 * 720 })
    expect(points[1]).toMatchObject({ month: '2026-11', cash: 51033, securities: 37 * 700, total: 51033 + 37 * 700 })
  })
})

describe('placements saisis à la main', () => {
  it('crée un placement, valorise par la dernière valorisation et calcule sa performance', async () => {
    const holding = await createHolding(db, { accountId: ids.livret, name: 'Studio', assetType: 'real_estate' })
    expect(holdingKey(holding)).toBe(`manual:${holding.id}`)
    expect(isQuotable(holdingKey(holding))).toBe(false)
    await addOperation(db, { holdingId: holding.id, date: '2020-01-15', type: 'buy', quantity: 1, amount: 10_000_000 })
    await addOperation(db, { holdingId: holding.id, date: '2025-06-30', type: 'valuation', amount: 12_000_000 })
    await addOperation(db, { holdingId: holding.id, date: '2024-06-30', type: 'valuation', amount: 11_000_000 })
    await addOperation(db, { holdingId: holding.id, date: '2025-12-31', type: 'dividend', amount: 50_000 })

    const [holdings, operations] = await Promise.all([db.holdings.toArray(), db.operations.toArray()])
    const events = eventsFromOperations(holdings, operations)
    expect(events.map(e => [e.type, e.amount]).sort()).toEqual([['buy', -10_000_000], ['dividend', 50_000]])
    const quantities = new Map(computePositions(events).map(p => [p.key, p.quantity]))
    const prices = valuationPrices(holdings, operations, quantities)
    expect(prices[holdingKey(holding)]).toEqual({ price: 12_000_000, date: '2025-06-30' })

    const [position] = computePositions(events, new Map([[holdingKey(holding), 12_000_000]]))
    expect(position).toMatchObject({ assetClass: 'REAL_ESTATE', value: 12_000_000, unrealizedGain: 2_000_000, dividends: 50_000 })

    // Placement manuel : les flux sont l'achat (apport) et le loyer (retrait).
    const perf = accountPerformance([], 12_000_000, '2026-01-15', events)
    expect(perf.netContributions).toBe(10_000_000 - 50_000)
    expect(perf.annualizedReturn).toBeGreaterThan(0.03)
    expect(perf.annualizedReturn).toBeLessThan(0.04)
  })

  it('reconnaît un ISIN saisi (cours automatiques) et supprime le placement avec sa dernière opération', async () => {
    const holding = await createHolding(db, { accountId: ids.trPea, name: 'Air Liquide', assetType: 'stock', isin: ' fr0000120073 ' })
    expect(holding.isin).toBe('FR0000120073')
    expect(isQuotable(holdingKey(holding))).toBe(true)
    const op = await addOperation(db, { holdingId: holding.id, date: '2026-11-01', type: 'buy', quantity: 2, amount: 34_000 })
    expect(op.unitPrice).toBe(17_000)
    // Sur le PEA, l'achat manuel s'ajoute aux versements comme apport (et non comme un gain).
    const [holdings, operations] = await Promise.all([db.holdings.toArray(), db.operations.toArray()])
    const pea = (await db.transactions.toArray()).filter(t => t.accountId === ids.trPea)
    expect(accountPerformance(pea, 37 * 700 + 2 * 17_000, '2026-11-24', eventsFromOperations(holdings, operations)).netContributions).toBe(26428 + 34_000)

    await deleteOperation(db, op.id)
    expect(await db.holdings.count()).toBe(0)
  })
})

describe('performance des comptes et du portefeuille (relecture phase 3)', () => {
  async function performances(prices: Map<string, number>, today = '2026-11-24') {
    const { accounts, transactions, categories } = await load()
    const [holdings, operations] = await Promise.all([db.holdings.toArray(), db.operations.toArray()])
    const events = [...tradeEventsFromTransactions(transactions), ...eventsFromOperations(holdings, operations)]
    const positions = computePositions(events, prices, today)
    const wealth = computeWealth({ accounts, transactions, categories, positions: positions.filter(p => p.quantity > 0) })
    return computePerformances(wealth, transactions, events, positions, today)
  }

  it('ne compte pas le solde d\'un livret comme plus-value d\'un placement qui y est rangé', async () => {
    await updateAccount(db, ids.livret, { initialBalance: 1_000_000, initialBalanceDate: '2026-01-01' })
    const holding = await createHolding(db, { accountId: ids.livret, name: 'Air Liquide', assetType: 'stock', isin: 'FR0000120073' })
    await addOperation(db, { holdingId: holding.id, date: '2026-06-02', type: 'buy', quantity: 1, amount: 100_000 })
    const { accounts } = await performances(new Map([[ISIN, 700], ['FR0000120073', 100_000]]))
    const livret = accounts.find(r => r.account.id === ids.livret)!
    // Mode « virements » : seuls les titres sont mesurés (achat 1 000 €, valeur 1 000 €).
    expect(livret.performance).toMatchObject({ netContributions: 100_000, value: 100_000, gain: 0 })
  })

  it('compte le solde initial d\'un compte-titres comme un apport daté', async () => {
    await updateAccount(db, ids.trPea, { initialBalance: 5_000, initialBalanceDate: '2026-10-01' })
    const { accounts } = await performances(new Map([[ISIN, 700]]))
    const pea = accounts.find(r => r.account.id === ids.trPea)!
    expect(pea.performance.netContributions).toBe(26428 + 5_000)
    expect(pea.performance.value).toBe(5_000 + 37 * 700)
    expect(pea.performance.gain).toBe(5_000 + 37 * 700 - 26428 - 5_000)
  })

  it('calcule un rendement annualisé par position et pour le portefeuille global', async () => {
    const holding = await createHolding(db, { accountId: ids.trPea, name: 'Titre ancien', assetType: 'stock', isin: 'FR0000120073' })
    await addOperation(db, { holdingId: holding.id, date: '2024-11-24', type: 'buy', quantity: 10, amount: 100_000 })
    const today = '2026-11-24'
    const { accounts, global } = await performances(new Map([[ISIN, 700], ['FR0000120073', 12_100]]), today)
    const old = accounts.flatMap(r => r.allPositions).find(p => p.key === 'FR0000120073')!
    expect(old.annualizedReturn).toBeCloseTo(0.1, 4) // 1 000 € → 1 210 € en 2 ans
    expect(accounts.flatMap(r => r.allPositions).find(p => p.key === ISIN)!.annualizedReturn).toBeNull() // moins d'un an
    expect(global).not.toBeNull()
    expect(global!.netContributions).toBe(26428 + 100_000)
    expect(global!.annualizedReturn).not.toBeNull()
  })

  it('valorise le dernier point de la courbe au cours le plus récent (manuel ou de marché)', async () => {
    const { accounts, transactions, categories } = await load()
    const points = computeWealthHistory({
      accounts, transactions, categories,
      events: tradeEventsFromTransactions(transactions),
      quotes: [{ key: 'WPEA.PA|2026-11-20', symbol: 'WPEA.PA', date: '2026-11-20', close: 700 }],
      sources: { [ISIN]: { symbol: 'WPEA.PA', checkedAt: '' } },
      manual: { [ISIN]: { price: 800, date: '2026-11-22' } },
      today: '2026-11-24'
    })
    expect(points.at(-1)!.securities).toBe(37 * 800)
  })
})

describe('corrections de la relecture phase 4', () => {
  it('n\'ajoute pas aux apports les virements antérieurs au solde initial, même à 0 €', async () => {
    // Solde initial 0 € au 31/10 : le versement PEA du 16/10 (86,58 €) y est déjà inclus.
    await updateAccount(db, ids.trPea, { initialBalance: 0, initialBalanceDate: '2026-10-31' })
    const { accounts, transactions, categories } = await load()
    const events = tradeEventsFromTransactions(transactions)
    const positions = computePositions(events, new Map([[ISIN, 700]]), '2026-11-24')
    const wealth = computeWealth({ accounts, transactions, categories, positions })
    const pea = computePerformances(wealth, transactions, events, positions, '2026-11-24').accounts.find(r => r.account.id === ids.trPea)!
    expect(pea.performance.netContributions).toBe(17770)
  })

  it('compte tous les virements quand le solde initial n\'a pas de date (0 € ou non)', async () => {
    const contributions = async () => {
      const { accounts, transactions, categories } = await load()
      const events = tradeEventsFromTransactions(transactions)
      const positions = computePositions(events, new Map([[ISIN, 700]]), '2026-11-24')
      const wealth = computeWealth({ accounts, transactions, categories, positions })
      return computePerformances(wealth, transactions, events, positions, '2026-11-24').accounts.find(r => r.account.id === ids.trPea)!.performance.netContributions
    }
    await updateAccount(db, ids.trPea, { initialBalance: 0 })
    expect(await contributions()).toBe(26428)
    await updateAccount(db, ids.trPea, { initialBalance: 5_000 })
    expect(await contributions()).toBe(26428 + 5_000)
  })

  it('ignore une date de départ saisie sans montant', async () => {
    // Date au 23/11 mais montant vide : les versements des 16/10 et 16/11 comptent.
    await updateAccount(db, ids.trPea, { initialBalanceDate: '2026-11-23' })
    const { accounts, transactions, categories } = await load()
    const events = tradeEventsFromTransactions(transactions)
    const positions = computePositions(events, new Map([[ISIN, 700]]), '2026-11-24')
    const wealth = computeWealth({ accounts, transactions, categories, positions })
    const pea = computePerformances(wealth, transactions, events, positions, '2026-11-24').accounts.find(r => r.account.id === ids.trPea)!
    expect(pea.performance.netContributions).toBe(26428)
  })

  it('suit dans la courbe le montant investi et la valeur de chaque compte', async () => {
    const { accounts, transactions, categories } = await load()
    const points = computeWealthHistory({
      accounts, transactions, categories,
      events: tradeEventsFromTransactions(transactions),
      quotes: [{ key: 'WPEA.PA|2026-11-20', symbol: 'WPEA.PA', date: '2026-11-20', close: 700 }],
      sources: { [ISIN]: { symbol: 'WPEA.PA', checkedAt: '' } },
      manual: {},
      today: '2026-11-24'
    })
    expect(points[0]).toMatchObject({ invested: 8_758 }) // 31/10 : 12 parts, sans cours → au coût
    expect(points[1]).toMatchObject({ invested: 26_528, securities: 37 * 700 })
    expect(points[1]!.byAccount[ids.trPea]).toBe(37 * 700) // espèces 0 + titres
    expect(points[1]!.byAccount[ids.lcl]).toBe(51033)
  })

  it('retire un compte supprimé de ses objectifs, et supprime le matelas devenu sans compte', async () => {
    const emergency = await saveGoal(db, { kind: 'emergency', name: 'Matelas', targetAmount: 0, months: 3, accountIds: [ids.livret], icon: '', color: '' })
    const savings = await saveGoal(db, { name: 'Apport', targetAmount: 100_000, accountIds: [ids.livret, ids.trPea], icon: '', color: '' })
    await deleteAccount(db, ids.livret)
    expect(await db.goals.get(emergency.id)).toBeUndefined()
    expect((await db.goals.get(savings.id))?.accountIds).toEqual([ids.trPea])
  })
})

describe('intérêts et ajustement de solde (phase 7c)', () => {
  const livretBalance = async () => {
    const { accounts, transactions, categories, account } = await load()
    return accountBalance(account(ids.livret), transactions, categories, accounts).amount
  }

  it('n\'accepte les saisies que sur les comptes hors budget à solde calculé', async () => {
    const { account } = await load()
    expect(acceptsManualEntries(account(ids.livret))).toBe(true)
    expect(acceptsManualEntries(account(ids.trPea))).toBe(true)
    expect(acceptsManualEntries(account(ids.lcl))).toBe(false) // relevé
    expect(acceptsManualEntries(account(ids.trCash))).toBe(false) // budget
    await expect(addManualEntry(db, { accountId: ids.lcl, date: '2026-12-31', amount: 100, kind: 'interest' })).rejects.toThrow()
  })

  it('ajoute des intérêts au solde du Livret A, rangés en « Intérêts », hors budget', async () => {
    await updateAccount(db, ids.livret, { initialBalance: 100000, initialBalanceDate: '2026-10-31' })
    const before = await livretBalance()
    const tx = await addManualEntry(db, { accountId: ids.livret, date: '2026-12-31', amount: 1530, kind: 'interest' })
    expect(await livretBalance()).toBe(before + 1530)
    expect((await db.categories.get(tx.categoryId))?.name).toBe('Intérêts')
    // Courbe : les intérêts n'apparaissent qu'à partir de leur date.
    const { accounts, transactions, categories, account } = await load()
    expect(accountBalanceAt(account(ids.livret), transactions, categories, accounts, '2026-12-30')).toBe(before)

    await deleteManualEntry(db, tx.id)
    expect(await livretBalance()).toBe(before)
  })

  it('ajuste le solde au solde réel : écart positif en intérêts, négatif en ajustement', async () => {
    await updateAccount(db, ids.livret, { initialBalance: 100000, initialBalanceDate: '2026-10-31' })
    const before = await livretBalance()
    expect(await adjustBalance(db, ids.livret, '2026-12-31', before + 2000)).toEqual({ gap: 2000, initialized: false })
    expect(await livretBalance()).toBe(before + 2000)
    expect((await adjustBalance(db, ids.livret, '2026-12-31', before + 2000)).gap).toBe(0) // rien à ajouter
    expect((await adjustBalance(db, ids.livret, '2026-12-31', before + 1500)).gap).toBe(-500)
    expect(await livretBalance()).toBe(before + 1500)
    const kinds = (await db.transactions.where('accountId').equals(ids.livret).toArray()).map(t => t.kind).sort()
    expect(kinds).toEqual(['adjustment', 'interest'])
  })

  it('premier ajustement sans solde initial : le solde saisi devient le solde initial', async () => {
    expect(await adjustBalance(db, ids.livret, '2026-11-24', 125040)).toEqual({ gap: 0, initialized: true })
    const livret = (await db.accounts.get(ids.livret))!
    expect([livret.initialBalance, livret.initialBalanceDate]).toEqual([125040, '2026-11-24'])
    expect(await db.transactions.where('accountId').equals(ids.livret).count()).toBe(0)
    // Correction le même jour (faute de frappe) : le solde initial est remplacé, sans intérêts fantômes.
    expect(await adjustBalance(db, ids.livret, '2026-11-24', 120000)).toEqual({ gap: 0, initialized: true })
    expect((await db.accounts.get(ids.livret))!.initialBalance).toBe(120000)
    expect(await db.transactions.where('accountId').equals(ids.livret).count()).toBe(0)
    // Avant la date du solde initial : refusé (ajustement comme intérêts).
    await expect(adjustBalance(db, ids.livret, '2026-11-01', 90000)).rejects.toThrow(/solde initial/)
    await expect(addManualEntry(db, { accountId: ids.livret, date: '2026-11-24', amount: 100, kind: 'interest' })).rejects.toThrow(/solde initial/)
    // Réservé aux livrets : pas sur un PEA (solde calculé = espèces seulement).
    const { account } = await load()
    expect(acceptsBalanceAdjustment(account(ids.trPea))).toBe(false)
    await expect(adjustBalance(db, ids.trPea, '2026-11-24', 100)).rejects.toThrow()
  })

  it('compte les intérêts d\'un PEA comme un gain, pas comme un apport', async () => {
    await addManualEntry(db, { accountId: ids.trPea, date: '2026-11-20', amount: 500, kind: 'interest' })
    const { accounts, transactions, categories } = await load()
    const events = tradeEventsFromTransactions(transactions)
    const positions = computePositions(events, new Map([[ISIN, 700]]), '2026-11-24')
    const wealth = computeWealth({ accounts, transactions, categories, positions })
    const pea = computePerformances(wealth, transactions, events, positions, '2026-11-24').accounts.find(r => r.account.id === ids.trPea)!
    expect(pea.performance.netContributions).toBe(26428)
  })
})
