import type { Account, Category, Rule, Transaction } from '~/types/finance'
import { displayLabel, type MerchantNames } from '~/utils/labels'
import { getSetting, SettingKey } from '~/utils/settings'

/**
 * Données comptables locales, réactives (mises à jour à chaque écriture en base).
 * Les tableaux sont vides tant que la première lecture n'est pas terminée
 * (`pending`).
 */
export function useLedger() {
  const db = getDb()

  const { data, pending, error } = useLiveQuery(async () => {
    const [accounts, categories, rules, transactions, merchantNames] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.rules.toArray(),
      db.transactions.toArray(),
      getSetting<MerchantNames>(db, SettingKey.MerchantNames)
    ])
    return { accounts, categories, rules, transactions, merchantNames: merchantNames ?? {} }
  })

  const accounts = computed<Account[]>(() => data.value?.accounts ?? [])
  const categories = computed<Category[]>(() => data.value?.categories ?? [])
  const rules = computed<Rule[]>(() => data.value?.rules ?? [])
  const transactions = computed<Transaction[]>(() => data.value?.transactions ?? [])

  const merchantNames = computed<MerchantNames>(() => data.value?.merchantNames ?? {})
  /** Nom affiché d'une opération (nom choisi, sinon nom simplifié). */
  const nameOf = (tx: Transaction) => displayLabel(tx, merchantNames.value)

  const accountsById = computed(() => new Map(accounts.value.map(a => [a.id, a])))
  const categoriesById = computed(() => new Map(categories.value.map(c => [c.id, c])))

  return { db, pending, error, accounts, categories, rules, transactions, merchantNames, nameOf, accountsById, categoriesById }
}
