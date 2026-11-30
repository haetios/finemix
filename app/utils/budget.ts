import type { Account, Category, Cents, IsoDate, Transaction } from '~/types/finance'
import { accountBalanceAt, operationsBalanceAt } from './balances'
import { systemCategoryIds } from './categories'
import { addDays, lastDayOfMonth } from './dates'

/**
 * Calcul du budget et du diagramme de flux (Sankey), cf. docs/plan.md §4.1.
 *
 * Colonnes : sources d'entrées → « Revenus » → catégories → sous-catégories.
 * Seuls les comptes inclus au budget comptent ; virements internes et
 * opérations de bourse sont exclus. Chaque catégorie est nettée sur la
 * période (un remboursement réduit la dépense) : un solde positif part à
 * gauche, un solde négatif à droite. Le reste (entrées − sorties) devient
 * « Épargne / Non dépensé », ou un « Déficit » à gauche.
 */

export type BudgetMode = 'average' | 'total'

export interface BudgetNode {
  /** Identifiant unique (sert de nom technique dans le graphique). */
  id: string
  label: string
  color: string
  /** Colonne : 0 = entrées, 1 = revenus, 2 = catégories, 3 = sous-catégories. */
  depth: 0 | 1 | 2 | 3
  /** Catégorie à ouvrir au clic (absent pour les nœuds calculés). */
  categoryId?: string
  value: number
}

export interface BudgetLink {
  source: string
  target: string
  /** En centimes (fractionnaire en mode moyenne). */
  value: number
}

export interface BudgetSummary {
  /** Total des entrées (hors déficit). */
  income: number
  /** Dépenses (hors épargne). */
  expenses: number
  /** Virements vers l'épargne. */
  savingsTransfers: number
  /** Reste non dépensé de la période (entrées − sorties, ≥ 0) : sert au taux d'épargne. */
  unspent: number
  /** Sorties au-delà des ressources, report compris (= `deficit` sans report). */
  shortfall: number
  /** Report du solde du début de période (`carryOver`, 0 sans report). */
  carryOver: number
  /** Reste sur le compte en fin de période : report + entrées − sorties (≥ 0). Égal à `unspent` sans report. */
  remaining: number
  /** Dépassement des sorties sur les entrées (≥ 0). */
  deficit: number
  /** (virements d'épargne + non dépensé − déficit) / entrées, ou `null` sans entrée. */
  savingsRate: number | null
  nodes: BudgetNode[]
  links: BudgetLink[]
  /** Nombre d'opérations prises en compte. */
  transactionCount: number
}

export interface BudgetInput {
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  start: IsoDate
  end: IsoDate
  /** Diviseur appliqué à tous les montants (nombre de mois en mode moyenne). */
  divisor?: number
  /**
   * Solde des comptes du budget au début de la période : « Report du mois
   * précédent » à gauche du flux, et « Reste sur le compte » à droite (au lieu
   * du seul non dépensé). Négatif : découvert reporté, compté comme une sortie.
   * Sans effet sur les entrées, le non dépensé du mois et le taux d'épargne.
   */
  carryOver?: Cents
}

const NEUTRAL = '#64748b'
const UNSPENT_COLOR = '#34d399'
const CARRY_COLOR = '#a8a29e'
const DEFICIT_COLOR = '#ef4444'

export function computeBudget(input: BudgetInput): BudgetSummary {
  const divisor = input.divisor && input.divisor > 0 ? input.divisor : 1
  const budgetAccounts = new Set(input.accounts.filter(a => a.includeInBudget).map(a => a.id))
  const byId = new Map(input.categories.map(c => [c.id, c]))
  const system = systemCategoryIds(input.categories)
  const excluded = new Set([system.internal_transfer, system.investment].filter(Boolean))

  // 1. Solde net par catégorie (feuille).
  const net = new Map<string, Cents>()
  let transactionCount = 0
  for (const tx of input.transactions) {
    if (!budgetAccounts.has(tx.accountId) || tx.date < input.start || tx.date > input.end) continue
    if (excluded.has(tx.categoryId)) continue
    net.set(tx.categoryId, (net.get(tx.categoryId) ?? 0) + tx.amount)
    transactionCount++
  }

  // 1 bis. Épargne et retrait d'un même compte se compensent sur la période :
  // sortir 300 € du Livret A puis les y remettre ne fait ni épargne ni retrait.
  const twins = new Map<string, string>() // retrait → épargne
  if (system.savings && system.savings_withdrawal) twins.set(system.savings_withdrawal, system.savings)
  for (const c of input.categories) {
    if (c.parentId !== system.savings_withdrawal || !c.accountId) continue
    const savings = input.categories.find(s => s.parentId === system.savings && s.accountId === c.accountId)
    if (savings) twins.set(c.id, savings.id)
  }
  for (const [withdrawalId, savingsId] of twins) {
    const total = (net.get(withdrawalId) ?? 0) + (net.get(savingsId) ?? 0)
    net.delete(withdrawalId)
    net.delete(savingsId)
    if (total > 0) net.set(withdrawalId, total) // plus retiré que versé → Retrait d'épargne (à gauche)
    else if (total < 0) net.set(savingsId, total) // plus versé que retiré → Épargne (à droite)
  }

  // 2. Répartition entrées (gauche) / sorties (droite, regroupées par catégorie racine).
  const incoming = new Map<string, Cents>() // racine → montant
  const outgoing = new Map<string, { total: Cents, children: Map<string, Cents> }>()
  const rootOf = (category: Category | undefined) =>
    category?.parentId ? byId.get(category.parentId) ?? category : category

  for (const [categoryId, amount] of net) {
    if (amount === 0) continue
    const category = byId.get(categoryId)
    const root = rootOf(category)
    const rootId = root?.id ?? categoryId
    if (amount > 0) {
      incoming.set(rootId, (incoming.get(rootId) ?? 0) + amount)
    } else {
      const bucket = outgoing.get(rootId) ?? { total: 0, children: new Map<string, Cents>() }
      bucket.total += -amount
      if (category?.parentId) bucket.children.set(categoryId, (bucket.children.get(categoryId) ?? 0) - amount)
      outgoing.set(rootId, bucket)
    }
  }

  const income = sum(incoming.values())
  const totalOut = sum([...outgoing.values()].map(b => b.total))
  const savingsTransfers = system.savings ? outgoing.get(system.savings)?.total ?? 0 : 0
  const unspent = Math.max(0, income - totalOut)
  const monthlyDeficit = Math.max(0, totalOut - income)
  // Report : un solde positif s'ajoute aux ressources, un découvert aux sorties.
  const hasCarry = input.carryOver !== undefined
  const carryIn = Math.max(0, input.carryOver ?? 0)
  const carryOut = Math.max(0, -(input.carryOver ?? 0))
  const remaining = Math.max(0, income + carryIn - totalOut - carryOut)
  const deficit = Math.max(0, totalOut + carryOut - income - carryIn)

  // 3. « Non dépensé » (ou « Reste sur le compte » avec report) rejoint Épargne ;
  //    un découvert reporté est une sortie ; « Déficit » alimente les revenus.
  const savingsRootId = system.savings ?? 'savings'
  if (remaining > 0) {
    const bucket = outgoing.get(savingsRootId) ?? { total: 0, children: new Map<string, Cents>() }
    bucket.total += remaining
    bucket.children.set('unspent', remaining)
    outgoing.set(savingsRootId, bucket)
  }
  if (carryOut > 0) outgoing.set('carry-debt', { total: carryOut, children: new Map() })

  // 4. Nœuds et liens.
  const scale = (value: number) => value / divisor
  const nodes: BudgetNode[] = []
  const links: BudgetLink[] = []
  const nodeFor = (category: Category | undefined, fallbackId: string) => ({
    label: category?.name ?? 'Sans catégorie',
    color: category?.color ?? NEUTRAL,
    categoryId: category?.id ?? fallbackId
  })

  for (const [rootId, amount] of sortByValue(incoming)) {
    const id = `in:${rootId}`
    nodes.push({ id, depth: 0, value: scale(amount), ...nodeFor(byId.get(rootId), rootId) })
    links.push({ source: id, target: 'budget', value: scale(amount) })
  }
  if (carryIn > 0) {
    nodes.push({ id: 'in:carry', label: 'Report du mois précédent', color: CARRY_COLOR, depth: 0, value: scale(carryIn) })
    links.push({ source: 'in:carry', target: 'budget', value: scale(carryIn) })
  }
  if (deficit > 0) {
    nodes.push({ id: 'deficit', label: 'Déficit', color: DEFICIT_COLOR, depth: 0, value: scale(deficit) })
    links.push({ source: 'deficit', target: 'budget', value: scale(deficit) })
  }

  if (income + carryIn + deficit > 0) {
    nodes.push({ id: 'budget', label: hasCarry ? 'Disponible' : 'Revenus', color: NEUTRAL, depth: 1, value: scale(income + carryIn + deficit) })
  }

  for (const [rootId, bucket] of sortByValue(new Map([...outgoing].map(([k, v]) => [k, v.total])))) {
    const id = `out:${rootId}`
    const root = byId.get(rootId)
    const { children } = outgoing.get(rootId)!
    nodes.push(rootId === 'carry-debt'
      ? { id, label: 'Découvert reporté', color: DEFICIT_COLOR, depth: 2, value: scale(bucket) }
      : { id, depth: 2, value: scale(bucket), ...nodeFor(root, rootId) })
    links.push({ source: 'budget', target: id, value: scale(bucket) })

    for (const [childId, amount] of sortByValue(children)) {
      const childNodeId = `out:${childId}`
      const child = byId.get(childId)
      nodes.push(childId === 'unspent'
        ? { id: childNodeId, label: hasCarry ? 'Reste sur le compte' : 'Non dépensé', color: UNSPENT_COLOR, depth: 3, value: scale(amount) }
        : { id: childNodeId, depth: 3, value: scale(amount), ...nodeFor(child, childId) })
      links.push({ source: id, target: childNodeId, value: scale(amount) })
    }
  }

  // Taux d'épargne : flux du mois seulement (le report n'est pas une épargne de la période).
  const saved = savingsTransfers + unspent - monthlyDeficit
  return {
    income: scale(income),
    expenses: scale(totalOut - savingsTransfers),
    savingsTransfers: scale(savingsTransfers),
    unspent: scale(unspent),
    carryOver: scale(input.carryOver ?? 0),
    remaining: scale(hasCarry ? remaining : unspent),
    deficit: scale(monthlyDeficit),
    shortfall: scale(hasCarry ? deficit : monthlyDeficit),
    savingsRate: income > 0 ? saved / income : null,
    nodes,
    links,
    transactionCount
  }
}

/**
 * Report : solde des comptes du budget la veille de `start`. D'après les opérations
 * si un solde de départ est saisi (et antérieur) ; sinon reconstitué à partir du
 * solde de la banque (comptes à relevé) ou calculé (autres comptes). `undefined`
 * sans compte du budget.
 */
export function budgetCarryOver(
  data: Pick<BudgetInput, 'transactions' | 'accounts' | 'categories'>,
  start: IsoDate
): Cents | undefined {
  const budgetAccounts = data.accounts.filter(a => a.includeInBudget)
  if (budgetAccounts.length === 0) return undefined
  const date = addDays(start, -1)
  let total = 0
  for (const account of budgetAccounts) {
    const fromOperations = account.initialBalanceDate && date < account.initialBalanceDate
      ? undefined
      : operationsBalanceAt(account, data.transactions, date)
    total += fromOperations ?? accountBalanceAt(account, data.transactions, data.categories, data.accounts, date)
  }
  return total
}

export interface PeriodBalance {
  label: 'Épargne' | 'Solde du mois' | 'Déficit'
  /** Épargne (≥ 0), ou sorties nettes (< 0). */
  value: number
  /** `covered` : sorties au-delà des entrées, mais couvertes par le report. */
  tone: 'saving' | 'covered' | 'deficit'
}

/**
 * Carte « Épargne / Déficit » : on n'est en déficit que si le report ne couvre
 * pas le dépassement des entrées ; sinon « Solde du mois », négatif.
 */
export function periodBalance(summary: BudgetSummary): PeriodBalance {
  if (summary.deficit === 0) return { label: 'Épargne', value: summary.savingsTransfers + summary.unspent, tone: 'saving' }
  if (summary.shortfall > 0) return { label: 'Déficit', value: -summary.shortfall, tone: 'deficit' }
  return { label: 'Solde du mois', value: -summary.deficit, tone: 'covered' }
}

export interface MonthlyFlow {
  month: string
  income: Cents
  expenses: Cents
  savings: Cents
}

/** Entrées, dépenses et épargne (virements + non dépensé) mois par mois. */
export function computeMonthlyFlows(
  months: string[],
  data: Pick<BudgetInput, 'transactions' | 'accounts' | 'categories'>
): MonthlyFlow[] {
  return months.map((month) => {
    const summary = computeBudget({ ...data, start: `${month}-01`, end: lastDayOfMonth(month) })
    return {
      month,
      income: summary.income,
      expenses: summary.expenses,
      savings: summary.savingsTransfers + summary.unspent
    }
  })
}

function sum(values: Iterable<number>): number {
  let total = 0
  for (const value of values) total += value
  return total
}

function sortByValue<K>(map: Map<K, number>): [K, number][] {
  return [...map].sort((a, b) => b[1] - a[1])
}
