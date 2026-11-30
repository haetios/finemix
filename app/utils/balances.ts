import type { Account, Category, Cents, IsoDate, Transaction } from '~/types/finance'

export interface AccountBalance {
  amount: Cents
  /** Date de référence du solde (dernière opération connue ou date du relevé). */
  at?: IsoDate
}

/**
 * Date du solde initial, prise en compte seulement si un montant est saisi
 * (même 0) : une date seule écarterait à tort les mouvements antérieurs.
 */
export function initialBalanceDateOf(account: Account): IsoDate | undefined {
  return account.initialBalance === undefined ? undefined : account.initialBalanceDate
}

/**
 * Solde d'un compte selon son mode de calcul (cf. `BalanceMode`).
 *
 * - `statement` : solde lu dans le dernier relevé importé ;
 * - `transactions` : solde initial + opérations du compte postérieures à sa date ;
 * - `transfers` : solde initial + virements classés vers / depuis ce compte
 *   (catégories Épargne / Retrait d'épargne liées au compte). Une sortie du
 *   compte courant (montant négatif) est une entrée sur le compte d'épargne.
 */
/** Saisie manuelle (intérêts, ajustement) propre au compte : toujours dans son solde. */
export const isManualEntry = (tx: Transaction) => tx.kind === 'interest' || tx.kind === 'adjustment'

export function accountBalance(account: Account, transactions: Transaction[], categories: Category[], accounts: Account[]): AccountBalance {
  if (account.balanceMode === 'statement') {
    return { amount: account.balance, at: account.balanceAt }
  }

  const budgetAccounts = new Set(accounts.filter(a => a.includeInBudget).map(a => a.id))
  const since = initialBalanceDateOf(account)
  const after = (tx: Transaction) => !since || tx.date > since
  let amount = account.initialBalance ?? 0
  let at = since

  const linked = account.balanceMode === 'transfers'
    ? new Set(categories.filter(c => c.accountId === account.id).map(c => c.id))
    : undefined

  for (const tx of transactions) {
    // En attente : pas encore dans le solde de la banque.
    if (tx.pending || !after(tx)) continue
    if (linked) {
      if (tx.accountId === account.id && isManualEntry(tx)) {
        amount += tx.amount
      } else {
        // Seuls les virements vus depuis un compte du budget alimentent ce solde.
        if (!linked.has(tx.categoryId) || !budgetAccounts.has(tx.accountId)) continue
        amount -= tx.amount
      }
    } else {
      if (tx.accountId !== account.id) continue
      amount += tx.amount
    }
    if (!at || tx.date > at) at = tx.date
  }

  return { amount, at }
}

/**
 * Solde d'un compte à une date passée, reconstitué à partir du solde actuel
 * en retirant les opérations postérieures (pour la courbe du patrimoine).
 *
 * - `statement` : le solde du relevé moins les opérations débitées après la
 *   date et jusqu'au relevé (date de débit) ;
 * - autres modes : le solde calculé moins tout ce qui l'a alimenté après la
 *   date (y compris avant la date du solde initial, déjà inclus dans celui-ci).
 */
export function accountBalanceAt(account: Account, transactions: Transaction[], categories: Category[], accounts: Account[], date: IsoDate): Cents {
  const current = accountBalance(account, transactions, categories, accounts).amount

  if (account.balanceMode === 'statement') {
    const reference = account.balanceAt
    if (!reference || date >= reference) return current
    let amount = current
    for (const tx of transactions) {
      if (!tx.pending && tx.accountId === account.id && tx.bookingDate > date && tx.bookingDate <= reference) amount -= tx.amount
    }
    return amount
  }

  const budgetAccounts = new Set(accounts.filter(a => a.includeInBudget).map(a => a.id))
  const linked = account.balanceMode === 'transfers'
    ? new Set(categories.filter(c => c.accountId === account.id).map(c => c.id))
    : undefined
  let amount = current
  for (const tx of transactions) {
    if (tx.pending || tx.date <= date) continue
    if (linked && !(tx.accountId === account.id && isManualEntry(tx))) {
      if (linked.has(tx.categoryId) && budgetAccounts.has(tx.accountId)) amount += tx.amount
    } else if (tx.accountId === account.id) {
      amount -= tx.amount
    }
  }
  return amount
}

/**
 * Solde d'un compte d'après ses seules opérations, à une date : solde de départ
 * + opérations postérieures à sa date, jusqu'à `date` incluse (hors opérations
 * en attente). Sert à comparer un compte du budget au solde de la banque.
 * `undefined` sans solde de départ saisi.
 */
export function operationsBalanceAt(account: Account, transactions: Transaction[], date: IsoDate): Cents | undefined {
  if (account.initialBalance === undefined) return undefined
  const since = account.initialBalanceDate
  let amount = account.initialBalance
  for (const tx of transactions) {
    if (tx.accountId !== account.id || tx.pending || tx.date > date || (since && tx.date <= since)) continue
    amount += tx.amount
  }
  return amount
}

/** Écart entre le solde de la banque (relevé) et le solde d'après les opérations, à la date du relevé. */
export function reconciliationGap(account: Account, transactions: Transaction[]): { bank: Cents, operations: Cents, gap: Cents, at: IsoDate } | undefined {
  if (account.balanceMode !== 'statement' || account.balance === undefined || !account.balanceAt) return undefined
  const operations = operationsBalanceAt(account, transactions, account.balanceAt)
  if (operations === undefined) return undefined
  return { bank: account.balance, operations, gap: account.balance - operations, at: account.balanceAt }
}
