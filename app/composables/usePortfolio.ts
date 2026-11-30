import type { Holding, Operation, PriceQuote } from '~/types/finance'
import { eventsFromOperations, isQuotable, valuationPrices } from '~/utils/holdings'
import { computePositions, tradeEventsFromTransactions } from '~/utils/portfolio'
import { latestPrices, refreshQuotes, type ManualPrices, type QuoteSources, type RefreshResult } from '~/utils/quotes'
import { computePerformances, computeWealth } from '~/utils/wealth'
import { computeWealthHistory } from '~/utils/wealthHistory'

/**
 * Patrimoine réactif : positions (à partir des opérations importées), cours
 * en cache, valeur et performance des comptes.
 */
export function usePortfolio() {
  const ledger = useLedger()
  const { db, accounts, transactions, categories } = ledger

  const { data: market, pending: marketPending } = useLiveQuery(async () => {
    const [quotes, sources, manual, holdings, operations] = await Promise.all([
      db.priceQuotes.toArray(),
      getSetting<QuoteSources>(db, SettingKey.QuoteSources),
      getSetting<ManualPrices>(db, SettingKey.ManualPrices),
      db.holdings.toArray(),
      db.operations.toArray()
    ])
    return { quotes, sources: sources ?? {}, manual: manual ?? {}, holdings, operations }
  })

  const quotes = computed<PriceQuote[]>(() => market.value?.quotes ?? [])
  const sources = computed<QuoteSources>(() => market.value?.sources ?? {})
  const holdings = computed<Holding[]>(() => market.value?.holdings ?? [])
  const operations = computed<Operation[]>(() => market.value?.operations ?? [])

  const events = computed(() => [...tradeEventsFromTransactions(transactions.value), ...eventsFromOperations(holdings.value, operations.value)])

  /** Cours saisis à la main et valorisations des placements manuels (la plus récente l'emporte). */
  const manual = computed<ManualPrices>(() => {
    const quantities = new Map(computePositions(events.value).map(p => [p.key, p.quantity]))
    const merged: ManualPrices = { ...(market.value?.manual ?? {}) }
    for (const [key, price] of Object.entries(valuationPrices(holdings.value, operations.value, quantities))) {
      const current = merged[key]
      if (!current || price.date >= current.date) merged[key] = price
    }
    return merged
  })

  const prices = computed(() => latestPrices(quotes.value, sources.value, manual.value))
  // Date du jour réactive : « Actualiser » la remet à jour sur une page restée ouverte.
  const today = ref(toIsoDate(new Date()))
  function refreshToday() {
    today.value = toIsoDate(new Date())
  }
  const positions = computed(() => computePositions(events.value, new Map([...prices.value].map(([key, p]) => [key, p.price])), today.value))
  const wealth = computed(() => computeWealth({ accounts: accounts.value, transactions: transactions.value, categories: categories.value, positions: positions.value }))

  /** Performance des comptes qui détiennent ou ont détenu des titres, et du portefeuille global. */
  const performance = computed(() => computePerformances(wealth.value, transactions.value, events.value, positions.value, today.value))
  const performances = computed(() => performance.value.accounts)
  const globalPerformance = computed(() => performance.value.global)

  /** Données comptables et de marché chargées. */
  const ready = computed(() => !ledger.pending.value && !marketPending.value)
  /** Cours saisis dans la fenêtre « Saisir un cours » (hors valorisations de placements). */
  const manualSettings = computed<ManualPrices>(() => market.value?.manual ?? {})

  const history = computed(() => computeWealthHistory({
    accounts: accounts.value,
    transactions: transactions.value,
    categories: categories.value,
    events: events.value,
    quotes: quotes.value,
    sources: sources.value,
    manual: manual.value,
    today: today.value
  }))

  const refreshing = ref(false)

  /** Met à jour les cours des titres détenus (au plus une fois par heure, sauf `force`). */
  async function refresh(force = false): Promise<RefreshResult | undefined> {
    const held = positions.value.filter(p => p.quantity > 0 && isQuotable(p.key))
    if (refreshing.value || held.length === 0) return undefined
    refreshing.value = true
    try {
      const firstDates = new Map<string, string>()
      for (const p of held) {
        const current = firstDates.get(p.key)
        if (!current || p.firstDate < current) firstDates.set(p.key, p.firstDate)
      }
      return await refreshQuotes(db, [...firstDates].map(([key, firstDate]) => ({ key, firstDate })), { force })
    } finally {
      refreshing.value = false
    }
  }

  return { ...ledger, today, refreshToday, ready, quotes, sources, holdings, operations, prices, manualSettings, positions, wealth, performances, globalPerformance, history, refresh, refreshing }
}
