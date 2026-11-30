import type { Cents, IsoDate, TransactionKind } from '~/types/finance'
import { daysBetween } from './dates'

export interface PairableTransaction {
  id: string
  accountId: string
  date: IsoDate
  amount: Cents
  kind: TransactionKind
  /** Établissement du compte : départage les paires à écart égal. */
  institutionId?: string
}

export interface TransferPair {
  /** Jambe débitrice (montant négatif). */
  outId: string
  /** Jambe créditrice (montant positif). */
  inId: string
}

/** Écart maximal (en jours) entre les deux jambes d'un virement. */
export const MAX_TRANSFER_GAP_DAYS = 3

/**
 * Apparie les virements entre deux comptes de l'utilisateur
 * (cf. docs/plan.md §4.2) : sortie et entrée de même montant, sur deux
 * comptes différents, à ±3 jours.
 *
 * L'appariement est **global, par écart de dates croissant** : chaque
 * opération sert au plus une fois, et les paires les plus proches sont
 * retenues en premier. Exemple : le −200 € LCL du 05/11 s'apparie au
 * +200 € TR du 06/11 (1 jour), pas à celui du 02/11 (3 jours), déjà pris par
 * le −200 € LCL du 02/11 (0 jour).
 */
export function findTransferPairs(transactions: PairableTransaction[], maxGapDays = MAX_TRANSFER_GAP_DAYS): TransferPair[] {
  const transfers = transactions.filter(t => t.kind === 'transfer' && t.amount !== 0)
  const incomingByAmount = new Map<Cents, PairableTransaction[]>()
  for (const t of transfers) {
    if (t.amount > 0) {
      const list = incomingByAmount.get(t.amount) ?? []
      list.push(t)
      incomingByAmount.set(t.amount, list)
    }
  }

  const candidates: { out: PairableTransaction, in: PairableTransaction, gap: number }[] = []
  for (const out of transfers) {
    if (out.amount >= 0) continue
    for (const incoming of incomingByAmount.get(-out.amount) ?? []) {
      if (incoming.accountId === out.accountId) continue
      const gap = daysBetween(out.date, incoming.date)
      if (gap <= maxGapDays) candidates.push({ out, in: incoming, gap })
    }
  }

  // Ordre déterministe : écart, puis paires au sein d'un même établissement
  // (ex. « Versement PEA » Trade Republic espèces → PEA, plutôt que LCL → PEA
  // quand les montants coïncident le même jour), puis date, puis identifiants.
  const sameInstitution = (c: typeof candidates[number]) =>
    Number(Boolean(c.out.institutionId) && c.out.institutionId === c.in.institutionId)
  candidates.sort((a, b) =>
    a.gap - b.gap
    || sameInstitution(b) - sameInstitution(a)
    || a.out.date.localeCompare(b.out.date)
    || a.out.id.localeCompare(b.out.id)
    || a.in.id.localeCompare(b.in.id)
  )

  const used = new Set<string>()
  const pairs: TransferPair[] = []
  for (const candidate of candidates) {
    if (used.has(candidate.out.id) || used.has(candidate.in.id)) continue
    used.add(candidate.out.id)
    used.add(candidate.in.id)
    pairs.push({ outId: candidate.out.id, inId: candidate.in.id })
  }
  return pairs
}
