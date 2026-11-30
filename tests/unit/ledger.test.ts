import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Category, Transaction } from '~/types/finance'
import { accountBalance, accountBalanceAt } from '~/utils/balances'
import { budgetCarryOver, computeBudget, computeMonthlyFlows, periodBalance, type BudgetSummary } from '~/utils/budget'
import { previewRule } from '~/utils/categorize'
import type { FinemixDB } from '~/utils/db'
import { parseStatement } from '~/utils/importers'
import {
  buildRule,
  deleteCategory,
  deleteRule,
  ensureCategories,
  importStatement,
  LABELS_VERSION,
  loadCategorizationContext,
  renormalizeLabels,
  setMerchantName,
  setTransactionName,
  saveCategory,
  saveRule,
  setManualCategory,
  updateAccount
} from '~/utils/ledger'
import { createTestDb, setupDefaultAccounts } from '../helpers'

const LCL = parseStatement(readFileSync(new URL('../fixtures/lcl-courant.sample.csv', import.meta.url), 'utf8'))
const TR = parseStatement(readFileSync(new URL('../fixtures/trade-republic.sample.csv', import.meta.url), 'utf8'))

let db: FinemixDB
let accounts: Record<'lcl' | 'livret' | 'trCash' | 'trPea', string>

async function categoryNamed(name: string, parentName?: string): Promise<Category> {
  const all = await db.categories.toArray()
  const parent = parentName ? all.find(c => c.name === parentName && !c.parentId) : undefined
  const found = all.find(c => c.name === name && (parentName ? c.parentId === parent?.id : true))
  if (!found) throw new Error(`Catégorie introuvable : ${parentName ? `${parentName} / ` : ''}${name}`)
  return found
}

async function lclTx(merchantKey: string, amount: number, bookingDate?: string): Promise<Transaction> {
  const rows = await db.transactions.where('accountId').equals(accounts.lcl).toArray()
  const found = rows.find(t => t.merchantKey === merchantKey && t.amount === amount && (!bookingDate || t.bookingDate === bookingDate))
  if (!found) throw new Error(`Opération LCL introuvable : ${merchantKey} ${amount}`)
  return found
}

async function categoryOf(tx: Transaction): Promise<string> {
  const current = (await db.transactions.get(tx.id))!
  const all = await db.categories.toArray()
  const category = all.find(c => c.id === current.categoryId)!
  const parent = all.find(c => c.id === category.parentId)
  return parent ? `${parent.name} / ${category.name}` : category.name
}

async function importBoth() {
  await importStatement(db, LCL, { accountId: accounts.lcl })
  await importStatement(db, TR, { accountsByRef: { DEFAULT: accounts.trCash, PEA: accounts.trPea } })
}

beforeEach(async () => {
  db = createTestDb()
  await ensureCategories(db)
  await setupDefaultAccounts(db)
  const all = await db.accounts.toArray()
  const id = (name: string) => all.find(a => a.name === name)!.id
  accounts = {
    lcl: id('LCL — Compte courant'),
    livret: id('LCL — Livret A'),
    trCash: id('Trade Republic — Espèces'),
    trPea: id('Trade Republic — PEA')
  }
})

describe('initialisation', () => {
  it('crée les catégories système, les catégories par défaut et les sous-catégories d\'épargne', async () => {
    const all = await db.categories.toArray()
    expect(all.filter(c => c.system)).toHaveLength(9)
    expect(all.some(c => c.name === 'Courses')).toBe(true)
    await expect(categoryNamed('Livret A', 'Épargne')).resolves.toMatchObject({ accountId: accounts.livret })
    await expect(categoryNamed('PEA', 'Retrait d\'épargne')).resolves.toMatchObject({ accountId: accounts.trPea })
    expect(all.some(c => c.accountId === accounts.trCash)).toBe(false) // TR Espèces est dans le budget
  })

  it('crée les catégories système avec un identifiant déterministe (pas de doublon entre appareils synchronisés)', async () => {
    const interest = (await db.categories.toArray()).filter(c => c.system === 'interest')
    expect(interest.map(c => c.id)).toEqual(['system:interest'])
    // Base existante sans la catégorie (mise à jour) : recréée avec le même identifiant.
    await db.categories.delete('system:interest')
    await ensureCategories(db)
    expect((await db.categories.get('system:interest'))?.name).toBe('Intérêts')
  })

  it('est idempotente et ne recrée pas les catégories supprimées', async () => {
    const before = await db.categories.count()
    await ensureCategories(db)
    await setupDefaultAccounts(db)
    expect(await db.categories.count()).toBe(before)

    await deleteCategory(db, (await categoryNamed('Santé')).id)
    await ensureCategories(db)
    expect((await db.categories.toArray()).some(c => c.name === 'Santé')).toBe(false)
  })

  it('retire l\'ancienne catégorie « Virements à mon nom » et rend ses opérations inconnues', async () => {
    const legacy = { id: 'legacy-pending', name: 'Virements à mon nom (à confirmer)', kind: 'transfer', system: 'pending_own_transfer' } as unknown as Category
    await db.categories.add(legacy)
    const base = { accountId: accounts.lcl, hash: 'h', date: '2026-11-02', bookingDate: '2026-11-02', kind: 'transfer', rawLabel: 'VIR', merchantKey: 'VIR', categoryId: legacy.id, categorySource: 'manual' } as const
    await db.transactions.bulkAdd([{ ...base, id: 'out', amount: -1000 }, { ...base, id: 'in', hash: 'h2', amount: 1000 }])
    await db.rules.add({ id: 'r-legacy', match: { type: 'contains', value: 'VIR' }, categoryId: legacy.id, priority: 0, createdAt: '2026-11-01T00:00:00.000Z' } as never)

    await ensureCategories(db)
    expect(await db.categories.get(legacy.id)).toBeUndefined()
    expect(await db.rules.get('r-legacy')).toBeUndefined()
    expect(await categoryOf((await db.transactions.get('out'))!)).toBe('Dépenses inconnues')
    expect(await categoryOf((await db.transactions.get('in'))!)).toBe('Entrées inconnues')
  })
})

describe('import', () => {
  it('importe LCL et TR, puis ignore les doublons à la réimportation', async () => {
    const lcl = await importStatement(db, LCL, { accountId: accounts.lcl })
    const tr = await importStatement(db, TR, { accountsByRef: { DEFAULT: accounts.trCash, PEA: accounts.trPea } })
    expect(lcl).toEqual({ added: 53, duplicates: 0, skipped: 0 })
    expect(tr).toEqual({ added: 13, duplicates: 0, skipped: 0 })

    expect(await importStatement(db, LCL, { accountId: accounts.lcl })).toEqual({ added: 0, duplicates: 53, skipped: 0 })
    expect(await importStatement(db, TR, { accountsByRef: { DEFAULT: accounts.trCash, PEA: accounts.trPea } }))
      .toEqual({ added: 0, duplicates: 13, skipped: 0 })
    expect(await db.transactions.count()).toBe(66)
    // Horodatage d'import (surbrillance des nouvelles opérations).
    expect((await db.transactions.toArray()).every(t => typeof t.importedAt === 'string')).toBe(true)
  })

  it('met à jour le solde LCL et recalcule les soldes Trade Republic', async () => {
    await importBoth()
    const all = await db.accounts.toArray()
    const [transactions, categories] = [await db.transactions.toArray(), await db.categories.toArray()]
    const balanceOf = (id: string) => accountBalance(all.find(a => a.id === id)!, transactions, categories, all)

    expect(balanceOf(accounts.lcl)).toEqual({ amount: 51033, at: '2026-11-22' })
    expect(balanceOf(accounts.trCash).amount).toBe(0)
    expect(balanceOf(accounts.trPea).amount).toBe(0)
  })

  it('n\'écrase pas un solde de relevé plus récent', async () => {
    await importStatement(db, LCL, { accountId: accounts.lcl })
    await db.accounts.update(accounts.lcl, { balance: 99999, balanceAt: '2026-12-31' })
    await importStatement(db, LCL, { accountId: accounts.lcl })
    expect((await db.accounts.get(accounts.lcl))?.balance).toBe(99999)
  })
})

describe('virements d\'épargne (appariement)', () => {
  beforeEach(importBoth)

  it('masque les virements LCL ↔ TR Espèces (deux comptes du budget)', async () => {
    expect(await categoryOf(await lclTx('XXXXX XXXXX XXXXX', -20000))).toBe('Virement interne')
    expect(await categoryOf(await lclTx('XXXXX XXXXX', -20000, '2026-11-05'))).toBe('Virement interne')
    expect(await categoryOf(await lclTx('XXXXX XXXXX', 20000))).toBe('Virement interne')
    expect(await categoryOf(await lclTx('XXXXX XXXXX XXXXX', 2230))).toBe('Virement interne')
  })

  it('classe la jambe Trade Republic en virement interne, le versement PEA en Épargne et les achats en bourse', async () => {
    const tr = await db.transactions.where('accountId').anyOf(accounts.trCash, accounts.trPea).toArray()
    const names = new Map((await db.categories.toArray()).map(c => [c.id, c.name]))
    const byExternal = (id: string) => names.get(tr.find(t => t.externalId === id)!.categoryId)

    expect(byExternal('eabb0094-d707-4833-9c01-c9e6df10608f')).toBe('Virement interne') // +200 depuis LCL
    expect(byExternal('0de3c9a9-0308-466a-900b-87e9b14fefbf')).toBe('PEA') // Versement PEA (sortie) → Épargne / PEA
    expect(byExternal('078a59e0-3975-4c5c-a2ad-a199d637e2e9')).toBe('Virement interne') // Versement PEA (entrée, hors budget)
    expect(byExternal('d5e4212f-318c-4c1d-9819-1b5b4f9ce0a2')).toBe('Opérations de bourse')
    expect(byExternal('763c0508-ebf4-4f27-a70e-30e21ead9a5b')).toBe('Entrées inconnues') // bonus PEA
  })

  it('laisse les virements à mon nom non appariés aux règles', async () => {
    const livretOut = await lclTx('M XXXXX XXXXX', -30000)
    expect(await categoryOf(livretOut)).toBe('Dépenses inconnues')
    // Les virements appariés restent des virements internes.
    expect(await categoryOf(await lclTx('XXXXX XXXXX XXXXX', -20000))).toBe('Virement interne')

    // Règles Livret A : sortie → Épargne / Livret A, retour → Retrait d'épargne / Livret A.
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'out', categoryId: (await categoryNamed('Livret A', 'Épargne')).id })
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'in', categoryId: (await categoryNamed('Livret A', 'Retrait d\'épargne')).id })
    expect(await categoryOf(livretOut)).toBe('Épargne / Livret A')
    expect(await categoryOf(await lclTx('M XXXXX XXXXX', 30000))).toBe('Retrait d\'épargne / Livret A')

    // Solde calculé du Livret A : 1 000 € au 31/10 + 300 € − 300 €.
    await updateAccount(db, accounts.livret, { initialBalance: 100000, initialBalanceDate: '2026-10-31' })
    const livret = (await db.accounts.get(accounts.livret))!
    expect(accountBalance(livret, await db.transactions.toArray(), await db.categories.toArray(), await db.accounts.toArray()))
      .toEqual({ amount: 100000, at: '2026-11-09' })
  })
})

describe('règles d\'épargne et autres banques (régression)', () => {
  beforeEach(importBoth)

  it('n\'applique pas les règles « Livret A » (LCL) aux virements Trade Republic non appariés', async () => {
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'out', categoryId: (await categoryNamed('Livret A', 'Épargne')).id })
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'in', categoryId: (await categoryNamed('Livret A', 'Retrait d\'épargne')).id })

    // Virements TR d'octobre (sans contrepartie LCL importée), clé « M XXXXX XXXXX » comme côté LCL.
    for (const externalId of ['ac57f6d8-a583-4d35-9846-a8c2fd84566a', 'ff3f0fcf-e8a2-45ed-bab5-0745feafac2c']) {
      const tx = (await db.transactions.where('externalId').equals(externalId).first())!
      expect(tx.merchantKey).toBe('M XXXXX XXXXX')
      expect(await categoryOf(tx)).not.toMatch(/Livret A/)
    }

    // Solde initial sans date : seuls les virements LCL comptent (+300 puis −300).
    await updateAccount(db, accounts.livret, { initialBalance: 100000 })
    const livret = (await db.accounts.get(accounts.livret))!
    expect(accountBalance(livret, await db.transactions.toArray(), await db.categories.toArray(), await db.accounts.toArray()).amount).toBe(100000)
  })

  it('applique toujours aux comptes hors budget les règles vers des catégories ordinaires', async () => {
    const rule = await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'in', categoryId: (await categoryNamed('Aide familiale')).id })
    const trIn = (await db.transactions.where('externalId').equals('ac57f6d8-a583-4d35-9846-a8c2fd84566a').first())!
    expect((await db.transactions.get(trIn.id))?.ruleId).toBe(rule.id)
  })
})

describe('règles', () => {
  beforeEach(importBoth)

  it('classe toutes les opérations similaires, passées et futures, quel que soit le montant', async () => {
    const fastFood = await categoryNamed('Restauration rapide', 'Alimentation')
    const kfc = await lclTx('KFC NANTES', -2640)
    const input = { match: { type: 'merchantKey' as const, value: kfc.merchantKey }, direction: 'out' as const, categoryId: fastFood.id }

    const preview = previewRule(buildRule(await db.rules.toArray(), input), await db.transactions.toArray(), await loadCategorizationContext(db))
    expect(preview.matched).toHaveLength(5)
    expect(preview.changedCount).toBe(5)

    await saveRule(db, input, { transactionId: kfc.id })
    const all = await db.transactions.filter(t => t.merchantKey === 'KFC NANTES').toArray()
    expect(all.map(t => t.categoryId)).toEqual(Array(5).fill(fastFood.id))
    expect(new Set(all.map(t => t.amount)).size).toBe(5)

    // « Futures » : une nouvelle opération importée est classée automatiquement.
    const next = { ...LCL, transactions: [{ ...LCL.transactions.find(t => t.merchantKey === 'KFC NANTES')!, hash: 'lcl|nouveau', amount: -999 }] }
    await importStatement(db, next, { accountId: accounts.lcl })
    expect((await db.transactions.where('hash').equals('lcl|nouveau').first())?.categoryId).toBe(fastFood.id)
  })

  it('met à jour la règle équivalente au lieu de la dupliquer', async () => {
    const input = { match: { type: 'merchantKey' as const, value: 'kfc nantes' }, direction: 'out' as const, categoryId: (await categoryNamed('Courses')).id }
    await saveRule(db, input)
    await saveRule(db, { ...input, categoryId: (await categoryNamed('Restauration rapide')).id })
    const rules = await db.rules.toArray()
    expect(rules).toHaveLength(1)
    expect(rules[0]!.match.value).toBe('KFC NANTES')
  })

  it('respecte les exceptions manuelles, et les libère à la suppression de l\'exception', async () => {
    const health = await categoryNamed('Santé')
    const fastFood = await categoryNamed('Restauration rapide')
    const kfc = await lclTx('KFC NANTES', -2640)

    await setManualCategory(db, kfc.id, health.id)
    await saveRule(db, { match: { type: 'merchantKey', value: 'KFC NANTES' }, direction: 'out', categoryId: fastFood.id })
    expect((await db.transactions.get(kfc.id))?.categoryId).toBe(health.id)

    await setManualCategory(db, kfc.id, null)
    expect((await db.transactions.get(kfc.id))).toMatchObject({ categoryId: fastFood.id, categorySource: 'rule' })
  })

  it('reclasse les opérations à la suppression d\'une règle', async () => {
    const rule = await saveRule(db, { match: { type: 'contains', value: 'LECLERC' }, direction: 'out', categoryId: (await categoryNamed('Courses')).id })
    await deleteRule(db, rule.id)
    expect(await categoryOf(await lclTx('LECLERC STATION', -6430))).toBe('Dépenses inconnues')
  })
})

describe('catégories', () => {
  it('limite la profondeur à 2 niveaux et protège les catégories système', async () => {
    const courses = await categoryNamed('Courses')
    await expect(saveCategory(db, { name: 'Bio', kind: 'expense', icon: 'i-lucide-leaf', color: '#22c55e', parentId: courses.id })).rejects.toThrow(/2 niveaux/)

    const unknown = (await db.categories.toArray()).find(c => c.system === 'unknown_expense')!
    await expect(deleteCategory(db, unknown.id)).rejects.toThrow()
    await expect(saveCategory(db, { name: 'X', kind: 'expense', icon: 'i', color: '#000000' }, unknown.id)).rejects.toThrow()
  })

  it('propage le type d\'une catégorie principale à ses sous-catégories', async () => {
    const leisure = await categoryNamed('Loisirs')
    await saveCategory(db, { name: leisure.name, kind: 'income', icon: leisure.icon, color: leisure.color }, leisure.id)
    const children = await db.categories.where('parentId').equals(leisure.id).toArray()
    expect(children.length).toBeGreaterThan(0)
    expect(children.every(c => c.kind === 'income')).toBe(true)
  })

  it('supprime une catégorie avec ses sous-catégories et ses règles, et reclasse les opérations', async () => {
    await importBoth()
    const food = await categoryNamed('Alimentation')
    await saveRule(db, { match: { type: 'contains', value: 'LECLERC' }, direction: 'out', categoryId: (await categoryNamed('Courses')).id })
    await deleteCategory(db, food.id)

    expect(await db.rules.count()).toBe(0)
    expect((await db.categories.toArray()).some(c => c.parentId === food.id)).toBe(false)
    expect(await categoryOf(await lclTx('LECLERC ATLANTIS', -3412))).toBe('Dépenses inconnues')
  })
})

describe('budget (Sankey)', () => {
  beforeEach(importBoth)

  async function november(divisor?: number) {
    return computeBudget({
      transactions: await db.transactions.toArray(),
      accounts: await db.accounts.toArray(),
      categories: await db.categories.toArray(),
      start: '2026-11-01',
      end: '2026-11-30',
      divisor
    })
  }

  it('ne compte que le compte courant et la période (date d\'achat CB)', async () => {
    const summary = await november()
    // 53 opérations LCL moins le Burger King du 30/10 (débité le 02/11) et les
    // 4 virements internes LCL ↔ TR, plus le versement PEA de TR Espèces.
    expect(summary.transactionCount).toBe(49)
  })

  it('conserve les flux : entrées (+ déficit) = sorties (+ non dépensé)', async () => {
    const summary = await november()
    const value = (filter: (l: { source: string, target: string }) => boolean) =>
      summary.links.filter(filter).reduce((s, l) => s + l.value, 0)

    const intoBudget = value(l => l.target === 'budget')
    const outOfBudget = value(l => l.source === 'budget')
    expect(intoBudget).toBeCloseTo(outOfBudget, 6)
    expect(intoBudget).toBeCloseTo(summary.income + summary.deficit, 6)

    // Chaque catégorie racine se répartit exactement entre ses sous-catégories (quand elle en a).
    for (const node of summary.nodes.filter(n => n.depth === 2)) {
      const children = summary.links.filter(l => l.source === node.id)
      if (children.length > 0) expect(children.reduce((s, l) => s + l.value, 0)).toBeLessThanOrEqual(node.value + 1e-6)
    }
  })

  it('avec report : « Reste sur le compte » = report + entrées − sorties, sans changer le taux d\'épargne', async () => {
    const base = await november()
    const withCarry = computeBudget({
      transactions: await db.transactions.toArray(),
      accounts: await db.accounts.toArray(),
      categories: await db.categories.toArray(),
      start: '2026-11-01',
      end: '2026-11-30',
      carryOver: 243
    })
    expect(withCarry.remaining).toBe(Math.max(0, base.unspent - base.deficit + 243))
    expect(withCarry.unspent).toBe(base.unspent)
    expect(withCarry.savingsRate).toBe(base.savingsRate)
    expect(withCarry.nodes.find(n => n.id === 'in:carry')?.value).toBe(243)
    expect(withCarry.nodes.find(n => n.id === 'out:unspent')?.label).toBe('Reste sur le compte')
    // Les flux restent équilibrés.
    const sumLinks = (f: (l: { source: string, target: string }) => boolean) => withCarry.links.filter(f).reduce((s, l) => s + l.value, 0)
    expect(sumLinks(l => l.target === 'budget')).toBeCloseTo(sumLinks(l => l.source === 'budget'), 6)

    // Découvert au début : sortie « Découvert reporté ».
    const overdraft = computeBudget({ transactions: await db.transactions.toArray(), accounts: await db.accounts.toArray(), categories: await db.categories.toArray(), start: '2026-11-01', end: '2026-11-30', carryOver: -500 })
    expect(overdraft.nodes.find(n => n.label === 'Découvert reporté')?.value).toBe(500)
  })

  it('« Déficit » seulement si le report ne couvre pas le dépassement des entrées', () => {
    const summary = (fields: Partial<BudgetSummary>) => ({ savingsTransfers: 0, unspent: 0, deficit: 0, shortfall: 0, ...fields }) as BudgetSummary
    expect(periodBalance(summary({ savingsTransfers: 100, unspent: 50 }))).toEqual({ label: 'Épargne', value: 150, tone: 'saving' })
    expect(periodBalance(summary({ deficit: 141 }))).toEqual({ label: 'Solde du mois', value: -141, tone: 'covered' })
    expect(periodBalance(summary({ deficit: 141, shortfall: 41 }))).toEqual({ label: 'Déficit', value: -41, tone: 'deficit' })
  })

  it('report : solde des comptes du budget la veille du début de période', async () => {
    const data = { transactions: await db.transactions.toArray(), accounts: await db.accounts.toArray(), categories: await db.categories.toArray() }
    const budgetIds = new Set(data.accounts.filter(a => a.includeInBudget).map(a => a.id))
    const expected = data.accounts.filter(a => budgetIds.has(a.id))
      .reduce((sum, a) => sum + accountBalanceAt(a, data.transactions, data.categories, data.accounts, '2026-10-31'), 0)
    expect(budgetCarryOver(data, '2026-11-01')).toBe(expected)
    expect(budgetCarryOver({ ...data, accounts: data.accounts.map(a => ({ ...a, includeInBudget: false })) }, '2026-11-01')).toBeUndefined()
  })

  it('compte le versement PEA en Épargne et masque les allers-retours LCL ↔ TR', async () => {
    const summary = await november()
    expect(summary.savingsTransfers).toBe(17770) // Versement PEA du 16/11
    expect(summary.nodes.find(n => n.label === 'Trade Republic')).toBeUndefined()
    expect(summary.nodes.find(n => n.depth === 0 && n.label === 'Retrait d\'épargne')).toBeUndefined()
    expect(summary.nodes.find(n => n.id === 'out:' + summary.nodes.find(x => x.label === 'Épargne')?.categoryId)).toBeDefined()
  })

  it('compense épargne et retrait d\'un même compte sur la période', async () => {
    // Novembre : −300 € vers le Livret A puis +300 € en retour.
    const livretOut = (await categoryNamed('Livret A', 'Épargne')).id
    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'out', categoryId: livretOut })
    const onlyOut = await november()
    expect(onlyOut.savingsTransfers).toBe(17770 + 30000) // retour non classé : pas de compensation

    await saveRule(db, { match: { type: 'merchantKey', value: 'M XXXXX XXXXX' }, direction: 'in', categoryId: (await categoryNamed('Livret A', 'Retrait d\'épargne')).id })
    const both = await november()
    expect(both.savingsTransfers).toBe(17770) // seul le versement PEA reste
    expect(both.nodes.find(n => n.label === 'Livret A')).toBeUndefined()
    expect(both.nodes.find(n => n.label === 'Retrait d\'épargne')).toBeUndefined()
  })

  it('affiche un déficit quand les sorties dépassent les entrées', async () => {
    const summary = await november()
    const totalIn = summary.income
    const totalOut = summary.expenses + summary.savingsTransfers
    expect(summary.deficit).toBe(Math.max(0, totalOut - totalIn))
    expect(summary.unspent).toBe(Math.max(0, totalIn - totalOut))
    expect(summary.deficit === 0 || summary.unspent === 0).toBe(true)
  })

  it('divise tous les montants en mode moyenne', async () => {
    const total = await november()
    const average = await november(3)
    expect(average.income).toBeCloseTo(total.income / 3, 6)
    expect(average.links.map(l => l.value)).toEqual(total.links.map(l => l.value / 3))
  })

  it('calcule les flux mensuels', async () => {
    const flows = computeMonthlyFlows(['2026-10', '2026-11'], {
      transactions: await db.transactions.toArray(),
      accounts: await db.accounts.toArray(),
      categories: await db.categories.toArray()
    })
    // Octobre : 27,80 € de CB LCL ; côté TR Espèces, +90 € et −3,42 € sans contrepartie
    // LCL dans l'échantillon (donc inconnus), et 86,58 € versés sur le PEA (Épargne).
    expect(flows[0]).toEqual({ month: '2026-10', income: 9000, expenses: 3122, savings: 8658 })
    expect(flows[1]!.month).toBe('2026-11')
  })
})

describe('mise à jour des noms simplifiés', () => {
  it('recalcule une fois les noms des opérations LCL et reporte les règles', async () => {
    const old = 'CARTE CB FEU VERT 23 11 26 CBLM XXXXX'
    await db.transactions.add({
      id: 'eb1', accountId: accounts.lcl, hash: 'eb|2026-11-24|-5256|x|1', date: '2026-11-23', bookingDate: '2026-11-24', amount: -5256,
      kind: 'card', rawLabel: 'CARTE 1234567 CB FEU VERT 23/11/26 CBLM XXXXX', merchantKey: old, categoryId: '', categorySource: 'default'
    })
    const rule = await saveRule(db, { match: { type: 'merchantKey', value: old }, direction: 'out', categoryId: (await categoryNamed('Courses')).id })

    expect(await renormalizeLabels(db)).toBe(1)
    expect((await db.transactions.get('eb1'))?.merchantKey).toBe('FEU VERT')
    expect((await db.rules.get(rule.id))?.match.value).toBe('FEU VERT')
    expect(await categoryOf((await db.transactions.get('eb1'))!)).toBe('Alimentation / Courses')
    // Une seule fois par version.
    await db.transactions.update('eb1', { merchantKey: old })
    expect(await renormalizeLabels(db)).toBe(0)
    expect(LABELS_VERSION).toBe(2)
  })
})

describe('noms affichés', () => {
  it('nomme un marchand ou une seule opération, et rétablit le nom d\'origine', async () => {
    const { displayLabel } = await import('~/utils/labels')
    const { getSetting, SettingKey } = await import('~/utils/settings')
    const tx = { id: 'n1', accountId: accounts.lcl, hash: 'lcl|n1|1', date: '2026-11-09', bookingDate: '2026-11-09', amount: -350, kind: 'card', rawLabel: 'CB MAG0042 09/11/26', merchantKey: 'MAG0042', categoryId: '', categorySource: 'default' } as const
    await db.transactions.add({ ...tx })
    const names = async () => await getSetting<Record<string, string>>(db, SettingKey.MerchantNames) ?? {}

    await setMerchantName(db, 'MAG0042', '  Boulangerie  ')
    expect(displayLabel((await db.transactions.get('n1'))!, await names())).toBe('Boulangerie')
    await setTransactionName(db, 'n1', 'Gâteau d\'anniversaire')
    expect(displayLabel((await db.transactions.get('n1'))!, await names())).toBe('Gâteau d\'anniversaire')
    await setTransactionName(db, 'n1', '')
    await setMerchantName(db, 'MAG0042', '')
    expect(displayLabel((await db.transactions.get('n1'))!, await names())).toBe('MAG0042')
    expect(await names()).toEqual({})
  })
})
