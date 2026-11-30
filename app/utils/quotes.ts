import type { IsoDate, IsoDateTime, PriceQuote } from '~/types/finance'
import type { FinemixDB } from './db'
import { daysBetween, toIsoDate } from './dates'
import { getSetting, SettingKey, setSetting } from './settings'

/**
 * Cours de bourse (cf. docs/plan.md §4.3) : ISIN → cotation Yahoo en EUR,
 * via le relais `/api/quotes`, puis cours de clôture journaliers mis en cache
 * dans la table `priceQuotes` (centimes, éventuellement fractionnaires).
 * Un cours saisi à la main prime sur le cours de marché.
 */

/** Cotation retenue pour un titre (`symbol: null` : aucune cotation en EUR trouvée). */
export interface QuoteSource {
  symbol: string | null
  exchange?: string
  /** Dernière recherche de cotation. */
  checkedAt: IsoDateTime
  /** Dernière mise à jour réussie des cours. */
  updatedAt?: IsoDateTime
}

export type QuoteSources = Record<string, QuoteSource>

export interface ManualPrice {
  /** Centimes par part. */
  price: number
  date: IsoDate
}

export type ManualPrices = Record<string, ManualPrice>

export interface LatestPrice {
  price: number
  date: IsoDate
  source: 'market' | 'manual'
}

/** Pas de nouvelle requête de cours avant ce délai. */
export const QUOTE_REFRESH_MINUTES = 60
/** Nouvelle recherche de cotation pour un titre introuvable après ce délai. */
export const SYMBOL_RETRY_DAYS = 7

/** Écart toléré entre le premier achat et la première clôture en cache (week-end, jours fériés). */
const HISTORY_GAP_DAYS = 5

export type FetchJson = (url: string) => Promise<unknown>

const defaultFetch: FetchJson = url => $fetch(url)

const RANGES: [days: number, range: string][] = [[5, '5d'], [31, '1mo'], [92, '3mo'], [183, '6mo'], [366, '1y'], [731, '2y'], [1827, '5y'], [3653, '10y']]

/** Plus petite plage d'historique couvrant `days` jours. */
export function rangeFor(days: number): string {
  return RANGES.find(([limit]) => days <= limit)?.[1] ?? 'max'
}

interface Listing { symbol: string, exchange: string }
interface Chart { symbol: string, currency: string, price: number | null, points: { date: string, close: number }[] }

/** Première cotation en EUR d'un ISIN (le relais les classe par préférence). */
async function resolveSymbol(fetchJson: FetchJson, isin: string): Promise<Listing | null> {
  const { listings } = await fetchJson(`/api/quotes/search?isin=${encodeURIComponent(isin)}`) as { listings: Listing[] }
  for (const listing of listings.slice(0, 3)) {
    try {
      const chart = await fetchJson(`/api/quotes/chart?symbol=${encodeURIComponent(listing.symbol)}&range=5d`) as Chart
      if (chart.currency === 'EUR') return listing
    } catch {
      // Cotation sans cours : on essaie la suivante.
    }
  }
  return null
}

export interface RefreshResult {
  updated: string[]
  /** Titres sans cotation en EUR ou dont les cours n'ont pas pu être lus. */
  failed: string[]
}

/**
 * Met à jour les cours des titres détenus.
 * Les appels réseau ont lieu **avant** l'écriture en base : une transaction
 * Dexie ne doit jamais attendre autre chose que Dexie.
 *
 * @param holdings ISIN et date du premier achat (historique à récupérer)
 */
export async function refreshQuotes(
  db: FinemixDB,
  holdings: { key: string, firstDate: IsoDate }[],
  options: { fetchJson?: FetchJson, now?: Date, force?: boolean } = {}
): Promise<RefreshResult> {
  const fetchJson = options.fetchJson ?? defaultFetch
  const now = options.now ?? new Date()
  const today = toIsoDate(now)
  const sources: QuoteSources = { ...(await getSetting<QuoteSources>(db, SettingKey.QuoteSources)) }
  const rows: PriceQuote[] = []
  const result: RefreshResult = { updated: [], failed: [] }

  for (const { key, firstDate } of holdings) {
    let source = sources[key]
    const minutesSince = (iso?: string) => (iso ? (now.getTime() - Date.parse(iso)) / 60_000 : Infinity)

    if (!source || (source.symbol === null && minutesSince(source.checkedAt) > SYMBOL_RETRY_DAYS * 1440)) {
      try {
        const listing = await resolveSymbol(fetchJson, key)
        source = { symbol: listing?.symbol ?? null, ...(listing ? { exchange: listing.exchange } : {}), checkedAt: now.toISOString() }
        sources[key] = source
      } catch {
        result.failed.push(key)
        continue
      }
    }
    if (!source.symbol) {
      result.failed.push(key)
      continue
    }
    if (!options.force && minutesSince(source.updatedAt) < QUOTE_REFRESH_MINUTES) continue

    const symbol = source.symbol
    const known = await db.priceQuotes.where('symbol').equals(symbol).sortBy('date')
    const earliest = known[0]?.date
    const latest = known.at(-1)?.date
    // Historique complet déjà en cache (à quelques jours fériés près) : on ne
    // demande que la suite. Sinon (achats plus anciens importés après coup),
    // on repart du premier achat.
    const covered = earliest !== undefined && (earliest <= firstDate || daysBetween(firstDate, earliest) <= HISTORY_GAP_DAYS)
    const from = covered && latest ? latest : firstDate
    try {
      const chart = await fetchJson(`/api/quotes/chart?symbol=${encodeURIComponent(symbol)}&range=${rangeFor(daysBetween(from, today) + 1)}`) as Chart
      if (chart.currency !== 'EUR') throw new Error('Devise inattendue')
      for (const point of chart.points) {
        if (point.date < firstDate) continue
        rows.push({ key: `${symbol}|${point.date}`, symbol, date: point.date, close: Math.round(point.close * 100 * 10_000) / 10_000 })
      }
      sources[key] = { ...source, updatedAt: now.toISOString() }
      result.updated.push(key)
    } catch {
      result.failed.push(key)
    }
  }

  await db.transaction('rw', db.priceQuotes, db.settings, async () => {
    if (rows.length > 0) await db.priceQuotes.bulkPut(rows)
    await setSetting(db, SettingKey.QuoteSources, sources)
  })
  return result
}

/**
 * Dernier cours de chaque titre : le cours saisi à la main s'il est plus
 * récent que le dernier cours de marché (ou s'il n'y en a pas).
 */
export function latestPrices(quotes: PriceQuote[], sources: QuoteSources, manual: ManualPrices = {}): Map<string, LatestPrice> {
  const lastBySymbol = new Map<string, PriceQuote>()
  for (const quote of quotes) {
    const current = lastBySymbol.get(quote.symbol)
    if (!current || quote.date > current.date) lastBySymbol.set(quote.symbol, quote)
  }

  const prices = new Map<string, LatestPrice>()
  for (const key of new Set([...Object.keys(sources), ...Object.keys(manual)])) {
    const symbol = sources[key]?.symbol
    const market = symbol ? lastBySymbol.get(symbol) : undefined
    const own = manual[key]
    if (own && (!market || own.date >= market.date)) prices.set(key, { price: own.price, date: own.date, source: 'manual' })
    else if (market) prices.set(key, { price: market.close, date: market.date, source: 'market' })
  }
  return prices
}

/** Cours d'un titre à une date (dernière clôture connue à cette date), pour l'historique. */
export function priceAt(quotes: PriceQuote[], date: IsoDate): number | undefined {
  let found: PriceQuote | undefined
  for (const quote of quotes) {
    if (quote.date <= date && (!found || quote.date > found.date)) found = quote
  }
  return found?.close
}

export async function setManualPrice(db: FinemixDB, key: string, price: ManualPrice | undefined): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const current = await getSetting<ManualPrices>(db, SettingKey.ManualPrices) ?? {}
    const manual: ManualPrices = Object.fromEntries(Object.entries(current).filter(([k]) => k !== key))
    if (price) manual[key] = price
    await setSetting(db, SettingKey.ManualPrices, manual)
  })
}
