import type { Account, AccountType, BalanceMode, Category, Cents, IsoDate, Rule, SystemCategory, Transaction } from '~/types/finance'
import { accountBalanceAt, initialBalanceDateOf, isManualEntry, reconciliationGap } from './balances'
import { buildDefaultCategories, buildSystemCategory, SYSTEM_CATEGORIES, systemCategoryIds } from './categories'
import { categorizeAll, type CategorizationContext } from './categorize'
import type { FinemixDB } from './db'
import { daysBetween, formatDate } from './dates'
import { foldText, normalizeLabel } from './labels'
import type { ParsedStatement } from './importers/types'
import { getSetting, setSetting, SettingKey } from './settings'

/**
 * Opérations sur la base locale : import, catégorisation, règles, comptes et
 * catégories. Toute modification qui peut changer une catégorie se termine
 * par `recategorize()`.
 */

const newId = () => crypto.randomUUID()

// --- Initialisation -----------------------------------------------------------

/** Ancienne catégorie système « Virements à mon nom (à confirmer) », retirée. */
const LEGACY_PENDING_OWN_TRANSFER = 'pending_own_transfer'

/** Crée les catégories système manquantes et, au premier lancement, les catégories par défaut. */
export async function ensureCategories(db: FinemixDB): Promise<void> {
  await db.transaction('rw', [db.categories, db.settings, db.transactions, db.rules], async () => {
    let existing = await db.categories.toArray()
    await removeLegacyPendingCategory(db, existing)
    existing = existing.filter(c => (c.system as string | undefined) !== LEGACY_PENDING_OWN_TRANSFER)
    const present = new Set(existing.map(c => c.system).filter(Boolean))
    const missing = (Object.keys(SYSTEM_CATEGORIES) as SystemCategory[]).filter(key => !present.has(key))
    // Identifiant déterministe : deux appareils synchronisés qui créent la même catégorie
    // système manquante (ex. après une mise à jour) produisent le même enregistrement.
    if (missing.length > 0) await db.categories.bulkAdd(missing.map(key => buildSystemCategory(key, `system:${key}`)))

    if (!await getSetting<boolean>(db, SettingKey.DefaultCategoriesSeeded)) {
      if (!existing.some(c => !c.system)) await db.categories.bulkAdd(buildDefaultCategories())
      await setSetting(db, SettingKey.DefaultCategoriesSeeded, true)
    }
  })
}

/**
 * Retire l'ancienne catégorie « Virements à mon nom » : ses opérations
 * reviennent en « Entrées / Dépenses inconnues » (selon le signe).
 */
async function removeLegacyPendingCategory(db: FinemixDB, categories: Category[]): Promise<void> {
  const legacy = categories.find(c => (c.system as string | undefined) === LEGACY_PENDING_OWN_TRANSFER)
  if (!legacy) return
  const unknownIncome = categories.find(c => c.system === 'unknown_income')
  const unknownExpense = categories.find(c => c.system === 'unknown_expense')
  const transactions = await db.transactions.where('categoryId').equals(legacy.id).toArray()
  if (transactions.length > 0 && unknownIncome && unknownExpense) {
    await db.transactions.bulkPut(transactions.map(({ ruleId: _rule, ...tx }) => ({
      ...tx,
      categoryId: tx.amount > 0 ? unknownIncome.id : unknownExpense.id,
      categorySource: 'default' as const
    })))
  }
  await db.rules.where('categoryId').equals(legacy.id).delete()
  await db.categories.delete(legacy.id)
}

/** Crée, pour un compte d'épargne ou de bourse hors budget, ses sous-catégories Épargne / Retrait d'épargne. */
async function ensureSavingsSubcategories(db: FinemixDB, account: Account, label: string): Promise<void> {
  if (account.includeInBudget || (account.type !== 'savings' && account.type !== 'brokerage')) return
  const categories = await db.categories.toArray()
  const system = systemCategoryIds(categories)
  for (const key of ['savings', 'savings_withdrawal'] as const) {
    const parentId = system[key]
    if (!parentId || categories.some(c => c.parentId === parentId && c.accountId === account.id)) continue
    const parent = categories.find(c => c.id === parentId)!
    await db.categories.add({ id: newId(), parentId, accountId: account.id, name: label, kind: parent.kind, icon: parent.icon, color: parent.color })
  }
}

// --- Comptes ------------------------------------------------------------------

export interface NewAccount {
  institutionName: string
  name: string
  type: AccountType
  balanceMode: BalanceMode
  includeInBudget: boolean
  externalId?: string
  /** Libellé des sous-catégories d'épargne (par défaut : nom du compte). */
  savingsLabel?: string
}

export async function createAccount(db: FinemixDB, input: NewAccount): Promise<Account> {
  return db.transaction('rw', [db.institutions, db.accounts, db.categories, db.transactions, db.rules, db.settings], async () => {
    let institution = await db.institutions.where('name').equals(input.institutionName).first()
    if (!institution) {
      institution = { id: newId(), name: input.institutionName, provider: 'file' }
      await db.institutions.add(institution)
    }
    const account: Account = {
      id: newId(),
      institutionId: institution.id,
      name: input.name,
      type: input.type,
      balanceMode: input.balanceMode,
      balance: 0,
      includeInBudget: input.includeInBudget,
      ...(input.externalId ? { externalId: input.externalId } : {})
    }
    await db.accounts.add(account)
    await ensureSavingsSubcategories(db, account, input.savingsLabel ?? input.name)
    await recategorize(db)
    return account
  })
}

/**
 * Comptes Trade Republic, repérés à l'import par la colonne `account_type` du CSV
 * (`externalId`). TR Espèces fait partie du budget, comme un compte courant : les
 * virements compte courant ↔ TR Espèces sont internes ; l'épargne se lit au versement vers le PEA.
 */
export const TRADE_REPUBLIC_ACCOUNTS: Record<string, NewAccount> = {
  DEFAULT: { institutionName: 'Trade Republic', name: 'Trade Republic — Espèces', type: 'checking', balanceMode: 'transactions', includeInBudget: true, externalId: 'DEFAULT' },
  PEA: { institutionName: 'Trade Republic', name: 'Trade Republic — PEA', type: 'brokerage', balanceMode: 'transactions', includeInBudget: false, externalId: 'PEA', savingsLabel: 'PEA' }
}

/** Crée les comptes Trade Republic absents parmi `refs` (valeurs de `account_type`). */
export async function createTradeRepublicAccounts(db: FinemixDB, refs: string[]): Promise<number> {
  const existing = new Set((await db.accounts.toArray()).map(a => a.externalId))
  let created = 0
  for (const ref of refs) {
    const input = TRADE_REPUBLIC_ACCOUNTS[ref]
    if (!input || existing.has(ref)) continue
    await createAccount(db, input)
    created++
  }
  return created
}

export async function updateAccount(db: FinemixDB, id: string, changes: Partial<Pick<Account, 'name' | 'includeInBudget' | 'initialBalance' | 'initialBalanceDate'>>): Promise<void> {
  await db.transaction('rw', [db.accounts, db.categories, db.transactions, db.rules, db.settings], async () => {
    await db.accounts.update(id, changes)
    const account = await db.accounts.get(id)
    if (account) await ensureSavingsSubcategories(db, account, account.name)
    await recategorize(db)
  })
}

/**
 * Supprime un compte, ses opérations et ses sous-catégories d'épargne, et le
 * retire des objectifs (un matelas de sécurité sans compte est supprimé : il
 * est de nouveau proposé par défaut).
 */
export async function deleteAccount(db: FinemixDB, id: string): Promise<void> {
  await db.transaction('rw', [db.accounts, db.transactions, db.categories, db.rules, db.settings, db.goals], async () => {
    for (const goal of await db.goals.filter(g => g.accountIds.includes(id)).toArray()) {
      const accountIds = goal.accountIds.filter(a => a !== id)
      if (goal.kind === 'emergency' && accountIds.length === 0) await db.goals.delete(goal.id)
      else await db.goals.update(goal.id, { accountIds })
    }
    await db.transactions.where('accountId').equals(id).delete()
    const linked = await db.categories.filter(c => c.accountId === id).toArray()
    await removeCategories(db, linked.map(c => c.id))
    await db.rules.filter(r => r.accountId === id).delete()
    await db.accounts.delete(id)
    await recategorize(db)
  })
}

// --- Import -------------------------------------------------------------------

export interface ImportTarget {
  /** LCL : compte de destination. */
  accountId?: string
  /** Trade Republic : compte Finemix par sous-compte (`DEFAULT`, `PEA`). */
  accountsByRef?: Record<string, string>
}

export interface ImportResult {
  added: number
  duplicates: number
  /** Opérations sans compte de destination (sous-compte inconnu). */
  skipped: number
}

/** Source d'une opération, lue dans son empreinte (`lcl|…`, `tr|…`, `eb|…`). */
export function sourceOf(hash: string): string {
  return hash.split('|', 1)[0] ?? ''
}

/**
 * Écart de date toléré entre deux sources pour une même opération. Volontairement
 * court : avec des petits montants récurrents (cafés à 1,10 €), une tolérance
 * plus large ferait passer une opération nouvelle pour un doublon.
 */
export const CROSS_SOURCE_GAP_DAYS = 1

/**
 * Deux opérations pouvant être deux versions d'une même opération : sources
 * différentes (CSV ↔ Enable Banking), ou même source mais un seul des deux
 * porte un identifiant bancaire. LCL renvoie ainsi, une fois le mois clos, les
 * opérations déjà synchronisées sous un libellé court, sans `entry_reference`.
 * Deux vrais achats identiques (deux cafés) ont tous deux un identifiant, ou aucun.
 */
export function differentVersions(a: Pick<Transaction, 'hash' | 'externalId'>, b: Pick<Transaction, 'hash' | 'externalId'>): boolean {
  return sourceOf(a.hash) !== sourceOf(b.hash) || Boolean(a.externalId) !== Boolean(b.externalId)
}

/**
 * Doublons déjà enregistrés d'un même compte : une version sans identifiant
 * bancaire rapprochée d'une version avec identifiant de la même source (même
 * montant, date de débit à ±1 jour, dates identiques d'abord). Chaque version
 * gardée ne sert qu'une fois : le nombre d'opérations ne descend jamais sous
 * le nombre réel d'opérations.
 */
export function findBankDuplicates(rows: Transaction[]): { drop: Transaction, keep: Transaction }[] {
  const booked = rows.filter(r => !r.pending && !isManualEntry(r))
  const keepers = booked.filter(r => r.externalId)
  const orphans = booked.filter(r => !r.externalId)
    .sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.hash.localeCompare(b.hash) || a.id.localeCompare(b.id))
  const used = new Set<string>()
  const pairs: { drop: Transaction, keep: Transaction }[] = []
  for (const maxGap of [0, CROSS_SOURCE_GAP_DAYS]) {
    for (const orphan of orphans) {
      if (used.has(orphan.id)) continue
      const keep = keepers.find(k => !used.has(k.id)
        && k.accountId === orphan.accountId
        && k.amount === orphan.amount
        && sourceOf(k.hash) === sourceOf(orphan.hash)
        && daysBetween(k.bookingDate, orphan.bookingDate) <= maxGap)
      if (!keep) continue
      used.add(orphan.id)
      used.add(keep.id)
      pairs.push({ drop: orphan, keep })
    }
  }
  return pairs
}

/** Version du nettoyage des doublons bancaires : à incrémenter pour le relancer une fois. */
export const BANK_DUPLICATES_VERSION = 1

/**
 * Supprime une fois les doublons enregistrés avant la règle `differentVersions`
 * (cf. `findBankDuplicates`). Une fois par version seulement : ensuite, l'import
 * écarte la version sans identifiant sans l'enregistrer, et un second achat
 * identique connu seulement sous cette forme ressemblerait à un doublon.
 * La version gardée reprend la catégorie manuelle, le nom choisi et la note de
 * la version supprimée quand elle n'en a pas. Renvoie le nombre de suppressions.
 */
export async function cleanBankDuplicates(db: FinemixDB): Promise<number> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    if ((await getSetting<number>(db, SettingKey.BankDuplicatesVersion) ?? 0) >= BANK_DUPLICATES_VERSION) return 0
    const pairs = findBankDuplicates(await db.transactions.toArray())
    const updated: Transaction[] = []
    for (const { drop, keep } of pairs) {
      const next = { ...keep }
      if (drop.categorySource === 'manual' && keep.categorySource !== 'manual') {
        Object.assign(next, { categoryId: drop.categoryId, categorySource: 'manual', ruleId: undefined, transferPairId: undefined })
      }
      if (drop.displayName && !keep.displayName) next.displayName = drop.displayName
      if (drop.note && !keep.note) next.note = drop.note
      if (next.categorySource !== keep.categorySource || next.displayName !== keep.displayName || next.note !== keep.note) updated.push(next)
    }
    if (updated.length > 0) await db.transactions.bulkPut(updated)
    if (pairs.length > 0) await db.transactions.bulkDelete(pairs.map(p => p.drop.id))
    await setSetting(db, SettingKey.BankDuplicatesVersion, BANK_DUPLICATES_VERSION)
    if (pairs.length > 0) await recategorize(db)
    return pairs.length
  })
}

/**
 * Plan d'import : opérations nouvelles et doublons, sans rien écrire.
 *
 * Deux niveaux de dédoublonnage :
 * 1. **exact** : même empreinte ou même identifiant externe (réimport d'un même fichier) ;
 * 2. **entre versions** (CSV ↔ Enable Banking, ou version avec et sans
 *    identifiant bancaire, cf. `differentVersions`) : les libellés diffèrent,
 *    donc une opération est reconnue à son montant et à sa date de
 *    comptabilisation (±1 jour), chaque opération existante ne servant qu'une
 *    fois et les dates identiques étant rapprochées en premier.
 */
export async function planImport(db: FinemixDB, statement: ParsedStatement, target: ImportTarget) {
  const accountFor = (ref?: string) => (ref && target.accountsByRef?.[ref]) || target.accountId
  const fresh: Transaction[] = []
  let duplicates = 0
  let skipped = 0
  const existing = new Map<string, Transaction[]>()
  const known = new Map<string, Set<string>>()

  // Préchargement unique : dans une transaction Dexie, un `await` par opération
  // fait perdre le contexte de transaction au-delà de quelques dizaines
  // (« Transaction committed too early »). La suite est donc synchrone.
  const accountIds = new Set<string>()
  for (const parsed of statement.transactions) {
    const accountId = accountFor(parsed.accountRef)
    if (accountId) accountIds.add(accountId)
  }
  for (const accountId of accountIds) {
    // Les opérations en attente ne servent jamais de doublon (elles sont remplacées à chaque synchronisation).
    const rows = (await db.transactions.where('accountId').equals(accountId).toArray()).filter(r => !r.pending)
    existing.set(accountId, rows)
    known.set(accountId, new Set(rows.flatMap(r => [r.hash, r.externalId ? `ext:${r.externalId}` : ''].filter(Boolean))))
  }

  // 1. Dédoublonnage exact.
  const candidates: { accountId: string, parsed: ParsedStatement['transactions'][number] }[] = []
  for (const parsed of statement.transactions) {
    const accountId = accountFor(parsed.accountRef)
    if (!accountId) {
      skipped++
      continue
    }
    const keys = known.get(accountId)!
    if (keys.has(parsed.hash) || (parsed.externalId && keys.has(`ext:${parsed.externalId}`))) {
      duplicates++
      continue
    }
    keys.add(parsed.hash)
    if (parsed.externalId) keys.add(`ext:${parsed.externalId}`)
    candidates.push({ accountId, parsed })
  }

  // 2. Rapprochement entre versions : dates identiques d'abord, puis ±1 jour.
  // Les opérations existantes, et celles du lot qui portent un identifiant
  // (deux versions d'une même opération peuvent arriver ensemble).
  type Twin = Pick<Transaction, 'hash' | 'externalId' | 'amount' | 'bookingDate'> & { key: string }
  const pools = new Map<string, Twin[]>([...existing].map(([accountId, rows]) => [accountId, rows.map(r => ({ ...r, key: r.id }))]))
  candidates.forEach(({ accountId, parsed }, index) => {
    if (parsed.externalId) pools.get(accountId)!.push({ ...parsed, key: `new:${index}` })
  })
  const consumed = new Set<string>()
  const matched = new Set<number>()
  for (const maxGap of [0, CROSS_SOURCE_GAP_DAYS]) {
    candidates.forEach(({ accountId, parsed }, index) => {
      if (matched.has(index)) return
      const twin = pools.get(accountId)!.find(row =>
        row.key !== `new:${index}`
        && !consumed.has(row.key)
        && row.amount === parsed.amount
        && differentVersions(row, parsed)
        && daysBetween(row.bookingDate, parsed.bookingDate) <= maxGap)
      if (twin) {
        consumed.add(twin.key)
        matched.add(index)
      }
    })
  }

  const importedAt = new Date().toISOString()
  candidates.forEach(({ accountId, parsed }, index) => {
    if (matched.has(index)) {
      duplicates++
      return
    }
    const { accountRef: _ref, ...fields } = parsed
    fresh.push({ id: newId(), accountId, categoryId: '', categorySource: 'default', ...fields, importedAt })
  })

  return { fresh, duplicates, skipped }
}

/** Importe un relevé : ajoute les opérations nouvelles, met à jour le solde, recatégorise tout. */
export async function importStatement(db: FinemixDB, statement: ParsedStatement, target: ImportTarget): Promise<ImportResult> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const { fresh, duplicates, skipped } = await planImport(db, statement, target)
    if (fresh.length > 0) await db.transactions.bulkAdd(fresh)
    await dropMatchedPending(db, fresh)

    // Solde de relevé : ne remplace qu'un solde plus ancien.
    const closing = statement.closingBalance
    if (closing && target.accountId) {
      const account = await db.accounts.get(target.accountId)
      if (account?.balanceMode === 'statement' && (!account.balanceAt || account.balanceAt <= closing.date)) {
        await db.accounts.update(account.id, { balance: closing.amount, balanceAt: closing.date })
      }
    }

    await recategorize(db)
    return { added: fresh.length, duplicates, skipped }
  })
}

// --- Catégorisation ------------------------------------------------------------

export async function loadCategorizationContext(db: FinemixDB): Promise<CategorizationContext> {
  const [accounts, categories, rules] = await Promise.all([
    db.accounts.toArray(),
    db.categories.toArray(),
    db.rules.toArray()
  ])
  return { accounts, categories, rules }
}

/** Recalcule la catégorie de toutes les opérations (appariements, règles, défauts). */
export async function recategorize(db: FinemixDB): Promise<number> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const [transactions, ctx] = await Promise.all([db.transactions.toArray(), loadCategorizationContext(db)])
    const changed = categorizeAll(transactions, ctx)
    if (changed.length > 0) await db.transactions.bulkPut(changed)
    return changed.length
  })
}

/**
 * Classe une seule opération (exception sans règle), ou retire l'exception
 * avec `categoryId = null` (l'opération reprend sa catégorie automatique).
 */
export async function setManualCategory(db: FinemixDB, transactionId: string, categoryId: string | null): Promise<void> {
  await db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const tx = await db.transactions.get(transactionId)
    if (!tx) return
    await db.transactions.put(categoryId
      ? { ...tx, categoryId, categorySource: 'manual', ruleId: undefined, transferPairId: undefined }
      : { ...tx, categorySource: 'default' })
    await recategorize(db)
  })
}

// --- Opérations en attente ---------------------------------------------------------

/** Écart toléré entre une opération en attente et sa version comptabilisée. */
const PENDING_MATCH_DAYS = 5

/**
 * Une opération comptabilisée qui vient d'arriver (export CSV notamment)
 * retire l'opération en attente correspondante : même compte, même montant,
 * date à ±5 jours. Sinon elle serait comptée deux fois jusqu'à la prochaine
 * synchronisation bancaire.
 */
async function dropMatchedPending(db: FinemixDB, booked: Transaction[]): Promise<void> {
  const accountIds = [...new Set(booked.filter(t => !t.pending).map(t => t.accountId))]
  if (accountIds.length === 0) return
  const pending = await db.transactions.where('accountId').anyOf(accountIds).filter(t => t.pending === true).toArray()
  const removed = new Set<string>()
  for (const tx of booked) {
    if (tx.pending) continue
    const match = pending.find(p => !removed.has(p.id) && p.accountId === tx.accountId && p.amount === tx.amount && daysBetween(p.date, tx.date) <= PENDING_MATCH_DAYS)
    if (match) removed.add(match.id)
  }
  if (removed.size > 0) await db.transactions.bulkDelete([...removed])
}

/**
 * Remplace les opérations en attente d'un compte par celles de la dernière
 * synchronisation (seulement les débits : elles comptent dans les dépenses).
 * Une opération comptabilisée depuis arrive par l'import normal ; sa version
 * en attente disparaît ici.
 */
export async function replacePendingTransactions(db: FinemixDB, accountId: string, parsed: ParsedStatement['transactions']): Promise<number> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const previous = await db.transactions.where('accountId').equals(accountId).filter(t => t.pending === true).toArray()
    const old = previous.map(t => t.id)
    await db.transactions.bulkDelete(old)
    // Même opération en attente qu'au passage précédent : même horodatage (pas de nouvelle surbrillance).
    const seen = new Map(previous.map(t => [t.hash, t.importedAt]))
    const now = new Date().toISOString()
    const fresh: Transaction[] = parsed
      .filter(p => p.amount < 0)
      .map(({ accountRef: _ref, ...fields }) => ({ id: newId(), accountId, categoryId: '', categorySource: 'default' as const, ...fields, pending: true as const, importedAt: seen.get(fields.hash) ?? now }))
    if (fresh.length > 0) await db.transactions.bulkAdd(fresh)
    if (old.length > 0 || fresh.length > 0) await recategorize(db)
    return fresh.length
  })
}

// --- Libellés ------------------------------------------------------------------------

/** Version de `normalizeLabel` : à incrémenter quand la simplification change. */
export const LABELS_VERSION = 2

/**
 * Recalcule une fois le nom simplifié (`merchantKey`) des opérations LCL (export
 * et synchronisation bancaire) quand `normalizeLabel` a changé. Les règles « nom
 * simplifié » sont reportées sur le nouveau nom quand il est sans ambiguïté.
 * Dates, montants et catégories ne changent pas (hors effet des règles).
 */
export async function renormalizeLabels(db: FinemixDB): Promise<number> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    if ((await getSetting<number>(db, SettingKey.LabelsVersion) ?? 1) >= LABELS_VERSION) return 0
    const changed: Transaction[] = []
    const renamed = new Map<string, Set<string>>()
    for (const tx of await db.transactions.toArray()) {
      const source = sourceOf(tx.hash)
      if (source !== 'lcl' && source !== 'eb') continue
      const merchantKey = normalizeLabel(tx.rawLabel).merchantKey
      if (merchantKey === tx.merchantKey) continue
      renamed.set(tx.merchantKey, (renamed.get(tx.merchantKey) ?? new Set()).add(merchantKey))
      changed.push({ ...tx, merchantKey })
    }
    if (changed.length > 0) await db.transactions.bulkPut(changed)
    for (const rule of await db.rules.toArray()) {
      const targets = rule.match.type === 'merchantKey' ? renamed.get(rule.match.value) : undefined
      if (targets?.size === 1) await db.rules.put({ ...rule, match: { ...rule.match, value: [...targets][0]! } })
    }
    await setSetting(db, SettingKey.LabelsVersion, LABELS_VERSION)
    if (changed.length > 0) await recategorize(db)
    return changed.length
  })
}

/** Nomme un marchand (toutes ses opérations, passées et futures) ; nom vide = nom d'origine. */
export async function setMerchantName(db: FinemixDB, merchantKey: string, name: string): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const current = await getSetting<Record<string, string>>(db, SettingKey.MerchantNames) ?? {}
    const cleaned = name.trim()
    const names = Object.fromEntries(Object.entries(current).filter(([key]) => key !== merchantKey))
    if (cleaned) names[merchantKey] = cleaned
    await setSetting(db, SettingKey.MerchantNames, names)
  })
}

/** Nomme une seule opération ; nom vide = nom du marchand. */
export async function setTransactionName(db: FinemixDB, transactionId: string, name: string): Promise<void> {
  const cleaned = name.trim()
  await db.transactions.update(transactionId, { displayName: cleaned || undefined })
}

// --- Intérêts et ajustements de solde ----------------------------------------------

/** Comptes qui acceptent les saisies d'intérêts : épargne et placements hors budget, solde calculé. */
export function acceptsManualEntries(account: Account): boolean {
  return !account.includeInBudget && account.balanceMode !== 'statement'
}

const MANUAL_LABELS = { interest: 'Intérêts', adjustment: 'Ajustement de solde' } as const

/** Ajoute une saisie manuelle (intérêts ou ajustement) sur un compte, puis recatégorise. */
export async function addManualEntry(db: FinemixDB, input: { accountId: string, date: IsoDate, amount: Cents, kind: 'interest' | 'adjustment', note?: string }): Promise<Transaction> {
  if (!Number.isInteger(input.amount) || input.amount === 0) throw new Error('Montant invalide.')
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const account = await db.accounts.get(input.accountId)
    if (!account || !acceptsManualEntries(account)) throw new Error('Ce compte n\'accepte pas de saisie d\'intérêts.')
    // Le solde initial inclut déjà tout ce qui précède sa date (cf. `accountBalance`).
    const since = initialBalanceDateOf(account)
    if (since && input.date <= since) throw new Error(`Date déjà comprise dans le solde initial du ${formatDate(since)} : choisissez une date postérieure.`)
    const id = newId()
    const label = MANUAL_LABELS[input.kind]
    const tx: Transaction = {
      id,
      accountId: input.accountId,
      hash: `manual:${id}`,
      date: input.date,
      bookingDate: input.date,
      amount: input.amount,
      kind: input.kind,
      rawLabel: label,
      merchantKey: foldText(label),
      categoryId: '',
      categorySource: 'default',
      importedAt: new Date().toISOString(),
      ...(input.note ? { note: input.note } : {})
    }
    await db.transactions.add(tx)
    await recategorize(db)
    return (await db.transactions.get(id))!
  })
}

/** Comptes dont on peut ajuster le solde : livrets (solde = solde initial + virements). */
export function acceptsBalanceAdjustment(account: Account): boolean {
  return acceptsManualEntries(account) && account.balanceMode === 'transfers'
}

/**
 * Ajuste le solde d'un livret au solde réel constaté à une date : l'écart avec
 * le solde calculé par Finemix est enregistré comme intérêts (écart positif) ou
 * comme ajustement (écart négatif). Sans solde initial, le solde saisi devient
 * le solde initial (aucun écart enregistré : tout le solde passerait sinon pour
 * des intérêts).
 */
export async function adjustBalance(db: FinemixDB, accountId: string, date: IsoDate, actual: Cents): Promise<{ gap: Cents, initialized: boolean }> {
  if (!Number.isInteger(actual)) throw new Error('Montant invalide.')
  const [accounts, transactions, categories] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.categories.toArray()])
  const account = accounts.find(a => a.id === accountId)
  if (!account || !acceptsBalanceAdjustment(account)) throw new Error('Le solde de ce compte ne s\'ajuste pas ainsi.')
  const since = initialBalanceDateOf(account)
  // Sans solde initial, ou à sa date même (ex. correction d'une faute de frappe) : le solde saisi le remplace.
  if (account.initialBalance === undefined || date === since) {
    await updateAccount(db, accountId, { initialBalance: actual, initialBalanceDate: date })
    return { gap: 0, initialized: true }
  }
  if (since && date < since) throw new Error(`Date antérieure au solde initial du ${formatDate(since)} : modifiez plutôt le solde initial du compte.`)
  const gap = actual - accountBalanceAt(account, transactions, categories, accounts, date)
  if (gap !== 0) await addManualEntry(db, { accountId, date, amount: gap, kind: gap > 0 ? 'interest' : 'adjustment' })
  return { gap, initialized: false }
}

/**
 * Compte du budget (solde lu dans les relevés) : enregistre l'écart entre le
 * solde de la banque et le solde d'après les opérations comme « Écart de
 * rapprochement », à la date du relevé. Il compte dans le budget de ce mois.
 * Renvoie l'écart (0 si rien à faire).
 */
export async function reconcileBalance(db: FinemixDB, accountId: string): Promise<Cents> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const account = await db.accounts.get(accountId)
    if (!account) throw new Error('Compte introuvable.')
    const result = reconciliationGap(account, await db.transactions.where('accountId').equals(accountId).toArray())
    if (!result) throw new Error('Saisissez d\'abord le solde de départ du compte.')
    if (result.gap === 0) return 0
    if (account.initialBalanceDate && result.at <= account.initialBalanceDate) throw new Error('Le relevé est antérieur au solde de départ.')
    const id = newId()
    const label = 'Écart de rapprochement'
    await db.transactions.add({
      id, accountId, hash: `manual:${id}`, date: result.at, bookingDate: result.at, amount: result.gap, kind: 'adjustment',
      rawLabel: label, merchantKey: foldText(label), categoryId: '', categorySource: 'default', importedAt: new Date().toISOString()
    })
    await recategorize(db)
    return result.gap
  })
}

/** Supprime une saisie manuelle (les opérations importées ne se suppriment pas ici). */
export async function deleteManualEntry(db: FinemixDB, transactionId: string): Promise<void> {
  await db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const tx = await db.transactions.get(transactionId)
    if (!tx || !isManualEntry(tx)) return
    await db.transactions.delete(transactionId)
    await recategorize(db)
  })
}

// --- Règles ---------------------------------------------------------------------

export type RuleInput = Pick<Rule, 'match' | 'direction' | 'categoryId'> & Partial<Pick<Rule, 'accountId' | 'priority'>>

/** Règle équivalente déjà existante (même motif, même sens, même compte). */
export function findEquivalentRule(rules: Rule[], input: RuleInput): Rule | undefined {
  const value = input.match.type === 'regex' ? input.match.value : foldText(input.match.value)
  return rules.find(r =>
    r.match.type === input.match.type
    && (r.match.type === 'regex' ? r.match.value : foldText(r.match.value)) === value
    && r.direction === input.direction
    && (r.accountId ?? '') === (input.accountId ?? ''))
}

/** Construit la règle à enregistrer (nouvelle, ou mise à jour d'une règle équivalente). */
export function buildRule(existing: Rule[], input: RuleInput, now: Date = new Date()): Rule {
  const value = input.match.type === 'regex' ? input.match.value : foldText(input.match.value)
  const previous = findEquivalentRule(existing, input)
  const rule: Rule = {
    id: previous?.id ?? newId(),
    match: { type: input.match.type, value },
    direction: input.direction,
    categoryId: input.categoryId,
    priority: input.priority ?? previous?.priority ?? 0,
    // Une règle modifiée redevient la plus récente : elle l'emporte à spécificité égale.
    createdAt: now.toISOString()
  }
  if (input.accountId) rule.accountId = input.accountId
  return rule
}

/**
 * Enregistre une règle et l'applique rétroactivement.
 * Une règle équivalente existante est mise à jour plutôt que dupliquée.
 * Les opérations classées à la main (`manual`) ne sont pas touchées, sauf
 * `transactionId`, l'opération depuis laquelle la règle est créée.
 */
export async function saveRule(db: FinemixDB, input: RuleInput, options: { ruleId?: string, transactionId?: string } = {}): Promise<Rule> {
  return db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const rules = await db.rules.toArray()
    const rule = options.ruleId
      ? { ...buildRule(rules.filter(r => r.id !== options.ruleId), input), id: options.ruleId }
      : buildRule(rules, input)

    // Une modification qui rend la règle équivalente à une autre fusionne les deux.
    const duplicate = findEquivalentRule(rules.filter(r => r.id !== rule.id), input)
    if (duplicate) await db.rules.delete(duplicate.id)
    await db.rules.put(rule)

    if (options.transactionId) {
      const tx = await db.transactions.get(options.transactionId)
      if (tx?.categorySource === 'manual') await db.transactions.put({ ...tx, categorySource: 'default' })
    }
    await recategorize(db)
    return rule
  })
}

export async function deleteRule(db: FinemixDB, id: string): Promise<void> {
  await db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    await db.rules.delete(id)
    await recategorize(db)
  })
}

// --- Catégories ------------------------------------------------------------------

export type CategoryInput = Pick<Category, 'name' | 'kind' | 'icon' | 'color'> & Partial<Pick<Category, 'parentId' | 'monthlyLimit'>>

export async function saveCategory(db: FinemixDB, input: CategoryInput, id?: string): Promise<Category> {
  return db.transaction('rw', db.categories, async () => {
    if (input.parentId) {
      const parent = await db.categories.get(input.parentId)
      if (!parent || parent.parentId) throw new Error('Une sous-catégorie ne peut pas avoir elle-même de sous-catégorie (2 niveaux maximum).')
      if (id && (await db.categories.where('parentId').equals(id).count()) > 0) {
        throw new Error('Cette catégorie a des sous-catégories : elle ne peut pas devenir elle-même une sous-catégorie.')
      }
    }
    const previous = id ? await db.categories.get(id) : undefined
    if (previous?.system) throw new Error('Les catégories système ne sont pas modifiables.')
    const category: Category = { ...previous, ...input, id: id ?? newId() }
    if (!input.parentId) delete category.parentId
    // Plafond : uniquement pour une dépense ; vide ou nul = pas de plafond.
    if (category.kind !== 'expense' || !category.monthlyLimit || category.monthlyLimit <= 0) delete category.monthlyLimit
    else category.monthlyLimit = Math.round(category.monthlyLimit)
    await db.categories.put(category)
    if (previous && previous.kind !== category.kind && !category.parentId) {
      await db.categories.where('parentId').equals(category.id).modify({ kind: category.kind })
    }
    return category
  })
}

/** Supprime des catégories : règles associées supprimées, opérations reclassées automatiquement. */
async function removeCategories(db: FinemixDB, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const set = new Set(ids)
  await db.rules.filter(r => set.has(r.categoryId)).delete()
  await db.transactions.where('categoryId').anyOf(ids).modify((tx) => {
    tx.categorySource = 'default'
  })
  await db.categories.bulkDelete(ids)
}

/** Supprime une catégorie et ses sous-catégories (impossible pour une catégorie système). */
export async function deleteCategory(db: FinemixDB, id: string): Promise<void> {
  await db.transaction('rw', [db.transactions, db.accounts, db.categories, db.rules, db.settings], async () => {
    const category = await db.categories.get(id)
    if (!category) return
    if (category.system || category.accountId) throw new Error('Cette catégorie est gérée automatiquement et ne peut pas être supprimée.')
    const children = await db.categories.where('parentId').equals(id).primaryKeys()
    await removeCategories(db, [id, ...children])
    await recategorize(db)
  })
}
