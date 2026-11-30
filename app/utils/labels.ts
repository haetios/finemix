import type { IsoDate } from '~/types/finance'
import { parseFrDate } from './dates'

/** Préfixes bancaires retirés du libellé (testés dans l'ordre, du plus long au plus court). */
const BANK_PREFIXES = [
  'PRLV SEPA',
  'VIR SEPA INST',
  'VIR INST',
  'VIR SEPA',
  'VIR.PERMANENT',
  'VIR PERMANENT',
  'VIREMENT SEPA',
  'VIREMENT DE',
  'VIREMENT',
  'VIR',
  'PRLV',
  'INSTANTANE',
  'CB'
]

/** Majuscules, sans accents, espaces normalisés. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export interface NormalizedLabel {
  /** Clé « commerçant » servant à reconnaître les opérations similaires. */
  merchantKey: string
  /** Date d'achat lue en fin de libellé CB (`JJ/MM/AA`). */
  cardDate?: IsoDate
}

/**
 * Normalise un libellé bancaire (cf. docs/plan.md §4.2).
 *
 * @example normalizeLabel('CB  KFC NANTES       01/11/26') → { merchantKey: 'KFC NANTES', cardDate: '2026-11-01' }
 * @example normalizeLabel('PRLV SEPA MATMUT 76030 ROUEN CEDE') → { merchantKey: 'MATMUT ROUEN CEDE' }
 */
export function normalizeLabel(raw: string): NormalizedLabel {
  let text = foldText(raw)

  // 0. Synchronisation bancaire LCL : « CARTE 1234567 CB … 23/11/26 CBLM <titulaire> » →
  //    « CB … 23/11/26 » (numéro de carte et nom du porteur retirés, comme dans l'export CSV).
  text = text.replace(/\s+CBLM(\s.*)?$/, '').replace(/^CARTE\s+\d{4,}\s+/, '').trim()

  // 1. Date carte finale (JJ/MM/AA), conservée comme date d'opération.
  let cardDate: IsoDate | undefined
  const dateMatch = /\s(\d{2}\/\d{2}\/\d{2})$/.exec(text)
  if (dateMatch) {
    cardDate = parseFrDate(dateMatch[1]!)
    if (cardDate) text = text.slice(0, dateMatch.index).trim()
  }

  // 2. Préfixes bancaires, éventuellement empilés (« VIREMENT VIR SEPA … », « INSTANTANE VIR INST … »).
  // Le préfixe doit être suivi d'un espace ou d'un point (« VIR.PERMANENT », « CB  KFC »).
  for (let pass = 0; pass < 3; pass++) {
    const prefix = BANK_PREFIXES.find(p => text.startsWith(p) && /^[ .]/.test(text.slice(p.length)))
    if (!prefix) break
    text = text.slice(prefix.length + 1).trim()
  }

  // 3. Ponctuation → espaces ; 4. nombres isolés de 4 chiffres ou plus.
  const key = text
    .replace(/[*.,;:/\\'"()[\]{}#_-]+/g, ' ')
    .split(' ')
    // Références de virement (« SCR0000001234 ») : lettres puis 6 chiffres ou plus.
    .filter(token => token !== '' && !/^\d{4,}$/.test(token) && !/^[A-Z]{0,4}\d{6,}[A-Z0-9]*$/.test(token))
    .join(' ')

  return { merchantKey: key || foldText(raw), cardDate }
}

/** Noms choisis par marchand (`merchantKey` → nom affiché). */
export type MerchantNames = Record<string, string>

/** Nom affiché d'une opération : nom choisi pour elle, sinon pour son marchand, sinon le nom simplifié. */
export function displayLabel(tx: { merchantKey: string, displayName?: string }, names: MerchantNames = {}): string {
  return tx.displayName || names[tx.merchantKey] || tx.merchantKey
}
