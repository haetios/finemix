import type { Account, Category, IsoDate, PriceQuote, Transaction } from '~/types/finance'
import { accountBalanceAt } from './balances'
import { addMonths, lastDayOfMonth, monthKey } from './dates'
import { computePositions, type TradeEvent } from './portfolio'
import type { ManualPrices, QuoteSources } from './quotes'

/**
 * Courbe du patrimoine (cf. docs/plan.md §4.3), reconstituée à partir des
 * opérations et des cours passés : un point par fin de mois, le dernier à la
 * date du jour. Un titre sans cours à une date est compté à son coût de revient.
 */

export interface WealthPoint {
  month: string
  date: IsoDate
  cash: number
  securities: number
  /** Coût de revient des titres détenus à la date (montant investi). */
  invested: number
  total: number
  /** Valeur de chaque compte (espèces + titres). */
  byAccount: Record<string, number>
}

export interface WealthHistoryInput {
  accounts: Account[]
  transactions: Transaction[]
  categories: Category[]
  events: TradeEvent[]
  quotes: PriceQuote[]
  sources: QuoteSources
  manual: ManualPrices
  today: IsoDate
}

export function computeWealthHistory(input: WealthHistoryInput): WealthPoint[] {
  const dates = [...input.transactions.map(t => t.date), ...input.events.map(e => e.date)].filter(d => d <= input.today)
  if (dates.length === 0) return []
  const first = monthKey(dates.reduce((min, d) => (d < min ? d : min)))
  const last = monthKey(input.today)

  const quotesBySymbol = new Map<string, PriceQuote[]>()
  for (const quote of input.quotes) quotesBySymbol.set(quote.symbol, [...(quotesBySymbol.get(quote.symbol) ?? []), quote])

  /**
   * Cours d'un titre à une date : la dernière clôture de marché ou le dernier
   * cours manuel connus à cette date, le plus récent des deux (le cours manuel
   * l'emporte à date égale, comme dans `latestPrices`).
   */
  const priceOn = (key: string, date: IsoDate): number | undefined => {
    const symbol = input.sources[key]?.symbol
    let market: PriceQuote | undefined
    for (const quote of symbol ? quotesBySymbol.get(symbol) ?? [] : []) {
      if (quote.date <= date && (!market || quote.date > market.date)) market = quote
    }
    const manual = input.manual[key]
    if (manual && manual.date <= date && (!market || manual.date >= market.date)) return manual.price
    return market?.close
  }

  const points: WealthPoint[] = []
  for (let month = first; month <= last; month = addMonths(month, 1)) {
    const date = month === last ? input.today : lastDayOfMonth(month)
    const byAccount: Record<string, number> = {}
    let cash = 0
    for (const account of input.accounts) {
      const balance = accountBalanceAt(account, input.transactions, input.categories, input.accounts, date)
      byAccount[account.id] = balance
      cash += balance
    }

    let securities = 0
    let invested = 0
    for (const position of computePositions(input.events.filter(e => e.date <= date))) {
      if (position.quantity <= 0) continue
      const price = priceOn(position.key, date)
      const value = price === undefined ? position.costBasis : position.quantity * price
      securities += value
      invested += position.costBasis
      byAccount[position.accountId] = (byAccount[position.accountId] ?? 0) + value
    }
    points.push({ month, date, cash, securities, invested, total: cash + securities, byAccount })
  }
  return points
}
