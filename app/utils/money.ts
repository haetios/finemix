import type { Cents } from '~/types/finance'

/**
 * Convertit un montant texte en centimes, sans passer par un flottant.
 * Les décimales au-delà du centime sont arrondies au plus proche (0,5 → loin de zéro).
 *
 * @example parseAmount('-28,9', ',') → -2890
 * @example parseAmount('1234,56', ',') → 123456
 * @example parseAmount('86.580000', '.') → 8658
 * @returns `undefined` si le texte n'est pas un montant valide
 */
export function parseAmount(text: string, decimalSeparator: ',' | '.'): Cents | undefined {
  const cleaned = text.trim().replace(/[\s\u00A0\u202F]/g, '')
  if (cleaned === '') return undefined

  const escaped = decimalSeparator === '.' ? '\\.' : ','
  const match = new RegExp(`^([+-]?)(\\d+)(?:${escaped}(\\d*))?$`).exec(cleaned)
  if (!match) return undefined

  const [, sign, integerPart, fractionPart = ''] = match
  const fraction = fractionPart.padEnd(3, '0')
  let cents = Number(integerPart) * 100 + Number(fraction.slice(0, 2))
  if (Number(fraction[2]) >= 5) cents += 1

  if (!Number.isSafeInteger(cents)) return undefined
  return sign === '-' && cents !== 0 ? -cents : cents
}

/** Somme de montants en centimes. */
export function sumCents(values: Iterable<Cents>): Cents {
  let total = 0
  for (const value of values) total += value
  return total
}
