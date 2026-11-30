import type { Account, Category, Rule, RuleMatchType, Transaction } from '~/types/finance'
import { systemCategoryIds } from './categories'
import { foldText } from './labels'
import { findTransferPairs } from './pairing'

/**
 * Moteur de catégorisation (cf. docs/plan.md §4.2).
 *
 * Priorité, de la plus forte à la plus faible :
 * 1. choix manuel (« uniquement cette opération ») ;
 * 2. appariement d'un virement entre deux comptes de l'utilisateur ;
 * 3. intérêts saisis, puis opération de bourse (Trade Republic) ;
 * 4. règle (la plus spécifique, puis la plus récente) ;
 * 5. défaut : « Dépenses inconnues » ou « Entrées inconnues ».
 *
 * Le montant n'intervient jamais dans le choix d'une règle.
 */

export interface CategorizationContext {
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
}

/** Champs de catégorisation calculés pour une opération. */
type Categorization = Pick<Transaction, 'categoryId' | 'categorySource' | 'ruleId' | 'transferPairId'>

const MATCH_RANK: Record<RuleMatchType, number> = { regex: 3, merchantKey: 2, contains: 1 }

const regexCache = new Map<string, RegExp | null>()

function compileRegex(pattern: string): RegExp | null {
  if (!regexCache.has(pattern)) {
    try {
      regexCache.set(pattern, new RegExp(pattern, 'i'))
    } catch {
      regexCache.set(pattern, null)
    }
  }
  return regexCache.get(pattern)!
}

/** Une expression régulière est-elle valide ? */
export function isValidRegex(pattern: string): boolean {
  return compileRegex(pattern) !== null
}

/** La règle s'applique-t-elle à l'opération ? */
export function ruleMatches(rule: Rule, tx: Pick<Transaction, 'amount' | 'accountId' | 'merchantKey' | 'rawLabel'>): boolean {
  if (rule.accountId && rule.accountId !== tx.accountId) return false
  if (rule.direction === 'in' && tx.amount <= 0) return false
  if (rule.direction === 'out' && tx.amount >= 0) return false

  const value = rule.match.value
  switch (rule.match.type) {
    case 'merchantKey':
      return tx.merchantKey === foldText(value)
    case 'contains': {
      const needle = foldText(value)
      return needle !== '' && (foldText(tx.rawLabel).includes(needle) || tx.merchantKey.includes(needle))
    }
    case 'regex':
      return compileRegex(value)?.test(tx.rawLabel) ?? false
  }
}

/** Ordre d'application : compte précis, type de motif, priorité, puis règle la plus récente. */
export function compareRules(a: Rule, b: Rule): number {
  return Number(Boolean(b.accountId)) - Number(Boolean(a.accountId))
    || MATCH_RANK[b.match.type] - MATCH_RANK[a.match.type]
    || b.priority - a.priority
    || b.createdAt.localeCompare(a.createdAt)
}

/**
 * Calcule la catégorie de chaque opération.
 * @returns les opérations dont la catégorisation change (copies mises à jour)
 */
export function categorizeAll(transactions: Transaction[], ctx: CategorizationContext): Transaction[] {
  const accounts = new Map(ctx.accounts.map(a => [a.id, a]))
  const system = systemCategoryIds(ctx.categories)
  const rules = [...ctx.rules].sort(compareRules)

  // Sous-catégories d'Épargne / Retrait d'épargne liées à un compte.
  const savingsByAccount = new Map<string, string>()
  const withdrawalByAccount = new Map<string, string>()
  for (const c of ctx.categories) {
    if (!c.accountId) continue
    if (c.parentId === system.savings) savingsByAccount.set(c.accountId, c.id)
    if (c.parentId === system.savings_withdrawal) withdrawalByAccount.set(c.accountId, c.id)
  }

  // Catégories d'épargne (racines et sous-catégories liées à un compte) : elles
  // n'ont de sens que vues du budget. Une règle qui y mène ne s'applique donc
  // qu'aux comptes du budget — sinon une règle « Livret A » fondée sur le nom
  // du titulaire capterait aussi les virements Trade Republic non appariés.
  const savingsRoots = new Set([system.savings, system.savings_withdrawal].filter(Boolean))
  const budgetOnlyCategories = new Set(ctx.categories
    .filter(c => savingsRoots.has(c.id) || (c.parentId && savingsRoots.has(c.parentId)))
    .map(c => c.id))
  // Une sous-catégorie liée à un compte (ex. Épargne / Livret A) ne vaut en
  // outre que pour les comptes de la même banque : une règle « Livret A »
  // fondée sur le nom du titulaire ne doit pas capter un virement Trade Republic.
  const linkedInstitution = new Map(ctx.categories
    .filter(c => c.accountId && budgetOnlyCategories.has(c.id))
    .map(c => [c.id, accounts.get(c.accountId!)?.institutionId]))
  const ruleApplies = (rule: Rule, tx: Transaction) => {
    if (!ruleMatches(rule, tx)) return false
    if (!budgetOnlyCategories.has(rule.categoryId)) return true
    const own = accounts.get(tx.accountId)
    if (!own?.includeInBudget) return false
    const institution = linkedInstitution.get(rule.categoryId)
    return !institution || institution === own.institutionId
  }

  const byId = new Map(transactions.map(t => [t.id, t]))
  const pairs = findTransferPairs(transactions
    .filter(t => t.categorySource !== 'manual' && !t.pending)
    .map(t => ({ ...t, institutionId: accounts.get(t.accountId)?.institutionId })))
  const partner = new Map<string, string>()
  for (const { outId, inId } of pairs) {
    partner.set(outId, inId)
    partner.set(inId, outId)
  }

  function pairCategory(tx: Transaction, other: Transaction): string | undefined {
    const own = accounts.get(tx.accountId)
    const counterpart = accounts.get(other.accountId)
    if (own?.includeInBudget && counterpart && !counterpart.includeInBudget) {
      return tx.amount < 0
        ? savingsByAccount.get(counterpart.id) ?? system.savings
        : withdrawalByAccount.get(counterpart.id) ?? system.savings_withdrawal
    }
    return system.internal_transfer
  }

  function compute(tx: Transaction): Categorization {
    if (tx.categorySource === 'manual') {
      return { categoryId: tx.categoryId, categorySource: 'manual' }
    }

    // En attente : toujours à part (la règle s'appliquera à l'opération comptabilisée).
    if (tx.pending && system.pending) {
      return { categoryId: system.pending, categorySource: 'default' }
    }

    const partnerId = partner.get(tx.id)
    if (partnerId) {
      const categoryId = pairCategory(tx, byId.get(partnerId)!)
      if (categoryId) {
        const [outId, inId] = tx.amount < 0 ? [tx.id, partnerId] : [partnerId, tx.id]
        return { categoryId, categorySource: 'transfer', transferPairId: `${outId}:${inId}` }
      }
    }

    // Écart constaté sur un compte du budget (cf. `reconcileBalance`).
    if (tx.kind === 'adjustment' && accounts.get(tx.accountId)?.includeInBudget && system.reconciliation) {
      return { categoryId: system.reconciliation, categorySource: 'default' }
    }

    // Intérêts saisis (ou écart positif constaté en ajustant le solde).
    if (tx.kind === 'interest' && system.interest) {
      return { categoryId: system.interest, categorySource: 'default' }
    }

    if (tx.kind === 'trade' && system.investment) {
      return { categoryId: system.investment, categorySource: 'default' }
    }

    const rule = rules.find(r => ruleApplies(r, tx))
    if (rule) return { categoryId: rule.categoryId, categorySource: 'rule', ruleId: rule.id }

    const fallback = tx.amount > 0 ? system.unknown_income : system.unknown_expense
    return { categoryId: fallback ?? tx.categoryId, categorySource: 'default' }
  }

  const changed: Transaction[] = []
  for (const tx of transactions) {
    const next = compute(tx)
    if (next.categoryId !== tx.categoryId || next.categorySource !== tx.categorySource
      || next.ruleId !== tx.ruleId || next.transferPairId !== tx.transferPairId) {
      const updated: Transaction = { ...tx, ...next }
      if (next.ruleId === undefined) delete updated.ruleId
      if (next.transferPairId === undefined) delete updated.transferPairId
      changed.push(updated)
    }
  }
  return changed
}

/**
 * Aperçu d'une règle avant enregistrement : opérations qu'elle classera
 * effectivement, compte tenu des autres règles et des priorités.
 */
export function previewRule(rule: Rule, transactions: Transaction[], ctx: CategorizationContext) {
  const rules = [...ctx.rules.filter(r => r.id !== rule.id), rule]
  const changed = new Map(categorizeAll(transactions, { ...ctx, rules }).map(t => [t.id, t]))
  const matched: Transaction[] = []
  let changedCount = 0
  for (const tx of transactions) {
    const next = changed.get(tx.id) ?? tx
    if (next.ruleId !== rule.id) continue
    matched.push(next)
    if (tx.categoryId !== rule.categoryId) changedCount++
  }
  /** `matched` : opérations que la règle classe ; `changedCount` : celles qui changent de catégorie. */
  return { matched, changedCount }
}
