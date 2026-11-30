/**
 * Règles du relais des cours de bourse (cf. docs/plan.md §4.3).
 *
 * Seules des données de marché publiques transitent : un ISIN ou un symbole
 * en entrée, des cours en sortie. Aucune donnée de l'utilisateur, rien n'est
 * stocké ni journalisé ; les entrées sont validées strictement avant d'être
 * placées dans l'URL de Yahoo Finance.
 */

export const YAHOO_SEARCH_URL = 'https://query1.finance.yahoo.com/v1/finance/search'
export const YAHOO_CHART_URL = 'https://query1.finance.yahoo.com/v8/finance/chart'

/** Plages d'historique autorisées (intervalle journalier). */
export const CHART_RANGES = ['5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'] as const
export type ChartRange = typeof CHART_RANGES[number]

/** Places cotant en EUR, par ordre de préférence (Paris, Xetra, Amsterdam…). */
const EURO_SUFFIXES = ['.PA', '.DE', '.AS', '.MI', '.BR', '.MC', '.LS', '.VI', '.IR', '.HE', '.F', '.SG', '.MU', '.BE', '.DU', '.HM']
const QUOTE_TYPES = new Set(['ETF', 'EQUITY', 'MUTUALFUND', 'CRYPTOCURRENCY', 'INDEX'])

export function isValidIsin(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value)
}

export function isValidSymbol(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z0-9][A-Z0-9.=-]{0,23}$/.test(value)
}

export function isValidRange(value: unknown): value is ChartRange {
  return typeof value === 'string' && (CHART_RANGES as readonly string[]).includes(value)
}

export interface Listing {
  symbol: string
  name: string
  exchange: string
  quoteType: string
}

interface YahooSearch {
  quotes?: { symbol?: unknown, shortname?: unknown, longname?: unknown, exchDisp?: unknown, exchange?: unknown, quoteType?: unknown }[]
}

/** Cotations trouvées pour un ISIN, celles en EUR d'abord (Paris, puis Xetra…). */
export function rankListings(json: YahooSearch): Listing[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '')
  const rank = (symbol: string) => {
    const index = EURO_SUFFIXES.findIndex(suffix => symbol.endsWith(suffix))
    return index === -1 ? EURO_SUFFIXES.length : index
  }
  return (json.quotes ?? [])
    .map(q => ({ symbol: text(q.symbol).toUpperCase(), name: text(q.longname) || text(q.shortname), exchange: text(q.exchDisp) || text(q.exchange), quoteType: text(q.quoteType) }))
    .filter(l => isValidSymbol(l.symbol) && QUOTE_TYPES.has(l.quoteType))
    .sort((a, b) => rank(a.symbol) - rank(b.symbol))
    .slice(0, 10)
}

export interface ChartPoint {
  date: string
  close: number
}

export interface Chart {
  symbol: string
  currency: string
  /** Dernier cours connu (unités, pas centimes). */
  price: number | null
  points: ChartPoint[]
}

interface YahooChart {
  chart?: {
    result?: {
      meta?: { symbol?: unknown, currency?: unknown, regularMarketPrice?: unknown, gmtoffset?: unknown }
      timestamp?: unknown[]
      indicators?: { quote?: { close?: unknown[] }[], adjclose?: unknown }
    }[] | null
  }
}

/**
 * Cours de clôture journaliers. La date est celle de la place de cotation
 * (horodatage décalé de `gmtoffset`), pas celle du serveur.
 */
export function parseChart(json: YahooChart): Chart | undefined {
  const result = json.chart?.result?.[0]
  const meta = result?.meta
  if (!meta || typeof meta.symbol !== 'string' || typeof meta.currency !== 'string') return undefined
  const offset = typeof meta.gmtoffset === 'number' ? meta.gmtoffset : 0
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : []
  const closes = result.indicators?.quote?.[0]?.close ?? []

  const byDate = new Map<string, number>()
  timestamps.forEach((ts, i) => {
    const close = closes[i]
    if (typeof ts !== 'number' || typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return
    byDate.set(new Date((ts + offset) * 1000).toISOString().slice(0, 10), close)
  })
  const points = [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))
  const price = typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : points.at(-1)?.close ?? null
  return { symbol: meta.symbol.slice(0, 24), currency: meta.currency.slice(0, 8), price, points }
}
