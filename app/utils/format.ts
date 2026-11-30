import type { Cents } from '~/types/finance'

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })

/**
 * Mode discret (cf. `useDiscreet`) : les montants, quantités et textes
 * sensibles sont remplacés dans le texte lui-même (rien à copier ni à lire dans
 * la page). Les pourcentages restent visibles. L'état est un simple drapeau :
 * l'interface est remontée à chaque bascule pour réafficher les valeurs.
 */
let masked = false
/**
 * Masque : des « X » (largeur proche des chiffres), 5 pour une valeur chiffrée,
 * 20 pour un texte. Floutés à l'affichage à partir de `MASK_MIN_RUN` « X » de
 * suite (cf. plugin `discreet`), pour ne pas toucher aux mots qui contiennent un X.
 */
export const MASK_CHAR = 'X'
export const MASK_MIN_RUN = 5
export const MASK = MASK_CHAR.repeat(5)
export const TEXT_MASK = MASK_CHAR.repeat(20)

export function setMasked(value: boolean): void {
  masked = value
}

export function isMasked(): boolean {
  return masked
}

/** Texte sensible (libellé, nom, e-mail…) : masqué en mode discret. */
export function maskText(text: string): string {
  return masked ? TEXT_MASK : text
}

/**
 * Formate un montant en centimes : `-2890` → `-28,90 €`. Masqué en mode
 * discret, sauf `reveal` (montants hypothétiques, ex. calculateur).
 */
export function formatCents(amount: Cents, options: { reveal?: boolean } = {}): string {
  if (masked && !options.reveal) return `${MASK} €`
  // `+ 0` : jamais de « -0,00 € » (zéro négatif).
  return euros.format(amount / 100 + 0)
}

const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' })

/** Formate un horodatage ISO : `23 novembre 2026 à 10:00`. */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso))
}

const UNITS = ['octets', 'Ko', 'Mo', 'Go', 'To'] as const

/** Formate une taille en octets avec des unités françaises : `1536` → `1,5 Ko`. */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(value)
  return `${number} ${UNITS[unit]}`
}

const unitPrice = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 })

/** Cours ou prix unitaire (centimes, éventuellement fractionnaires) : `7,1632 €`. */
export function formatUnitPrice(cents: number): string {
  if (masked) return `${MASK} €`
  return unitPrice.format(cents / 100)
}

const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' })

/** Taux signé : `+4,5 %`, ou `—` s'il est inconnu. */
export function formatRate(rate: number | null | undefined): string {
  return rate === null || rate === undefined || !Number.isFinite(rate) ? '—' : percent.format(rate)
}

const quantity = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 })

/** Nombre de parts (fractionnaire possible). */
export function formatQuantity(value: number): string {
  if (masked) return MASK
  return quantity.format(value)
}
