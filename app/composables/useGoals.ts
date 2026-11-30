import type { Goal } from '~/types/finance'
import { averageMonthlyExpenses, DEFAULT_EMERGENCY_MONTHS, defaultEmergencyAccount, goalDeadline, goalProgress, goalValue, monthlyPace, sharedAccounts, type GoalProgress } from '~/utils/goals'
import { computeLimits } from '~/utils/limits'

export interface GoalView {
  goal: Goal
  /** Objectif pas encore enregistré (matelas de sécurité proposé par défaut). */
  virtual: boolean
  progress: GoalProgress
}

export const EMERGENCY_DEFAULTS = { name: 'Matelas de sécurité', icon: 'i-lucide-shield-check', color: '#14b8a6' } as const

/**
 * Objectifs réactifs : matelas de sécurité (toujours présent, proposé sur le
 * Livret A tant qu'il n'est pas réglé), objectifs d'épargne, plafonds du mois.
 */
export function useGoals() {
  const portfolio = usePortfolio()
  const { db, accounts, transactions, categories, wealth, history, today } = portfolio

  const { data: goalsData, pending: goalsPending } = useLiveQuery(() => db.goals.toArray())
  const goals = computed<Goal[]>(() => goalsData.value ?? [])

  /** Valeur actuelle de chaque compte (espèces + titres ; un titre sans cours à son coût). */
  const accountValues = computed(() => new Map(wealth.value.accounts.map(w => [w.account.id, w.total ?? w.cash + w.securitiesCost])))

  const expenses = computed(() => averageMonthlyExpenses({ transactions: transactions.value, accounts: accounts.value, categories: categories.value }, today.value))

  /** Matelas de sécurité enregistré, ou proposé par défaut sur le Livret A. */
  const emergencyGoal = computed<{ goal: Goal, virtual: boolean } | undefined>(() => {
    const stored = goals.value.find(g => g.kind === 'emergency')
    if (stored) return { goal: stored, virtual: false }
    const account = defaultEmergencyAccount(accounts.value)
    if (!account) return undefined
    return {
      goal: { id: 'emergency-default', kind: 'emergency', ...EMERGENCY_DEFAULTS, targetAmount: 0, months: DEFAULT_EMERGENCY_MONTHS, accountIds: [account.id] },
      virtual: true
    }
  })

  function view(goal: Goal, virtual = false): GoalView {
    const target = goal.kind === 'emergency' ? expenses.value.average * (goal.months ?? DEFAULT_EMERGENCY_MONTHS) : goal.targetAmount
    const progress = goalProgress({
      current: goalValue(goal, accountValues.value),
      target,
      noData: goal.kind === 'emergency' && expenses.value.months.length === 0,
      pace: monthlyPace(goal.accountIds, history.value),
      ...(goalDeadline(goal) ? { targetDate: goalDeadline(goal) } : {}),
      today: today.value
    })
    return { goal, virtual, progress }
  }

  const emergency = computed(() => (emergencyGoal.value ? view(emergencyGoal.value.goal, emergencyGoal.value.virtual) : undefined))
  const savingsGoals = computed(() => goals.value
    .filter(g => g.kind !== 'emergency')
    .map(g => view(g))
    .sort((a, b) => (goalDeadline(a.goal) ?? '9999').localeCompare(goalDeadline(b.goal) ?? '9999') || a.goal.name.localeCompare(b.goal.name, 'fr')))

  const shared = computed(() => sharedAccounts([...(emergencyGoal.value ? [emergencyGoal.value.goal] : []), ...goals.value.filter(g => g.kind !== 'emergency')]))

  /** Plafonds du mois en cours. */
  const monthLimits = computed(() => {
    const month = today.value.slice(0, 7)
    return computeLimits({ transactions: transactions.value, accounts: accounts.value, categories: categories.value, start: `${month}-01`, end: lastDayOfMonth(month) })
  })

  const ready = computed(() => portfolio.ready.value && !goalsPending.value)

  return { ...portfolio, ready, goals, expenses, emergency, savingsGoals, shared, monthLimits, accountValues }
}
