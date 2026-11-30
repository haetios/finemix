import Papa from 'papaparse'
import type { TransactionKind } from '~/types/finance'
import { parseDate } from '../dates'
import { normalizeLabel } from '../labels'
import { parseAmount } from '../money'
import type { ImportIssue, ParsedStatement, ParsedTransaction } from './types'
import { ImportFormatError } from './types'

const REQUIRED_COLUMNS = ['date', 'account_type', 'category', 'type', 'amount', 'description', 'transaction_id'] as const

/** Types observés dans les exports (cf. docs/plan.md, Annexe A.2). */
const KNOWN_TYPES = new Set([
  'TRANSFER_INSTANT_INBOUND',
  'TRANSFER_INBOUND',
  'TRANSFER_INSTANT_OUTBOUND',
  'TRANSFER_OUTBOUND',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'BUY',
  'SELL',
  'PEA_MARKETING'
])

function kindOf(type: string, mccCode: string): TransactionKind {
  if (type.startsWith('TRANSFER_')) return 'transfer'
  if (type === 'BUY' || type === 'SELL') return 'trade'
  if (mccCode !== '' || type.includes('CARD')) return 'card'
  return 'other'
}

/** Détecte l'export Trade Republic à sa ligne d'en-tête. */
export function isTradeRepublicExport(text: string): boolean {
  const header = text.split(/\r?\n/, 1)[0] ?? ''
  return header.includes('account_type') && header.includes('transaction_id')
}

/**
 * Lit l'export des transactions Trade Republic (cf. docs/plan.md, Annexe A.2).
 * Montant d'une ligne = impact sur les espèces = `amount` + `fee` + `tax`.
 */
export function parseTradeRepublic(text: string): ParsedStatement {
  // Export brut : « , » et guillemets, dates AAAA-MM-JJ ; réenregistré par Excel : « ; », JJ/MM/AAAA.
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = firstLine.includes(';') ? ';' : ','
  const { data, meta } = Papa.parse<Record<string, string>>(text, { delimiter, header: true, skipEmptyLines: 'greedy' })

  const missing = REQUIRED_COLUMNS.filter(column => !meta.fields?.includes(column))
  if (missing.length > 0) {
    throw new ImportFormatError(`Export Trade Republic non reconnu : colonne(s) manquante(s) ${missing.join(', ')}.`)
  }

  const transactions: ParsedTransaction[] = []
  const issues: ImportIssue[] = []
  const unknownTypes = new Set<string>()

  data.forEach((row, index) => {
    const line = index + 2 // + en-tête
    const date = parseDate(row.date ?? '')
    const amount = parseAmount(row.amount ?? '', '.')
    const fee = row.fee ? parseAmount(row.fee, '.') : 0
    const tax = row.tax ? parseAmount(row.tax, '.') : 0
    const transactionId = row.transaction_id?.trim()

    if (!date || amount === undefined || fee === undefined || tax === undefined || !transactionId) {
      issues.push({ line, message: 'Ligne illisible (date, montant ou identifiant) : ignorée.' })
      return
    }

    const type = row.type?.trim() ?? ''
    if (!KNOWN_TYPES.has(type)) unknownTypes.add(type || '(vide)')

    const counterparty = row.counterparty_name?.trim() || undefined
    const description = row.description?.trim() ?? ''
    const subject = counterparty ?? (row.name?.trim() || description)

    transactions.push({
      externalId: transactionId,
      hash: `tr|${transactionId}`,
      date,
      bookingDate: date,
      amount: amount + fee + tax,
      kind: kindOf(type, row.mcc_code?.trim() ?? ''),
      rawLabel: description || type,
      merchantKey: normalizeLabel(subject || type).merchantKey,
      counterparty,
      raw: Object.fromEntries(Object.entries(row).filter(([, value]) => value !== '')),
      accountRef: row.account_type?.trim() || 'DEFAULT'
    })
  })

  if (transactions.length === 0) {
    throw new ImportFormatError('Aucune opération Trade Republic reconnue dans ce fichier.')
  }

  return { format: 'trade_republic', transactions, issues, unknownTypes: [...unknownTypes].sort() }
}
