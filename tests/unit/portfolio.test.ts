import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Transaction } from '~/types/finance'
import { parseTradeRepublic } from '~/utils/importers'
import { accountPerformance, computePositions, tradeEventsFromTransactions, xirr, type TradeEvent } from '~/utils/portfolio'

const TR = readFileSync(new URL('../fixtures/trade-republic.sample.csv', import.meta.url), 'utf8')
const ISIN = 'IE0002XZSHO1'

/** Opérations de l'exemple TR, rangées par sous-compte (`DEFAULT`, `PEA`). */
const transactions: Transaction[] = parseTradeRepublic(TR).transactions.map(({ accountRef, ...t }, i) => ({
  ...t, id: `t${i}`, accountId: accountRef ?? 'DEFAULT', categoryId: '', categorySource: 'default'
}))
const pea = transactions.filter(t => t.accountId === 'PEA')

const event = (type: TradeEvent['type'], date: string, quantity: number, amount: number): TradeEvent =>
  ({ accountId: 'A', key: 'X', name: 'Titre', date, type, quantity, amount })

describe('positions', () => {
  it('reconstitue la position MSCI World de l\'exemple : 37 parts pour 265,28 €', () => {
    const [position, ...others] = computePositions(tradeEventsFromTransactions(transactions))
    expect(others).toEqual([])
    expect(position).toMatchObject({ accountId: 'PEA', key: ISIN, name: 'MSCI World Swap PEA EUR (Acc)', quantity: 37, costBasis: 26528, totalBought: 26528, firstDate: '2026-10-16' })
    expect(position!.averagePrice).toBeCloseTo(716.97, 2) // PRU 7,170 € frais inclus
    expect(position!.value).toBeNull() // sans cours
  })

  it('valorise au cours fourni', () => {
    const [position] = computePositions(tradeEventsFromTransactions(transactions), new Map([[ISIN, 750]]))
    expect(position!.value).toBe(27750)
    expect(position!.unrealizedGain).toBe(27750 - 26528)
    expect(position!.totalReturn).toBeCloseTo(1222 / 26528, 10)
  })

  it('sort les ventes au PRU et cumule plus-values réalisées et dividendes', () => {
    const [position] = computePositions([
      event('buy', '2026-01-10', 10, -10_000),
      event('buy', '2026-02-10', 10, -20_000),
      event('sell', '2026-03-10', 5, 9_000), // PRU 1 500 → coût sorti 7 500
      event('dividend', '2026-04-10', 0, 300)
    ], new Map([['X', 2_000]]))
    expect(position).toMatchObject({ quantity: 15, costBasis: 22_500, averagePrice: 1_500, realizedGain: 1_500, dividends: 300, value: 30_000, unrealizedGain: 7_500 })
    expect(position!.totalReturn).toBeCloseTo((7_500 + 1_500 + 300) / 30_000, 10)
  })

  it('solde une position entièrement vendue, sans cours nécessaire', () => {
    const [position] = computePositions([event('buy', '2026-01-10', 3, -3_000), event('sell', '2026-02-10', 3, 3_600)])
    expect(position).toMatchObject({ quantity: 0, costBasis: 0, averagePrice: null, realizedGain: 600, value: 0, unrealizedGain: 0 })
    expect(position!.totalReturn).toBeCloseTo(0.2, 10)
  })

  it('traite l\'achat avant la vente le même jour', () => {
    const [position] = computePositions([event('sell', '2026-01-10', 2, 2_400), event('buy', '2026-01-10', 2, -2_000)])
    expect(position).toMatchObject({ quantity: 0, realizedGain: 400 })
  })
})

describe('xirr', () => {
  it('retrouve un taux simple sur un an', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }])).toBeCloseTo(0.1, 6)
  })

  it('tient compte des dates des versements (valeur de référence Excel XIRR)', () => {
    // Exemple de la documentation Microsoft : XIRR = 37,34 %.
    const rate = xirr([
      { date: '2008-01-01', amount: -10_000 },
      { date: '2008-03-01', amount: 2_750 },
      { date: '2008-10-30', amount: 4_250 },
      { date: '2009-02-15', amount: 3_250 },
      { date: '2009-04-01', amount: 2_750 }
    ])
    expect(rate).toBeCloseTo(0.373362535, 6)
  })

  it('gère une perte', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 800 }])).toBeCloseTo(-0.2, 6)
  })

  it('renvoie null sans solution ou sur une période trop courte', () => {
    expect(xirr([{ date: '2025-01-01', amount: -1000 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: -5 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2025-01-20', amount: 1100 }])).toBeNull()
  })
})

describe('performance du PEA', () => {
  it('compte les versements comme apports, et le bonus comme un gain', () => {
    // Apports : 86,58 € + 177,70 € ; espèces : 1 € (bonus) ; titres : 37 × 7,50 €.
    const value = 100 + 37 * 750
    const perf = accountPerformance(pea, value, '2026-12-31')
    expect(perf.netContributions).toBe(8658 + 17770)
    expect(perf.gain).toBe(value - 26428)
    expect(perf.totalReturn).toBeCloseTo((value - 26428) / 26428, 10)
    expect(perf.annualizedReturn).toBeNull() // moins d'un an d'historique
    expect(accountPerformance(pea, value, '2027-11-01').annualizedReturn).toBeGreaterThan(0)
  })

  it('ne calcule rien sans valeur', () => {
    expect(accountPerformance(pea, null, '2026-12-31')).toMatchObject({ netContributions: 26428, gain: null, annualizedReturn: null })
  })
})

describe('relais des cours (validation et lecture des réponses Yahoo)', async () => {
  const { isValidIsin, isValidRange, isValidSymbol, parseChart, rankListings } = await import('../../server/utils/quotes')

  it('valide strictement les entrées placées dans l\'URL', () => {
    expect(isValidIsin(ISIN)).toBe(true)
    for (const bad of ['ie0002xzsho1', 'IE0002XZSHO', 'IE0002XZSHO1&x=1', '../IE0002XZSH', 42]) expect(isValidIsin(bad)).toBe(false)
    expect(isValidSymbol('WPEA.PA')).toBe(true)
    expect(isValidSymbol('BTC-EUR')).toBe(true)
    for (const bad of ['../etc', 'WPEA.PA?x=1', 'a b', '', 'WPEA/PA', 'wpea.pa']) expect(isValidSymbol(bad)).toBe(false)
    expect(isValidRange('1y')).toBe(true)
    expect(isValidRange('1d')).toBe(false)
  })

  it('classe les cotations en EUR d\'abord et écarte les entrées invalides', () => {
    const listings = rankListings({ quotes: [
      { symbol: 'IE0002XZSHO1.SG', quoteType: 'MUTUALFUND', exchDisp: 'Stuttgart', shortname: 'iShares' },
      { symbol: 'WPEA.L', quoteType: 'ETF', exchDisp: 'London' },
      { symbol: 'WPEA.PA', quoteType: 'ETF', exchDisp: 'Paris', longname: 'iShares MSCI World Swap PEA UCITS ETF' },
      { symbol: 'BAD SYMBOL', quoteType: 'ETF' },
      { symbol: 'NEWS', quoteType: 'NEWS' }
    ] })
    expect(listings.map(l => l.symbol)).toEqual(['WPEA.PA', 'IE0002XZSHO1.SG', 'WPEA.L'])
    expect(listings[0]).toEqual({ symbol: 'WPEA.PA', name: 'iShares MSCI World Swap PEA UCITS ETF', exchange: 'Paris', quoteType: 'ETF' })
  })

  it('lit les cours journaliers à la date de la place de cotation', () => {
    const chart = parseChart({ chart: { result: [{
      meta: { symbol: 'WPEA.PA', currency: 'EUR', regularMarketPrice: 6.949, gmtoffset: 3600 },
      // 23/11/2026 à 23 h 30 UTC = 24/11 à 0 h 30 à Paris ; une clôture nulle est ignorée.
      timestamp: [1795390200, 1795476600, 1795477000],
      indicators: { quote: [{ close: [6.9, 6.95, null] }] }
    }] } })
    expect(chart).toEqual({ symbol: 'WPEA.PA', currency: 'EUR', price: 6.949, points: [{ date: '2026-11-23', close: 6.9 }, { date: '2026-11-24', close: 6.95 }] })
    expect(parseChart({ chart: { result: null } })).toBeUndefined()
  })
})
