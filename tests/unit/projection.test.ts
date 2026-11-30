import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Transaction } from '~/types/finance'
import { parseTradeRepublic } from '~/utils/importers'
import { detectSavingsPlan, normalizeScenario, projectCompound, scenarioFromQuery, scenarioQuery } from '~/utils/projection'

const TR = readFileSync(new URL('../fixtures/trade-republic.sample.csv', import.meta.url), 'utf8')
const transactions: Transaction[] = parseTradeRepublic(TR).transactions.map(({ accountRef, ...t }, i) => ({
  ...t, id: `t${i}`, accountId: accountRef ?? 'DEFAULT', categoryId: '', categorySource: 'default'
}))

describe('projectCompound (convention Finary)', () => {
  it('cas de référence : 10 000 € + 100 €/mois, 20 ans à 5 % → 67 113 €', () => {
    const p = projectCompound({ initial: 10_000, monthly: 100, years: 20, rate: 5 })
    expect(Math.round(p.final)).toBe(67_113)
    expect(p.contributions).toBe(34_000)
    expect(Math.round(p.interest)).toBe(33_113)
    expect(p.points).toHaveLength(21)
    expect(p.points[0]).toEqual({ year: 0, contributions: 10_000, interest: 0, total: 10_000 })
    expect(p.points.at(-1)!.total).toBe(p.final)
  })

  it('le capital initial seul croît au taux annuel effectif', () => {
    const p = projectCompound({ initial: 10_000, monthly: 0, years: 1, rate: 5 })
    expect(p.final).toBeCloseTo(10_500, 6)
    expect(p.points).toHaveLength(2)
  })

  it('taux nul : le capital final égale les versements', () => {
    const p = projectCompound({ initial: 1_000, monthly: 50, years: 10, rate: 0 })
    expect(p.final).toBe(7_000)
    expect(p.interest).toBe(0)
  })

  it('sans capital initial : versements placés en fin de mois', () => {
    const p = projectCompound({ initial: 0, monthly: 100, years: 1, rate: 5 })
    const r = Math.pow(1.05, 1 / 12) - 1
    expect(p.final).toBeCloseTo(100 * (Math.pow(1 + r, 12) - 1) / r, 6)
    expect(p.contributions).toBe(1_200)
  })
})

describe('normalizeScenario', () => {
  it('ramène les saisies dans les bornes', () => {
    expect(normalizeScenario({ initial: -5, monthly: 12.345, years: 55, rate: Number.NaN }))
      .toEqual({ initial: 0, monthly: 12.35, years: 40, rate: 5 })
    expect(normalizeScenario({ initial: 1, monthly: 1, years: 0.2, rate: 99 })).toMatchObject({ years: 1, rate: 30 })
    // Pas de taux négatif (comme Finary) : les intérêts restent au-dessus des versements dans le graphe.
    expect(normalizeScenario({ initial: 1, monthly: 1, years: 5, rate: -3 })).toMatchObject({ rate: 0 })
  })
})

describe('lien partagé', () => {
  it('aller-retour des paramètres', () => {
    const s = { initial: 2_500.5, monthly: 177.7, years: 25, rate: 6.5 }
    expect(scenarioFromQuery(scenarioQuery(s))).toEqual(s)
  })

  it('ignore un lien incomplet ou invalide', () => {
    expect(scenarioFromQuery({ c: '1000', m: '100', y: '20' })).toBeNull()
    expect(scenarioFromQuery({ c: 'abc', m: '100', y: '20', t: '5' })).toBeNull()
    expect(scenarioFromQuery({})).toBeNull()
  })
})

describe('detectSavingsPlan', () => {
  it('reprend le dernier mois du plan d\'investissement TR (177,70 €)', () => {
    expect(detectSavingsPlan(transactions)).toEqual({ monthly: 17770, month: '2026-11' })
  })

  it('renvoie null sans plan d\'investissement', () => {
    expect(detectSavingsPlan(transactions.filter(t => !t.raw?.description?.startsWith('Savings plan')))).toBeNull()
  })
})
