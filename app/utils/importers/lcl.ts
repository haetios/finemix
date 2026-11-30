import Papa from 'papaparse'
import type { TransactionKind } from '~/types/finance'
import { daysBetween, parseFrDate } from '../dates'
import { foldText, normalizeLabel } from '../labels'
import { parseAmount } from '../money'
import type { BalancePoint, ImportIssue, ParsedStatement, ParsedTransaction } from './types'
import { ImportFormatError } from './types'

/** Au-delà, la date carte est jugée incohérente et la date de débit est conservée. */
const MAX_CARD_DELAY_DAYS = 45

function kindOf(type: string, label: string): TransactionKind {
  if (/^PRLV\b/i.test(label)) return 'debit'
  if (type === 'Carte') return 'card'
  if (type === 'Virement') return 'transfer'
  if (type === '') return 'fee'
  return 'other'
}

/**
 * Lit un export CSV du compte courant LCL (cf. docs/plan.md, Annexe A.1).
 *
 * Colonnes : date de débit ; montant ; type ; n° de compte (lignes de solde
 * uniquement) ; libellé débit ; libellé crédit ; (ignoré) ; catégorie LCL (ignorée).
 */
export function parseLcl(text: string): ParsedStatement {
  const { data } = Papa.parse<string[]>(text, { delimiter: ';', skipEmptyLines: 'greedy' })

  const transactions: ParsedTransaction[] = []
  const issues: ImportIssue[] = []
  const balances: BalancePoint[] = []
  const occurrences = new Map<string, number>()

  data.forEach((cells, index) => {
    const line = index + 1
    const [dateCell = '', amountCell = '', type = '', accountCell = '', debitLabel = '', creditLabel = ''] = cells.map(c => c.trim())

    const bookingDate = parseFrDate(dateCell)
    if (!bookingDate) {
      // En-tête éventuel (ex. « Column1;Column2;… » ajouté par Excel).
      if (index > 0) issues.push({ line, message: 'Date illisible : ligne ignorée.' })
      return
    }

    const amount = parseAmount(amountCell, ',')
    if (amount === undefined) {
      issues.push({ line, message: `Montant illisible (« ${amountCell} ») : ligne ignorée.` })
      return
    }

    // Ligne de solde : seul le n° de compte est renseigné (pas de type).
    if (type === '' && accountCell !== '' && debitLabel === '' && creditLabel === '') {
      balances.push({ date: bookingDate, amount })
      return
    }

    // Chèque : pas de libellé, le n° du chèque est dans la 4e colonne.
    const isCheque = foldText(type) === 'CHEQUE'
    const rawLabel = isCheque && !debitLabel && !creditLabel
      ? `CHEQUE N° ${accountCell}`
      : (debitLabel || creditLabel).replace(/\s+/g, ' ').trim()
    if (rawLabel === '') {
      issues.push({ line, message: 'Libellé vide : ligne ignorée.' })
      return
    }

    const kind = kindOf(type, rawLabel)
    const { merchantKey, cardDate } = normalizeLabel(debitLabel || creditLabel)
    const date = kind === 'card' && cardDate && cardDate <= bookingDate && daysBetween(cardDate, bookingDate) <= MAX_CARD_DELAY_DAYS
      ? cardDate
      : bookingDate

    // Rang d'occurrence : deux opérations identiques le même jour restent distinctes.
    const key = `${bookingDate}|${amount}|${rawLabel}`
    const rank = (occurrences.get(key) ?? 0) + 1
    occurrences.set(key, rank)

    transactions.push({ hash: `lcl|${key}|${rank}`, date, bookingDate, amount, kind, rawLabel, merchantKey })
  })

  if (transactions.length === 0 && balances.length === 0) {
    throw new ImportFormatError('Aucune opération LCL reconnue dans ce fichier.')
  }

  const statement: ParsedStatement = { format: 'lcl', transactions, issues, unknownTypes: [] }

  if (balances.length >= 2) {
    // Indépendant de l'ordre du fichier : l'ouverture est le solde le plus ancien.
    const sorted = [...balances].sort((a, b) => a.date.localeCompare(b.date))
    const opening = sorted[0]!
    const closing = sorted[sorted.length - 1]!
    const computedClosing = opening.amount + transactions.reduce((sum, t) => sum + t.amount, 0)
    statement.openingBalance = opening
    statement.closingBalance = closing
    statement.balanceCheck = { opening, closing, computedClosing, consistent: computedClosing === closing.amount }
  } else if (balances.length === 1) {
    statement.closingBalance = balances[0]
  }

  return statement
}
