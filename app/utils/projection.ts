import type { Cents, Transaction } from '~/types/finance'

/**
 * Calculateur de patrimoine (cf. docs/plan.md, phase 6), même convention que
 * le calculateur d'intérêts composés de Finary :
 * - le taux saisi est un taux annuel effectif ;
 * - les versements mensuels sont investis en fin de mois au taux mensuel
 *   équivalent `(1 + T)^(1/12) − 1` ;
 * - le capital initial est placé dès le départ.
 */

export interface Scenario {
  /** Capital initial, en euros. */
  initial: number
  /** Épargne mensuelle, en euros. */
  monthly: number
  /** Horizon de placement, en années (1 à 40). */
  years: number
  /** Taux annuel, en % (5 = 5 %). */
  rate: number
}

export interface ProjectionPoint {
  /** Années écoulées (0 = aujourd'hui). */
  year: number
  /** Capital initial + versements mensuels cumulés, en euros. */
  contributions: number
  /** Intérêts composés cumulés, en euros. */
  interest: number
  total: number
}

export interface Projection {
  points: ProjectionPoint[]
  final: number
  contributions: number
  interest: number
}

export const SCENARIO_LIMITS = {
  initial: { min: 0, max: 100_000_000 },
  monthly: { min: 0, max: 1_000_000 },
  years: { min: 1, max: 40 },
  rate: { min: 0, max: 30 }
} as const

export const DEFAULT_SCENARIO: Scenario = { initial: 10_000, monthly: 100, years: 20, rate: 5 }

const clamp = (value: number, { min, max }: { min: number, max: number }) => Math.min(max, Math.max(min, value))

/** Ramène un scénario dans les bornes (années entières, montants au centime). */
export function normalizeScenario(s: Scenario): Scenario {
  const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback)
  return {
    initial: Math.round(clamp(finite(s.initial, 0), SCENARIO_LIMITS.initial) * 100) / 100,
    monthly: Math.round(clamp(finite(s.monthly, 0), SCENARIO_LIMITS.monthly) * 100) / 100,
    years: Math.round(clamp(finite(s.years, DEFAULT_SCENARIO.years), SCENARIO_LIMITS.years)),
    rate: Math.round(clamp(finite(s.rate, DEFAULT_SCENARIO.rate), SCENARIO_LIMITS.rate) * 100) / 100
  }
}

/** Projection mois par mois, restituée année par année (convention ci-dessus). */
export function projectCompound(scenario: Scenario): Projection {
  const { initial, monthly, years, rate } = normalizeScenario(scenario)
  const monthlyRate = Math.pow(1 + rate / 100, 1 / 12) - 1
  let total = initial
  let contributions = initial
  const points: ProjectionPoint[] = [{ year: 0, contributions, interest: 0, total }]
  for (let month = 1; month <= years * 12; month++) {
    total = total * (1 + monthlyRate) + monthly
    contributions += monthly
    if (month % 12 === 0) points.push({ year: month / 12, contributions, interest: total - contributions, total })
  }
  return { points, final: total, contributions, interest: total - contributions }
}

/**
 * Plan d'investissement Trade Republic : total des « Savings plan execution »
 * du dernier mois où il y en a eu, ou `null`.
 */
export function detectSavingsPlan(transactions: Transaction[]): { monthly: Cents, month: string } | null {
  const byMonth = new Map<string, Cents>()
  for (const tx of transactions) {
    const description = tx.raw?.description ?? ''
    if (tx.kind !== 'trade' || tx.amount >= 0 || !/^savings plan execution/i.test(description.trim())) continue
    const month = tx.date.slice(0, 7)
    byMonth.set(month, (byMonth.get(month) ?? 0) - tx.amount)
  }
  const last = [...byMonth.keys()].sort().at(-1)
  return last ? { monthly: byMonth.get(last)!, month: last } : null
}

/** Scénario lu dans un lien partagé (`?c=&m=&y=&t=`), ou `null` s'il est incomplet. */
export function scenarioFromQuery(query: Record<string, unknown>): Scenario | null {
  const read = (key: string) => {
    const raw = Array.isArray(query[key]) ? query[key][0] : query[key]
    if (typeof raw !== 'string' || raw.trim() === '') return undefined
    const value = Number(raw)
    return Number.isFinite(value) ? value : undefined
  }
  const [initial, monthly, years, rate] = [read('c'), read('m'), read('y'), read('t')]
  if (initial === undefined || monthly === undefined || years === undefined || rate === undefined) return null
  return normalizeScenario({ initial, monthly, years, rate })
}

/** Paramètres d'un lien partagé (aucune autre donnée). */
export function scenarioQuery(s: Scenario): Record<string, string> {
  const n = normalizeScenario(s)
  return { c: String(n.initial), m: String(n.monthly), y: String(n.years), t: String(n.rate) }
}
