import type { Cents, TransactionKind } from '~/types/finance'
import { normalizeLabel } from '../labels'
import { parseAmount } from '../money'
import type { ParsedTransaction } from '../importers/types'
import type { EbBalance, EbTransaction } from './client'

/**
 * Conversion des données Enable Banking vers le format interne.
 * Seules les opérations comptabilisées (`BOOK`) sont importées : une
 * opération en attente réapparaîtrait sous une autre forme une fois passée.
 */

function signedAmount(tx: EbTransaction): Cents | undefined {
  const raw = tx.transaction_amount?.amount?.trim() ?? ''
  const value = parseAmount(raw.replace(/^[+-]/, ''), '.')
  if (value === undefined) return undefined
  return tx.credit_debit_indicator === 'DBIT' ? -value : value
}

function kindOf(label: string, tx: EbTransaction, counterparty: string | undefined): TransactionKind {
  const text = label.toUpperCase()
  if (/^(CB|CARTE)\b/.test(text) || tx.merchant_category_code) return 'card'
  if (/^PRLV\b/.test(text)) return 'debit'
  if (/^(VIR|VIREMENT)\b/.test(text)) return 'transfer'
  const code = `${tx.bank_transaction_code?.code ?? ''} ${tx.bank_transaction_code?.sub_code ?? ''}`.toUpperCase()
  if (/CCRD|POSD|CWDL/.test(code)) return 'card'
  if (/DDBT|RDDT/.test(code)) return 'debit'
  if (/ICDT|RCDT|ESCT|STDO|XBCT/.test(code)) return 'transfer'
  return counterparty ? 'transfer' : 'other'
}

/**
 * Convertit des opérations Enable Banking. Le rang d'occurrence garde
 * distinctes deux opérations identiques le même jour.
 */
export function mapTransactions(transactions: EbTransaction[], status: 'BOOK' | 'PDNG' = 'BOOK'): ParsedTransaction[] {
  const occurrences = new Map<string, number>()
  const result: ParsedTransaction[] = []

  for (const tx of transactions) {
    if (tx.status !== status) continue
    const amount = signedAmount(tx)
    const bookingDate = tx.booking_date ?? tx.value_date ?? tx.transaction_date
    if (amount === undefined || !bookingDate) continue

    const counterparty = (tx.credit_debit_indicator === 'DBIT' ? tx.creditor?.name : tx.debtor?.name)?.trim() || undefined
    const remittance = (tx.remittance_information ?? []).map(s => s.trim()).filter(Boolean).join(' ')
    const rawLabel = (remittance || counterparty || tx.bank_transaction_code?.description || 'Opération').replace(/\s+/g, ' ')
    const { merchantKey, cardDate } = normalizeLabel(rawLabel)
    const kind = kindOf(rawLabel, tx, counterparty)
    const date = tx.transaction_date ?? (kind === 'card' && cardDate && cardDate <= bookingDate ? cardDate : bookingDate)

    const key = `${bookingDate}|${amount}|${rawLabel}`
    const rank = (occurrences.get(key) ?? 0) + 1
    occurrences.set(key, rank)

    result.push({
      // `transaction_id` peut changer d'un appel à l'autre : on préfère `entry_reference`.
      // En attente : ni identifiant externe ni empreinte durable (remplacées à chaque synchronisation).
      ...(status === 'BOOK' && tx.entry_reference ? { externalId: `eb:${tx.entry_reference}` } : {}),
      hash: `${status === 'BOOK' ? 'eb' : 'ebp'}|${key}|${rank}`,
      ...(status === 'PDNG' ? { pending: true as const } : {}),
      date,
      bookingDate,
      amount,
      kind,
      rawLabel,
      merchantKey,
      ...(counterparty ? { counterparty } : {})
    })
  }
  return result
}

/**
 * Soldes retenus en priorité : comptabilisés (`ITBD`, `CLBD`) ou comptables
 * provisoires (`XPCD`, opérations en attente comprises). Le plus récent l'emporte :
 * LCL renvoie un `CLBD` figé (« au 01/12 », pris en début de journée) à côté d'un
 * `XPCD` du jour. À date égale, `XPCD` passe devant : le `CLBD` du jour peut ne
 * pas contenir les opérations comptabilisées plus tard dans la journée.
 */
const PRIMARY_BALANCES = ['XPCD', 'ITBD', 'CLBD']
/** Repli (ISO 20022) : soldes disponibles (découvert autorisé possible), d'ouverture, précédent. */
const FALLBACK_BALANCES = ['CLAV', 'ITAV', 'OPBD', 'PRCD']
/** Soldes qui comprennent les opérations en attente. */
const PENDING_INCLUDED = new Set(['XPCD'])

export interface PickedBalance {
  amount: Cents
  date: string
  /** Opérations en attente comprises : à retirer pour obtenir un solde comptabilisé. */
  includesPending: boolean
}

/** Solde le plus pertinent, en centimes, avec sa date. */
export function pickBalance(balances: EbBalance[], today: string): PickedBalance | undefined {
  const parsed = balances.flatMap((balance) => {
    const raw = balance.balance_amount?.amount?.trim() ?? ''
    const value = parseAmount(raw.replace(/^[+-]/, ''), '.')
    if (value === undefined) return []
    return [{ type: balance.balance_type, amount: raw.startsWith('-') ? -value : value, date: balance.reference_date ?? today }]
  })
  const rank = (list: string[], type: string) => {
    const index = list.indexOf(type)
    return index === -1 ? 99 : index
  }
  const primary = parsed.filter(b => PRIMARY_BALANCES.includes(b.type))
    .sort((a, b) => b.date.localeCompare(a.date) || rank(PRIMARY_BALANCES, a.type) - rank(PRIMARY_BALANCES, b.type))
  const best = primary[0] ?? [...parsed].sort((a, b) => rank(FALLBACK_BALANCES, a.type) - rank(FALLBACK_BALANCES, b.type))[0]
  return best ? { amount: best.amount, date: best.date, includesPending: PENDING_INCLUDED.has(best.type) } : undefined
}
