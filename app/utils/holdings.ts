import type { AssetType, Holding, IsoDate, Operation } from '~/types/finance'
import type { FinemixDB } from './db'
import type { TradeEvent } from './portfolio'
import type { ManualPrices } from './quotes'

/**
 * Placements saisis à la main (cf. docs/plan.md §4.3) : un titre (`Holding`)
 * et ses opérations datées (`Operation`), convertis en événements de
 * portefeuille comme les opérations importées de Trade Republic.
 *
 * Conventions de saisie : `amount` est toujours positif (total payé ou reçu,
 * frais inclus) ; une valorisation (`valuation`) donne la valeur totale de la
 * ligne à sa date (immobilier, fonds non coté…).
 */

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/

/** Clé de portefeuille d'un placement manuel : son ISIN, sinon un identifiant propre. */
export function holdingKey(holding: Pick<Holding, 'id' | 'isin'>): string {
  return holding.isin && ISIN.test(holding.isin) ? holding.isin : `manual:${holding.id}`
}

/** Les cours de marché ne se cherchent que pour un ISIN. */
export function isQuotable(key: string): boolean {
  return ISIN.test(key)
}

export function eventsFromOperations(holdings: Holding[], operations: Operation[]): TradeEvent[] {
  const byId = new Map(holdings.map(h => [h.id, h]))
  const events: TradeEvent[] = []
  for (const op of operations) {
    const holding = byId.get(op.holdingId)
    if (!holding || op.type === 'valuation') continue
    const base = { accountId: holding.accountId, key: holdingKey(holding), name: holding.name, assetClass: ASSET_CLASS[holding.assetType], date: op.date, manual: true }
    const amount = Math.abs(op.amount)
    if (op.type === 'buy') events.push({ ...base, type: 'buy', quantity: Math.abs(op.quantity ?? 1), amount: -amount })
    else if (op.type === 'sell') events.push({ ...base, type: 'sell', quantity: Math.abs(op.quantity ?? 1), amount })
    else if (op.type === 'dividend' || op.type === 'interest') events.push({ ...base, type: 'dividend', quantity: 0, amount })
    else if (op.type === 'fee') events.push({ ...base, type: 'dividend', quantity: 0, amount: -amount })
  }
  return events
}

/** Classe d'actif au sens de l'export TR, pour la répartition. */
const ASSET_CLASS: Record<AssetType, string> = { stock: 'STOCK', etf: 'FUND', crypto: 'CRYPTO', real_estate: 'REAL_ESTATE', other: 'OTHER' }

/**
 * Dernière valorisation de chaque placement, en prix par part (valeur totale
 * divisée par le nombre de parts détenues), au format des cours manuels.
 */
export function valuationPrices(holdings: Holding[], operations: Operation[], quantities: ReadonlyMap<string, number>): ManualPrices {
  const byId = new Map(holdings.map(h => [h.id, h]))
  const prices: ManualPrices = {}
  for (const op of operations) {
    const holding = byId.get(op.holdingId)
    if (!holding || op.type !== 'valuation') continue
    const key = holdingKey(holding)
    const quantity = quantities.get(key) ?? 0
    if (quantity <= 0) continue
    const current = prices[key]
    if (!current || op.date >= current.date) prices[key] = { price: Math.abs(op.amount) / quantity, date: op.date }
  }
  return prices
}

export interface NewHolding {
  accountId: string
  name: string
  assetType: AssetType
  isin?: string
}

export async function createHolding(db: FinemixDB, input: NewHolding): Promise<Holding> {
  const isin = input.isin?.trim().toUpperCase()
  const holding: Holding = {
    id: crypto.randomUUID(),
    accountId: input.accountId,
    assetType: input.assetType,
    name: input.name.trim(),
    quantity: 0,
    ...(isin ? { isin } : {})
  }
  await db.holdings.add(holding)
  return holding
}

export async function addOperation(db: FinemixDB, input: { holdingId: string, date: IsoDate, type: Operation['type'], quantity?: number, amount: number }): Promise<Operation> {
  const operation: Operation = {
    id: crypto.randomUUID(),
    holdingId: input.holdingId,
    date: input.date,
    type: input.type,
    amount: Math.round(Math.abs(input.amount)),
    source: 'manual',
    ...(input.quantity !== undefined ? { quantity: Math.abs(input.quantity) } : {}),
    ...(input.quantity ? { unitPrice: Math.abs(input.amount) / Math.abs(input.quantity) } : {})
  }
  await db.operations.add(operation)
  return operation
}

/** Supprime une opération, et le placement s'il n'en a plus aucune (il ne serait plus visible). */
export async function deleteOperation(db: FinemixDB, id: string): Promise<void> {
  await db.transaction('rw', db.holdings, db.operations, async () => {
    const operation = await db.operations.get(id)
    if (!operation) return
    await db.operations.delete(id)
    if (await db.operations.where('holdingId').equals(operation.holdingId).count() === 0) await db.holdings.delete(operation.holdingId)
  })
}

/** Supprime un placement et ses opérations. */
export async function deleteHolding(db: FinemixDB, id: string): Promise<void> {
  await db.transaction('rw', db.holdings, db.operations, async () => {
    await db.operations.where('holdingId').equals(id).delete()
    await db.holdings.delete(id)
  })
}
