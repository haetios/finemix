import type { Cents, IsoDate, TransactionKind } from '~/types/finance'

/** Opération lue dans un export, avant rattachement à un compte. */
export interface ParsedTransaction {
  externalId?: string
  /** Empreinte de dédoublonnage, stable d'un import à l'autre. */
  hash: string
  date: IsoDate
  bookingDate: IsoDate
  amount: Cents
  kind: TransactionKind
  rawLabel: string
  merchantKey: string
  counterparty?: string
  raw?: Record<string, string>
  /** Sous-compte dans l'export (Trade Republic : `DEFAULT` | `PEA`). */
  accountRef?: string
  /** Opération en attente (cf. `Transaction.pending`). */
  pending?: true
}

export interface ImportIssue {
  /** Numéro de ligne dans le fichier (1 = première ligne). */
  line: number
  message: string
}

export interface BalancePoint {
  date: IsoDate
  amount: Cents
}

export interface BalanceCheck {
  opening: BalancePoint
  closing: BalancePoint
  /** Solde de clôture recalculé : ouverture + somme des opérations. */
  computedClosing: Cents
  consistent: boolean
}

export type StatementFormat = 'lcl' | 'trade_republic' | 'enable_banking'

export interface ParsedStatement {
  format: StatementFormat
  transactions: ParsedTransaction[]
  /** Lignes ignorées car illisibles. */
  issues: ImportIssue[]
  /** LCL : soldes de début / fin de période. */
  openingBalance?: BalancePoint
  closingBalance?: BalancePoint
  balanceCheck?: BalanceCheck
  /** Trade Republic : types d'opérations inconnus (importés, mais à vérifier). */
  unknownTypes: string[]
}

export class ImportFormatError extends Error {
  override name = 'ImportFormatError'
}
