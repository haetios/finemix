import { afterEach } from 'vitest'
import { FinemixDB } from '~/utils/db'
import { createAccount, createTradeRepublicAccounts } from '~/utils/ledger'

const opened: FinemixDB[] = []

/** Base isolée (nom unique), supprimée automatiquement après chaque test. */
export function createTestDb(): FinemixDB {
  const db = new FinemixDB(`finemix-test-${crypto.randomUUID()}`)
  opened.push(db)
  return db
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map(db => db.delete()))
})

/** Remplace les espaces insécables produits par `Intl` (fr-FR) par des espaces simples. */
export function normalizeSpaces(text: string): string {
  return text.replace(/[\u00A0\u202F]/g, ' ')
}

/** Comptes des tests (absents seulement) : LCL courant + Livret A, Trade Republic espèces + PEA. */
export async function setupDefaultAccounts(db: FinemixDB): Promise<void> {
  const names = new Set((await db.accounts.toArray()).map(a => a.name))
  if (!names.has('LCL — Compte courant')) await createAccount(db, { institutionName: 'LCL', name: 'LCL — Compte courant', type: 'checking', balanceMode: 'statement', includeInBudget: true })
  if (!names.has('LCL — Livret A')) await createAccount(db, { institutionName: 'LCL', name: 'LCL — Livret A', type: 'savings', balanceMode: 'transfers', includeInBudget: false, savingsLabel: 'Livret A' })
  await createTradeRepublicAccounts(db, ['DEFAULT', 'PEA'])
}
