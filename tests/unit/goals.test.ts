import { beforeEach, describe, expect, it } from 'vitest'
import type { Account, Category, Transaction } from '~/types/finance'
import { computeBudget } from '~/utils/budget'
import type { FinemixDB } from '~/utils/db'
import { averageMonthlyExpenses, defaultEmergencyAccount, deleteGoal, formatMonths, goalDeadline, goalProgress, goalValue, monthlyPace, saveGoal, sharedAccounts } from '~/utils/goals'
import { computeLimits, limitLevel } from '~/utils/limits'
import type { WealthPoint } from '~/utils/wealthHistory'
import { createTestDb } from '../helpers'

const account = (id: string, extra: Partial<Account> = {}): Account =>
  ({ id, institutionId: 'i', name: id, type: 'checking', balanceMode: 'statement', balance: 0, includeInBudget: true, ...extra })
const category = (id: string, extra: Partial<Category> = {}): Category =>
  ({ id, name: id, kind: 'expense', icon: '', color: '', ...extra })
let n = 0
const tx = (accountId: string, date: string, amount: number, categoryId: string): Transaction =>
  ({ id: `t${n++}`, accountId, date, bookingDate: date, amount, categoryId, categorySource: 'rule', hash: `h${n}`, kind: 'card', rawLabel: '', merchantKey: '' })

describe('dépenses mensuelles moyennes (matelas de sécurité)', () => {
  const accounts = [account('cc'), account('livret', { type: 'savings', includeInBudget: false, name: 'LCL — Livret A' })]
  const categories = [category('courses'), category('loyer'), category('salaire', { kind: 'income' })]
  const transactions = [
    tx('cc', '2026-08-03', -60_000, 'loyer'), // hors fenêtre (4e mois)
    tx('cc', '2026-09-03', -60_000, 'loyer'),
    tx('cc', '2026-09-10', -30_000, 'courses'),
    tx('cc', '2026-10-03', -60_000, 'loyer'),
    tx('cc', '2026-11-03', -60_000, 'loyer'),
    tx('cc', '2026-11-15', -24_000, 'courses'),
    tx('cc', '2026-11-28', 200_000, 'salaire'),
    tx('cc', '2026-12-02', -99_999, 'courses'), // mois en cours : exclu
    tx('livret', '2026-10-05', -50_000, 'courses') // hors budget : exclu
  ]

  it('fait la moyenne des 3 derniers mois complets', () => {
    const result = averageMonthlyExpenses({ transactions, accounts, categories }, '2026-12-10')
    expect(result.months).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(result.average).toBe((90_000 + 60_000 + 84_000) / 3) // 780 € par mois
  })

  it('se contente des mois disponibles et saute les mois vides', () => {
    const result = averageMonthlyExpenses({ transactions: transactions.filter(t => t.date >= '2026-10-01'), accounts, categories }, '2026-12-10')
    expect(result.months).toEqual(['2026-10', '2026-11'])
    expect(result.average).toBe(72_000)
    expect(averageMonthlyExpenses({ transactions: [], accounts, categories }, '2026-12-10')).toEqual({ average: 0, months: [] })
  })

  it('compte les dépenses comme le budget (hors épargne)', () => {
    const budget = computeBudget({ transactions, accounts, categories, start: '2026-11-01', end: '2026-11-30' })
    expect(budget.expenses).toBe(84_000)
  })

  it('propose le Livret A par défaut', () => {
    expect(defaultEmergencyAccount(accounts)?.id).toBe('livret')
    expect(defaultEmergencyAccount([account('cc'), account('ldds', { type: 'savings' })])?.id).toBe('ldds')
    expect(defaultEmergencyAccount([account('cc')])).toBeUndefined()
  })
})

describe('progression des objectifs', () => {
  const point = (month: string, byAccount: Record<string, number>): WealthPoint =>
    ({ month, date: `${month}-28`, cash: 0, securities: 0, invested: 0, total: 0, byAccount })

  it('additionne la valeur des comptes associés', () => {
    expect(goalValue({ accountIds: ['a', 'b', 'inconnu'] }, new Map([['a', 100], ['b', 250]]))).toBe(350)
  })

  it('mesure le rythme sur 6 mois au plus', () => {
    const history = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08']
      .map((month, i) => point(month, { a: 1_000 + i * 100, b: 50 }))
    expect(monthlyPace(['a'], history)).toBe(100) // (1 700 − 1 100) / 6
    expect(monthlyPace(['a'], history.slice(-3))).toBe(100)
    expect(monthlyPace(['a'], history.slice(-1))).toBeNull()
  })

  it('projette la date d\'atteinte et l\'effort nécessaire', () => {
    const behind = goalProgress({ current: 100_000, target: 400_000, pace: 20_000, targetDate: '2027-06-30', today: '2026-11-24' })
    expect(behind).toMatchObject({ remaining: 300_000, ratio: 0.25, projectedMonth: '2028-02', status: 'behind' })
    expect(behind.requiredMonthly).toBeCloseTo(300_000 / 7, 6) // nov. → juin : 7 mois
    expect(goalProgress({ current: 100_000, target: 400_000, pace: 50_000, targetDate: '2027-06-30', today: '2026-11-24' }).status).toBe('on_track')
    expect(goalProgress({ current: 100_000, target: 400_000, pace: 0, today: '2026-11-24' })).toMatchObject({ projectedMonth: null, requiredMonthly: null, status: 'no_progress' })
    expect(goalProgress({ current: 100_000, target: 400_000, pace: 30_000, today: '2026-11-24' })).toMatchObject({ projectedMonth: '2027-09', status: 'no_target_date' })
    expect(goalProgress({ current: 500_000, target: 400_000, pace: null, today: '2026-11-24' })).toMatchObject({ ratio: 1, remaining: 0, status: 'reached' })
  })

  it('signale les comptes partagés entre objectifs', () => {
    const goal = (id: string, accountIds: string[]) => ({ id, name: id, targetAmount: 0, accountIds, icon: '', color: '' })
    expect([...sharedAccounts([goal('a', ['livret', 'pea']), goal('b', ['livret']), goal('c', ['cto', 'cto'])])]).toEqual(['livret'])
  })
})

describe('enregistrement des objectifs', () => {
  let db: FinemixDB
  beforeEach(() => {
    db = createTestDb()
  })

  it('enregistre un matelas de sécurité et un objectif, en centimes entiers', async () => {
    const emergency = await saveGoal(db, { kind: 'emergency', name: 'Matelas de sécurité', targetAmount: 0, months: 5, accountIds: ['livret'], icon: 'i-lucide-shield', color: '#14b8a6' })
    const savings = await saveGoal(db, { name: 'Apport immo', targetAmount: 1_234_567.4, months: 5, targetDate: '', accountIds: ['livret', 'pea'], icon: 'i-lucide-house', color: '#6366f1' })
    expect(await db.goals.get(emergency.id)).toMatchObject({ kind: 'emergency', months: 5 })
    const stored = (await db.goals.get(savings.id))!
    expect(stored.targetAmount).toBe(1_234_567)
    expect(stored.months).toBeUndefined()
    expect(stored.targetDate).toBeUndefined()
    await deleteGoal(db, savings.id)
    expect(await db.goals.count()).toBe(1)
  })

  it('accepte les comptes venant d\'un formulaire réactif (Proxy Vue)', async () => {
    // Un Proxy (comme un tableau `reactive` de Vue) ne peut pas être cloné par IndexedDB.
    const accountIds = new Proxy(['livret', 'pea'], {})
    expect(() => structuredClone(accountIds)).toThrow()
    const goal = await saveGoal(db, { name: 'Voyage', targetAmount: 300_000, accountIds, icon: '', color: '' })
    expect((await db.goals.get(goal.id))?.accountIds).toEqual(['livret', 'pea'])
  })
})

describe('plafonds de dépenses', () => {
  const accounts = [account('cc'), account('livret', { includeInBudget: false })]
  const categories = [
    category('alim', { monthlyLimit: 30_000 }),
    category('courses', { parentId: 'alim' }),
    category('resto', { parentId: 'alim', monthlyLimit: 10_000 }),
    category('loisirs', { monthlyLimit: 20_000 }),
    category('transport')
  ]
  const transactions = [
    tx('cc', '2026-11-02', -20_000, 'courses'),
    tx('cc', '2026-11-05', -12_000, 'resto'),
    tx('cc', '2026-11-08', 2_000, 'resto'), // remboursement
    tx('cc', '2026-11-09', -15_000, 'loisirs'),
    tx('cc', '2026-10-09', -15_000, 'loisirs'),
    tx('livret', '2026-11-09', -50_000, 'loisirs'), // hors budget
    tx('cc', '2026-11-10', -9_000, 'transport') // sans plafond
  ]

  it('compare la dépense nette du mois au plafond, sous-catégories comprises', () => {
    const usage = computeLimits({ transactions, accounts, categories, start: '2026-11-01', end: '2026-11-30' })
    expect(usage.map(u => [u.category.id, u.spent, u.level])).toEqual([
      ['alim', 30_000, 'over'],
      ['resto', 10_000, 'over'], // 120 − 20 = 100 € pour 100 € de plafond
      ['loisirs', 15_000, 'ok']
    ])
  })

  it('ramène une période de plusieurs mois à une moyenne mensuelle', () => {
    const usage = computeLimits({ transactions, accounts, categories, start: '2026-10-01', end: '2026-11-30', months: 2 })
    expect(usage.find(u => u.category.id === 'loisirs')).toMatchObject({ spent: 15_000, ratio: 0.75, level: 'ok' })
    expect(usage.find(u => u.category.id === 'alim')?.spent).toBe(15_000)
  })

  it('classe les niveaux vert, orange, rouge', () => {
    expect([0.79, 0.8, 0.99, 1, 1.5].map(limitLevel)).toEqual(['ok', 'warning', 'warning', 'over', 'over'])
  })
})

describe('cas limites (relecture phase 4)', () => {
  it('ne déclare pas « atteint » un matelas sans mois complet', () => {
    expect(goalProgress({ current: 50_000, target: 0, pace: null, today: '2026-11-24', noData: true }))
      .toMatchObject({ ratio: 0, projectedMonth: null, requiredMonthly: null, status: 'no_data' })
  })
})

describe('durée en années', () => {
  it('calcule l\'échéance depuis le début, sinon garde l\'ancienne date cible', () => {
    expect(goalDeadline({ years: 30, startDate: '2026-11-24' })).toBe('2056-11-24')
    expect(goalDeadline({ years: 1, startDate: '2028-02-29' })).toBe('2029-02-28') // pas d'année bissextile
    expect(goalDeadline({ targetDate: '2040-01-01' })).toBe('2040-01-01')
    expect(goalDeadline({ years: 10, startDate: '2026-01-01', targetDate: '2040-01-01' })).toBe('2036-01-01')
    expect(goalDeadline({})).toBeUndefined()
  })

  it('affiche les délais en années et mois', () => {
    expect([0, 1, 8, 12, 26, 528, 601].map(formatMonths)).toEqual(['moins d\'un mois', '1 mois', '8 mois', '1 an', '2 ans et 2 mois', '44 ans', 'plus de 50 ans'])
  })

  it('donne le nombre de mois avant d\'atteindre l\'objectif', () => {
    expect(goalProgress({ current: 100_000, target: 400_000, pace: 20_000, today: '2026-11-24' }).monthsToReach).toBe(15)
    expect(goalProgress({ current: 500_000, target: 400_000, pace: null, today: '2026-11-24' }).monthsToReach).toBe(0)
    expect(goalProgress({ current: 0, target: 400_000, pace: 0, today: '2026-11-24' }).monthsToReach).toBeNull()
  })

  it('enregistre durée et début ensemble, ou ni l\'un ni l\'autre', async () => {
    const db = createTestDb()
    const both = await saveGoal(db, { name: 'Retraite', targetAmount: 10_000_000, years: 30, startDate: '2026-11-24', accountIds: ['pea'], icon: '', color: '' })
    expect(await db.goals.get(both.id)).toMatchObject({ years: 30, startDate: '2026-11-24' })
    const partial = await saveGoal(db, { name: 'Voyage', targetAmount: 300_000, years: 2, accountIds: ['livret'], icon: '', color: '' })
    const stored = (await db.goals.get(partial.id))!
    expect(stored.years).toBeUndefined()
    expect(stored.startDate).toBeUndefined()
  })
})
