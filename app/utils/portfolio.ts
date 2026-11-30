import type { Cents, IsoDate, Transaction } from '~/types/finance'
import { daysBetween } from './dates'

/**
 * Calculs de portefeuille (cf. docs/plan.md §4.3 et §4.5).
 *
 * - Positions par titre, méthode du **prix de revient moyen pondéré** (PRU,
 *   frais inclus) : une vente sort du coût au PRU, sans le modifier.
 * - Montants en centimes, éventuellement fractionnaires (PRU, coût après vente
 *   partielle) : l'arrondi se fait à l'affichage.
 * - Rendement annualisé : **XIRR** sur les flux datés.
 */

export type TradeEventType = 'buy' | 'sell' | 'dividend'

/** Événement sur un titre, quelle que soit sa source (export TR, saisie manuelle). */
export interface TradeEvent {
  accountId: string
  /** Identifiant du titre : ISIN de préférence. */
  key: string
  name: string
  /** Classe d'actif (`asset_class` de l'export TR : FUND, STOCK, CRYPTO, BOND…). */
  assetClass?: string
  date: IsoDate
  type: TradeEventType
  /** Nombre de parts (toujours positif). */
  quantity: number
  /** Impact sur les espèces, frais et impôts inclus (achat < 0, vente et dividende > 0). */
  amount: Cents
  /**
   * Saisi à la main : l'argent ne passe pas par les espèces enregistrées du
   * compte, l'événement est donc un apport (ou un retrait) en soi.
   */
  manual?: boolean
}

export interface Position {
  accountId: string
  key: string
  name: string
  assetClass?: string
  quantity: number
  /** Coût de revient des parts détenues (frais inclus). */
  costBasis: number
  /** Prix de revient unitaire, ou `null` sans part détenue. */
  averagePrice: number | null
  /** Total des achats (frais inclus) depuis l'origine. */
  totalBought: number
  realizedGain: number
  dividends: number
  firstDate: IsoDate
  /** Valeur au cours fourni, ou `null` sans cours. */
  value: number | null
  unrealizedGain: number | null
  /** Plus-value latente + réalisée + dividendes, ou `null` sans cours. */
  totalGain: number | null
  /**
   * Gain total / total des achats, ou `null`. Le dénominateur est le total des
   * achats (et non le coût des parts encore détenues) pour rester défini sur
   * une position soldée.
   */
  totalReturn: number | null
  /** Rendement annualisé (XIRR) des flux de la position, ou `null`. */
  annualizedReturn: number | null
}

/** Quantités négligeables (arrondis des parts fractionnaires). */
const QUANTITY_EPSILON = 1e-9

function parseNumber(text: string | undefined): number | undefined {
  if (!text) return undefined
  const value = Number(text.trim())
  return Number.isFinite(value) ? value : undefined
}

/**
 * Événements de bourse tirés des opérations importées de Trade Republic
 * (colonnes `type`, `symbol`, `shares`, `name` conservées dans `raw`).
 */
export function tradeEventsFromTransactions(transactions: Transaction[]): TradeEvent[] {
  const events: TradeEvent[] = []
  for (const tx of transactions) {
    const raw = tx.raw
    const key = raw?.symbol?.trim()
    if (!raw || !key) continue
    const type = raw.type?.trim().toUpperCase() ?? ''
    const name = raw.name?.trim() || key
    const assetClass = raw.asset_class?.trim().toUpperCase() || undefined

    if (type === 'BUY' || type === 'SELL') {
      const quantity = Math.abs(parseNumber(raw.shares) ?? 0)
      if (quantity <= 0) continue
      events.push({ accountId: tx.accountId, key, name, ...(assetClass ? { assetClass } : {}), date: tx.date, type: type === 'BUY' ? 'buy' : 'sell', quantity, amount: tx.amount })
    } else if (type.includes('DIVIDEND') || type.includes('DISTRIBUTION')) {
      events.push({ accountId: tx.accountId, key, name, ...(assetClass ? { assetClass } : {}), date: tx.date, type: 'dividend', quantity: 0, amount: tx.amount })
    }
  }
  return events
}

/**
 * Positions par compte et par titre.
 * @param prices dernier cours connu par titre (centimes par part)
 * @param valuationDate date de la valorisation, pour le rendement annualisé
 */
export function computePositions(events: TradeEvent[], prices: ReadonlyMap<string, number> = new Map(), valuationDate?: IsoDate): Position[] {
  const sorted = [...events].sort((a, b) => a.date.localeCompare(b.date) || order(a.type) - order(b.type))
  const positions = new Map<string, Position>()
  const flows = new Map<string, CashFlow[]>()

  for (const event of sorted) {
    const id = `${event.accountId}|${event.key}`
    let position = positions.get(id)
    if (!position) {
      position = {
        accountId: event.accountId, key: event.key, name: event.name, ...(event.assetClass ? { assetClass: event.assetClass } : {}), quantity: 0, costBasis: 0, averagePrice: null,
        totalBought: 0, realizedGain: 0, dividends: 0, firstDate: event.date, value: null, unrealizedGain: null, totalGain: null, totalReturn: null, annualizedReturn: null
      }
      positions.set(id, position)
      flows.set(id, [])
    }
    // Du point de vue de l'investisseur : achat < 0, vente et dividende > 0.
    if (event.amount !== 0) flows.get(id)!.push({ date: event.date, amount: event.amount })

    if (event.type === 'buy') {
      const cost = -event.amount
      position.quantity += event.quantity
      position.costBasis += cost
      position.totalBought += cost
    } else if (event.type === 'sell') {
      const sold = Math.min(event.quantity, position.quantity)
      const costSold = position.quantity > 0 ? position.costBasis * (sold / position.quantity) : 0
      position.realizedGain += event.amount - costSold
      position.costBasis -= costSold
      position.quantity -= sold
      if (position.quantity < QUANTITY_EPSILON) {
        position.quantity = 0
        position.costBasis = 0
      }
    } else {
      position.dividends += event.amount
    }
  }

  for (const [id, position] of positions) {
    position.averagePrice = position.quantity > 0 ? position.costBasis / position.quantity : null
    const price = prices.get(position.key)
    if (price !== undefined) {
      position.value = position.quantity * price
      position.unrealizedGain = position.value - position.costBasis
    } else if (position.quantity === 0) {
      position.value = 0
      position.unrealizedGain = 0
    }
    if (position.unrealizedGain !== null) {
      position.totalGain = position.unrealizedGain + position.realizedGain + position.dividends
      position.totalReturn = position.totalBought > 0 ? position.totalGain / position.totalBought : null
      if (valuationDate && position.value !== null) {
        position.annualizedReturn = xirr([...flows.get(id)!, { date: valuationDate, amount: position.value }])
      }
    }
  }

  return [...positions.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}

/** Le même jour, les achats précèdent les ventes. */
function order(type: TradeEventType): number {
  return type === 'buy' ? 0 : type === 'sell' ? 1 : 2
}

// --- Rendement d'un compte -------------------------------------------------------

export interface CashFlow {
  date: IsoDate
  /** Du point de vue de l'investisseur : versement < 0, retrait ou valeur finale > 0. */
  amount: number
}

export interface AccountPerformance {
  /** Apports nets (versements − retraits). */
  netContributions: number
  /** Valeur actuelle (espèces + titres), ou `null` si un cours manque. */
  value: number | null
  gain: number | null
  /** Gain / apports nets, ou `null`. */
  totalReturn: number | null
  /** Rendement annualisé (XIRR), ou `null` (pas de valeur, historique trop court, pas de solution). */
  annualizedReturn: number | null
}

/**
 * Apports et retraits d'un compte-titres dont les espèces sont tenues par ses
 * propres opérations (ex. PEA) : ses virements entrants et sortants
 * (`kind === 'transfer'`, ex. « Versement PEA »), son solde initial éventuel,
 * et les placements saisis à la main (sans espèces enregistrées : l'achat est
 * un apport, la vente ou le revenu un retrait). Tout le reste (achats, ventes,
 * dividendes, bonus) est interne au compte et se retrouve dans sa valeur.
 */
export function accountFlows(transactions: Transaction[], manualEvents: TradeEvent[] = [], initial?: CashFlow, initialBalanceDate?: IsoDate): CashFlow[] {
  // Solde initial daté : les virements jusqu'à cette date y sont déjà inclus
  // (comme dans `accountBalance`). Sans date, tous les virements comptent.
  const after = (date: IsoDate) => !initialBalanceDate || date > initialBalanceDate
  return [
    ...(initial && initial.amount !== 0 ? [initial] : []),
    ...transactions.filter(t => t.kind === 'transfer' && t.amount !== 0 && after(t.date)).map(t => ({ date: t.date, amount: -t.amount })),
    ...manualEvents.filter(e => e.manual && e.amount !== 0).map(e => ({ date: e.date, amount: e.amount }))
  ]
}

/** Flux d'un ensemble de titres seuls (sans les espèces du compte). */
export function securitiesFlows(events: TradeEvent[]): CashFlow[] {
  return events.filter(e => e.amount !== 0).map(e => ({ date: e.date, amount: e.amount }))
}

/** Performance de flux (versements < 0, retraits > 0) et de leur valeur actuelle. */
export function performanceOf(flows: CashFlow[], value: number | null, valuationDate: IsoDate): AccountPerformance {
  const netContributions = -flows.reduce((sum, f) => sum + f.amount, 0)

  if (value === null) return { netContributions, value, gain: null, totalReturn: null, annualizedReturn: null }
  const gain = value - netContributions
  return {
    netContributions,
    value,
    gain,
    totalReturn: netContributions > 0 ? gain / netContributions : null,
    annualizedReturn: flows.length > 0 ? xirr([...flows, { date: valuationDate, amount: value }]) : null
  }
}

/** Performance d'un compte-titres (cf. `accountFlows`). */
export function accountPerformance(transactions: Transaction[], value: number | null, valuationDate: IsoDate, manualEvents: TradeEvent[] = []): AccountPerformance {
  return performanceOf(accountFlows(transactions, manualEvents), value, valuationDate)
}

/**
 * En dessous d'un an, annualiser un rendement l'exagère (−5 % sur 5 semaines
 * deviendrait −70 %/an) : le rendement annualisé n'est pas affiché.
 */
export const MIN_XIRR_DAYS = 365

/**
 * Taux de rendement interne annualisé de flux datés (convention Exact/365).
 * @returns le taux (0,07 = 7 %/an), ou `null` si les flux sont tous du même
 *          signe, couvrent moins de `MIN_XIRR_DAYS` jours, ou sans solution.
 */
export function xirr(flows: CashFlow[]): number | null {
  const items = flows.filter(f => f.amount !== 0).sort((a, b) => a.date.localeCompare(b.date))
  if (items.length < 2) return null
  if (!items.some(f => f.amount > 0) || !items.some(f => f.amount < 0)) return null
  const start = items[0]!.date
  if (daysBetween(start, items.at(-1)!.date) < MIN_XIRR_DAYS) return null

  const years = items.map(f => daysBetween(start, f.date) / 365)
  const npv = (rate: number) => items.reduce((sum, f, i) => sum + f.amount / (1 + rate) ** years[i]!, 0)

  // Bissection sur ]-99,99 % ; +1 000 000 %[ : la VAN décroît avec le taux
  // quand les versements précèdent les retraits, ce qui est le cas ici.
  let low = -0.9999
  let high = 10_000
  let fLow = npv(low)
  const fHigh = npv(high)
  if (!Number.isFinite(fLow) || !Number.isFinite(fHigh) || Math.sign(fLow) === Math.sign(fHigh)) return null
  for (let i = 0; i < 200; i++) {
    const mid = (low + high) / 2
    const fMid = npv(mid)
    if (Math.abs(fMid) < 1e-7 || high - low < 1e-10) return mid
    if (Math.sign(fMid) === Math.sign(fLow)) {
      low = mid
      fLow = fMid
    } else {
      high = mid
    }
  }
  return (low + high) / 2
}
