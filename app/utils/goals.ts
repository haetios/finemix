import type { Account, Category, Goal, IsoDate, Transaction } from '~/types/finance'
import { computeBudget } from './budget'
import { addMonths, lastDayOfMonth, monthKey } from './dates'
import type { WealthPoint } from './wealthHistory'

/**
 * Objectifs d'épargne et matelas de sécurité (cf. docs/plan.md §4.4).
 *
 * - Progression = valeur actuelle des comptes associés (espèces + titres).
 * - Rythme = hausse moyenne mensuelle de cette valeur sur les 6 derniers mois
 *   (courbe reconstituée du patrimoine).
 * - Matelas de sécurité : cible = dépenses mensuelles moyennes des 3 derniers
 *   mois complets × nombre de mois à couvrir.
 */

export const PACE_MONTHS = 6
export const EXPENSE_MONTHS = 3
export const DEFAULT_EMERGENCY_MONTHS = 3

export interface MonthlyExpenses {
  /** Dépenses moyennes par mois (hors épargne), en centimes. */
  average: number
  /** Mois complets pris en compte (ceux qui ont des opérations). */
  months: string[]
}

/**
 * Dépenses mensuelles moyennes (comptes du budget, hors épargne et virements
 * internes) sur les `count` derniers mois **complets** ayant des opérations.
 */
export function averageMonthlyExpenses(
  data: { transactions: Transaction[], accounts: Account[], categories: Category[] },
  today: IsoDate,
  count = EXPENSE_MONTHS
): MonthlyExpenses {
  const budgetAccounts = new Set(data.accounts.filter(a => a.includeInBudget).map(a => a.id))
  const active = new Set(data.transactions.filter(t => budgetAccounts.has(t.accountId)).map(t => monthKey(t.date)))
  const current = monthKey(today)
  const months: string[] = []
  for (let month = addMonths(current, -1), guard = 0; months.length < count && guard < 24; month = addMonths(month, -1), guard++) {
    if (active.has(month)) months.push(month)
  }
  if (months.length === 0) return { average: 0, months }
  const total = months.reduce((sum, month) => sum + computeBudget({ ...data, start: `${month}-01`, end: lastDayOfMonth(month) }).expenses, 0)
  return { average: total / months.length, months: months.reverse() }
}

/** Valeur actuelle des comptes d'un objectif (un compte inconnu compte pour 0). */
export function goalValue(goal: Pick<Goal, 'accountIds'>, accountValues: ReadonlyMap<string, number>): number {
  return goal.accountIds.reduce((sum, id) => sum + (accountValues.get(id) ?? 0), 0)
}

/**
 * Hausse moyenne mensuelle de la valeur des comptes, sur au plus `PACE_MONTHS`
 * mois (moins si l'historique est plus court), ou `null` sans historique.
 */
export function monthlyPace(accountIds: string[], history: WealthPoint[]): number | null {
  if (history.length < 2) return null
  const last = history.at(-1)!
  const first = history[Math.max(0, history.length - 1 - PACE_MONTHS)]!
  const span = history.length - 1 - Math.max(0, history.length - 1 - PACE_MONTHS)
  const value = (point: WealthPoint) => accountIds.reduce((sum, id) => sum + (point.byAccount[id] ?? 0), 0)
  return span > 0 ? (value(last) - value(first)) / span : null
}

export type GoalStatus = 'reached' | 'on_track' | 'behind' | 'no_target_date' | 'no_progress' | 'no_data'

/** Échéance d'un objectif : début + durée en années, à défaut sa date cible. */
export function goalDeadline(goal: Pick<Goal, 'years' | 'startDate' | 'targetDate'>): IsoDate | undefined {
  if (goal.years && goal.startDate) {
    const [y, m, d] = goal.startDate.split('-').map(Number) as [number, number, number]
    const year = y + goal.years
    // 29 février → 28 février les années non bissextiles.
    const day = Math.min(d, new Date(Date.UTC(year, m, 0)).getUTCDate())
    return `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return goal.targetDate
}

/** Mois entiers restants avant une échéance (au moins 1). */
export function monthsUntil(today: IsoDate, target: IsoDate): number {
  const [y1, m1] = monthKey(today).split('-').map(Number) as [number, number]
  const [y2, m2] = monthKey(target).split('-').map(Number) as [number, number]
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1))
}

/** `26` → `2 ans et 2 mois` ; au-delà de 50 ans : `plus de 50 ans`. */
export function formatMonths(months: number): string {
  if (months > 600) return 'plus de 50 ans'
  const years = Math.floor(months / 12)
  const rest = months % 12
  const y = years > 0 ? `${years} an${years > 1 ? 's' : ''}` : ''
  const m = rest > 0 ? `${rest} mois` : ''
  return [y, m].filter(Boolean).join(' et ') || 'moins d\'un mois'
}

export interface GoalProgress {
  current: number
  target: number
  /** Part atteinte, entre 0 et 1. */
  ratio: number
  remaining: number
  pace: number | null
  /** Mois d'atteinte au rythme actuel (`YYYY-MM`), ou `null`. */
  projectedMonth: string | null
  /** Nombre de mois avant d'atteindre l'objectif au rythme actuel (0 si atteint), ou `null`. */
  monthsToReach: number | null
  /** Effort mensuel nécessaire pour tenir la date cible, ou `null` sans date. */
  requiredMonthly: number | null
  status: GoalStatus
}

/**
 * @param noData cible pas encore calculable (matelas sans aucun mois complet) :
 *   ni « atteint » ni projection.
 */
export function goalProgress(input: { current: number, target: number, pace: number | null, targetDate?: IsoDate, today: IsoDate, noData?: boolean }): GoalProgress {
  const { current, target, pace, targetDate, today } = input
  if (input.noData) {
    return { current, target, ratio: 0, remaining: 0, pace, projectedMonth: null, monthsToReach: null, requiredMonthly: null, status: 'no_data' }
  }
  const remaining = Math.max(0, target - current)
  const ratio = target > 0 ? Math.min(1, Math.max(0, current / target)) : 1
  const monthsToReach = remaining === 0 ? 0 : pace !== null && pace > 0 ? Math.ceil(remaining / pace) : null
  const projectedMonth = monthsToReach === null ? null : addMonths(monthKey(today), monthsToReach)
  const requiredMonthly = targetDate && remaining > 0 ? remaining / monthsUntil(today, targetDate) : targetDate ? 0 : null

  let status: GoalStatus
  if (remaining === 0) status = 'reached'
  else if (!targetDate) status = projectedMonth ? 'no_target_date' : 'no_progress'
  else status = (pace ?? 0) >= (requiredMonthly ?? 0) ? 'on_track' : 'behind'

  return { current, target, ratio, remaining, pace, projectedMonth, monthsToReach, requiredMonthly, status }
}

/** Compte proposé par défaut pour le matelas de sécurité : le Livret A, à défaut un livret. */
export function defaultEmergencyAccount(accounts: Account[]): Account | undefined {
  return accounts.find(a => /livret\s*a\b/i.test(a.name)) ?? accounts.find(a => a.type === 'savings')
}

/** Comptes associés à plusieurs objectifs (leur solde compte en entier dans chacun). */
export function sharedAccounts(goals: Goal[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const goal of goals) {
    for (const id of new Set(goal.accountIds)) {
      if (seen.has(id)) shared.add(id)
      seen.add(id)
    }
  }
  return shared
}

// --- Écritures ------------------------------------------------------------------

export type GoalInput = Omit<Goal, 'id'>

export async function saveGoal(db: import('./db').FinemixDB, input: GoalInput, id?: string): Promise<Goal> {
  // Copie simple : un tableau réactif (Proxy Vue) ne peut pas être enregistré dans IndexedDB.
  const goal: Goal = { ...input, accountIds: [...input.accountIds], id: id ?? crypto.randomUUID(), targetAmount: Math.round(input.targetAmount) }
  if (goal.kind !== 'emergency') delete goal.months
  if (!goal.targetDate) delete goal.targetDate
  if (!goal.years || !goal.startDate) {
    delete goal.years
    delete goal.startDate
  }
  await db.goals.put(goal)
  return goal
}

export async function deleteGoal(db: import('./db').FinemixDB, id: string): Promise<void> {
  await db.goals.delete(id)
}
