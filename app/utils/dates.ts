import type { IsoDate } from '~/types/finance'

/** Date locale (sans conversion UTC) au format `YYYY-MM-DD`. */
export function toIsoDate(date: Date): IsoDate {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  return day <= new Date(year, month, 0).getDate()
}

/**
 * Date française `JJ/MM/AAAA` (ou `JJ/MM/AA`, siècle 2000) → `YYYY-MM-DD`.
 * @returns `undefined` si la date est invalide (ex. 31/02/2026)
 */
export function parseFrDate(text: string): IsoDate | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(text.trim())
  if (!match) return undefined
  const day = Number(match[1])
  const month = Number(match[2])
  const year = match[3]!.length === 2 ? 2000 + Number(match[3]) : Number(match[3])
  if (!isValidYmd(year, month, day)) return undefined
  return `${year}-${match[2]}-${match[1]}`
}

/** Accepte `JJ/MM/AAAA` (exports réenregistrés par Excel) et `AAAA-MM-JJ` (exports bruts). */
export function parseDate(text: string): IsoDate | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  if (iso) return isValidYmd(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? `${iso[1]}-${iso[2]}-${iso[3]}` : undefined
  return parseFrDate(text)
}

/** `2026-11-02` → `2026-11`. */
export function monthKey(date: IsoDate): string {
  return date.slice(0, 7)
}

/** Ajoute (ou retire) des mois à une clé `YYYY-MM`. */
export function addMonths(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number) as [number, number]
  const index = y * 12 + (m - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** Dernier jour d'un mois `YYYY-MM` → `YYYY-MM-DD`. */
export function lastDayOfMonth(key: string): IsoDate {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return `${key}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

/** `2026-11-01` + `-1` → `2026-10-31` (date locale). */
export function addDays(date: IsoDate, delta: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return toIsoDate(new Date(y, m - 1, d + delta))
}

/** Écart en jours entre deux dates ISO (valeur absolue). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  const toUtc = (d: IsoDate) => {
    const [y, m, day] = d.split('-').map(Number) as [number, number, number]
    return Date.UTC(y, m - 1, day)
  }
  return Math.round(Math.abs(toUtc(a) - toUtc(b)) / 86_400_000)
}

export type PeriodPreset = 'current' | '3m' | '6m' | '12m'

export interface Period {
  preset: PeriodPreset
  /** Premier jour inclus. */
  start: IsoDate
  /** Dernier jour inclus. */
  end: IsoDate
  /** Clés `YYYY-MM` des mois couverts, du plus ancien au plus récent. */
  months: string[]
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  'current': 'Mois en cours',
  '3m': '3 derniers mois',
  '6m': '6 derniers mois',
  '12m': '12 derniers mois'
}

const PERIOD_LENGTH: Record<PeriodPreset, number> = { 'current': 1, '3m': 3, '6m': 6, '12m': 12 }

/**
 * Période glissante se terminant avec le mois en cours (inclus).
 * « 3 derniers mois » au 23/11/2026 = du 01/09/2026 au 30/11/2026.
 */
export function resolvePeriod(preset: PeriodPreset, today: Date = new Date()): Period {
  const current = monthKey(toIsoDate(today))
  const length = PERIOD_LENGTH[preset]
  const months = Array.from({ length }, (_, i) => addMonths(current, i - length + 1))
  return { preset, start: `${months[0]}-01`, end: lastDayOfMonth(current), months }
}

const monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' })

/** `2026-10` → `oct. 2026` (année complète : « oct. 26 » se lisait comme un jour). */
export function formatMonthShort(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return monthFormatter.format(new Date(y, m - 1, 1))
}

const dayFormatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

/** `2026-11-02` → `2 nov. 2026`. */
export function formatDate(date: IsoDate): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return dayFormatter.format(new Date(y, m - 1, d))
}

const longMonthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })

/** `2027-09` → `septembre 2027`. */
export function formatMonthLong(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return longMonthFormatter.format(new Date(y, m - 1, 1))
}
