import type { Account, Category, IsoDate, Transaction } from '~/types/finance'
import { accountBalance, initialBalanceDateOf } from './balances'
import { accountFlows, performanceOf, securitiesFlows, type AccountPerformance, type CashFlow, type Position, type TradeEvent } from './portfolio'

/**
 * Patrimoine net (cf. docs/plan.md §4.3) : espèces de chaque compte (solde
 * selon son mode) + valeur des titres détenus.
 */

export interface AccountWealth {
  account: Account
  cash: number
  /** Valeur des titres, ou `null` si un cours manque. */
  securities: number | null
  /** Coût de revient des titres détenus. */
  securitiesCost: number
  /** Espèces + titres, ou `null` si un cours manque. */
  total: number | null
  positions: Position[]
}

export interface AllocationSlice {
  id: string
  label: string
  color: string
  value: number
}

export interface Wealth {
  accounts: AccountWealth[]
  /** Somme des valeurs connues (titres sans cours valorisés à leur coût de revient). */
  total: number
  /** Au moins un titre détenu n'a pas de cours. */
  missingPrices: boolean
  allocation: AllocationSlice[]
}

const SLICES = {
  cash: { label: 'Liquidités', color: '#0ea5e9' },
  savings: { label: 'Livrets', color: '#14b8a6' },
  FUND: { label: 'ETF et fonds', color: '#6366f1' },
  STOCK: { label: 'Actions', color: '#8b5cf6' },
  BOND: { label: 'Obligations', color: '#a855f7' },
  CRYPTO: { label: 'Crypto', color: '#f59e0b' },
  REAL_ESTATE: { label: 'Immobilier', color: '#ec4899' },
  other: { label: 'Autres placements', color: '#64748b' }
} as const

function sliceOf(position: Position): keyof typeof SLICES {
  const assetClass = position.assetClass ?? ''
  return assetClass in SLICES ? assetClass as keyof typeof SLICES : 'other'
}

export function computeWealth(input: { accounts: Account[], transactions: Transaction[], categories: Category[], positions: Position[] }): Wealth {
  const byAccount = new Map<string, Position[]>()
  for (const position of input.positions) {
    if (position.quantity <= 0) continue
    byAccount.set(position.accountId, [...(byAccount.get(position.accountId) ?? []), position])
  }

  const slices = new Map<keyof typeof SLICES, number>()
  const add = (slice: keyof typeof SLICES, value: number) => slices.set(slice, (slices.get(slice) ?? 0) + value)
  let total = 0
  let missingPrices = false

  const accounts = input.accounts.map((account): AccountWealth => {
    const cash = accountBalance(account, input.transactions, input.categories, input.accounts).amount
    const positions = byAccount.get(account.id) ?? []
    const securitiesCost = positions.reduce((sum, p) => sum + p.costBasis, 0)
    const unpriced = positions.some(p => p.value === null)
    missingPrices ||= unpriced
    const securities = unpriced ? null : positions.reduce((sum, p) => sum + (p.value ?? 0), 0)

    add(account.type === 'savings' ? 'savings' : 'cash', cash)
    for (const position of positions) add(sliceOf(position), position.value ?? position.costBasis)
    total += cash + positions.reduce((sum, p) => sum + (p.value ?? p.costBasis), 0)

    return { account, cash, securities, securitiesCost, total: securities === null ? null : cash + securities, positions }
  })

  const allocation = [...slices]
    .filter(([, value]) => value > 0)
    .map(([id, value]) => ({ id, ...SLICES[id], value }))
    .sort((a, b) => b.value - a.value)

  return { accounts, total, missingPrices, allocation }
}

export interface AccountPerformanceRow extends AccountWealth {
  performance: AccountPerformance
  /** Toutes les positions du compte, y compris soldées. */
  allPositions: Position[]
}

/**
 * Performance de chaque compte qui détient ou a détenu des titres, et du
 * portefeuille global (union des flux, somme des valeurs).
 *
 * - Compte en mode `transactions` (ex. PEA) : ses espèces sont tenues par ses
 *   propres opérations ; apports = virements + solde initial + achats manuels,
 *   valeur = espèces + titres (cf. `accountFlows`).
 * - Autre compte (Livret A, compte courant…) : ses espèces viennent d'ailleurs ;
 *   seuls les titres sont mesurés (achats = apports, valeur = titres).
 */
export function computePerformances(wealth: Wealth, transactions: Transaction[], events: TradeEvent[], positions: Position[], today: IsoDate): { accounts: AccountPerformanceRow[], global: AccountPerformance | null } {
  const rows: AccountPerformanceRow[] = []
  const allFlows: CashFlow[] = []
  let total: number | null = 0

  for (const w of wealth.accounts) {
    const allPositions = positions.filter(p => p.accountId === w.account.id)
    if (allPositions.length === 0) continue
    const accountEvents = events.filter(e => e.accountId === w.account.id)
    let flows: CashFlow[]
    let value: number | null
    if (w.account.balanceMode === 'transactions') {
      const own = transactions.filter(t => t.accountId === w.account.id)
      const firstOf = (dates: IsoDate[]) => dates.reduce<IsoDate | undefined>((min, d) => (!min || d < min ? d : min), undefined)
      // Sans date : à la première opération du compte, à défaut au premier événement de titre.
      const initialDate = initialBalanceDateOf(w.account) ?? firstOf(own.map(t => t.date)) ?? firstOf(accountEvents.map(e => e.date)) ?? today
      // Solde initial saisi (même à 0) : les virements antérieurs y sont déjà inclus.
      const initial = w.account.initialBalance !== undefined ? { date: initialDate, amount: -w.account.initialBalance } : undefined
      flows = accountFlows(own, accountEvents, initial, initialBalanceDateOf(w.account))
      value = w.total
    } else {
      flows = securitiesFlows(accountEvents)
      value = w.securities
    }
    allFlows.push(...flows)
    total = total === null || value === null ? null : total + value
    rows.push({ ...w, allPositions, performance: performanceOf(flows, value, today) })
  }

  return { accounts: rows, global: rows.length > 0 ? performanceOf(allFlows, total, today) : null }
}
