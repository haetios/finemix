import type { Account, Category, IsoDate, Transaction } from '~/types/finance'

/**
 * Plafonds de dépenses (cf. docs/plan.md §4.4) : dépense nette d'une catégorie
 * (sous-catégories comprises, remboursements déduits, comptes du budget
 * uniquement) comparée à son plafond mensuel.
 */

export type LimitLevel = 'ok' | 'warning' | 'over'

/** Vert < 80 % ≤ orange < 100 % ≤ rouge. */
export const WARNING_RATIO = 0.8

export interface LimitUsage {
  category: Category
  /** Plafond mensuel (centimes). */
  limit: number
  /** Dépense nette par mois sur la période (moyenne si plusieurs mois). */
  spent: number
  ratio: number
  level: LimitLevel
}

export function limitLevel(ratio: number): LimitLevel {
  return ratio >= 1 ? 'over' : ratio >= WARNING_RATIO ? 'warning' : 'ok'
}

/**
 * Consommation des plafonds sur une période.
 * @param months nombre de mois de la période (la dépense est ramenée à un mois)
 */
export function computeLimits(input: {
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  start: IsoDate
  end: IsoDate
  months?: number
}): LimitUsage[] {
  const capped = input.categories.filter(c => c.monthlyLimit !== undefined && c.monthlyLimit > 0)
  if (capped.length === 0) return []
  const budgetAccounts = new Set(input.accounts.filter(a => a.includeInBudget).map(a => a.id))
  const parentOf = new Map(input.categories.map(c => [c.id, c.parentId]))

  const net = new Map<string, number>()
  for (const tx of input.transactions) {
    if (!budgetAccounts.has(tx.accountId) || tx.date < input.start || tx.date > input.end) continue
    net.set(tx.categoryId, (net.get(tx.categoryId) ?? 0) + tx.amount)
    const parent = parentOf.get(tx.categoryId)
    if (parent) net.set(parent, (net.get(parent) ?? 0) + tx.amount)
  }

  const months = input.months && input.months > 0 ? input.months : 1
  return capped
    .map((category) => {
      const spent = Math.max(0, -(net.get(category.id) ?? 0)) / months
      const ratio = spent / category.monthlyLimit!
      return { category, limit: category.monthlyLimit!, spent, ratio, level: limitLevel(ratio) }
    })
    .sort((a, b) => b.ratio - a.ratio || a.category.name.localeCompare(b.category.name, 'fr'))
}
