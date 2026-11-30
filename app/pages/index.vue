<script setup lang="ts">
import { budgetCarryOver, computeBudget, periodBalance } from '~/utils/budget'

const { ready, error, accounts, transactions, categories, wealth, history, emergency, savingsGoals, monthLimits } = useGoals()

const isEmpty = computed(() => ready.value && accounts.value.length === 0 && transactions.value.length === 0)

const month = toIsoDate(new Date()).slice(0, 7)
const budget = computed(() => computeBudget({
  transactions: transactions.value,
  accounts: accounts.value,
  categories: categories.value,
  start: `${month}-01`,
  end: lastDayOfMonth(month),
  carryOver: budgetCarryOver({ transactions: transactions.value, accounts: accounts.value, categories: categories.value }, `${month}-01`)
}))
const balance = computed(() => periodBalance(budget.value))
const TONE_COLORS = { saving: 'text-primary', covered: 'text-warning', deficit: 'text-error' } as const

/** Dépenses du mois précédent arrêtées au même jour, pour une comparaison à période égale. */
const previousExpenses = computed(() => {
  const previous = addMonths(month, -1)
  const day = toIsoDate(new Date()).slice(8, 10)
  const end = `${previous}-${day}` < lastDayOfMonth(previous) ? `${previous}-${day}` : lastDayOfMonth(previous)
  return computeBudget({ transactions: transactions.value, accounts: accounts.value, categories: categories.value, start: `${previous}-01`, end }).expenses
})
const expensesDelta = computed(() => budget.value.expenses - previousExpenses.value)

/** Les 5 plus grosses catégories de dépenses du mois (barres proportionnelles). */
const topExpenses = computed(() => {
  const kinds = new Map(categories.value.map(c => [c.id, c.kind]))
  const rows = budget.value.nodes
    .filter(n => n.depth === 2 && n.categoryId && kinds.get(n.categoryId) === 'expense' && n.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 5)
  const max = rows[0]?.value ?? 1
  return rows.map(n => ({ ...n, share: n.value / max }))
})

/** Variation du patrimoine depuis la fin du mois précédent (courbe reconstituée). */
const wealthChange = computed(() => {
  const points = history.value
  if (points.length < 2) return null
  return points.at(-1)!.total - points.at(-2)!.total
})

const alerts = computed(() => monthLimits.value.filter(l => l.level !== 'ok'))
const goals = computed(() => [...(emergency.value ? [emergency.value] : []), ...savingsGoals.value].slice(0, 4))
</script>

<template>
  <AppPanel
    id="dashboard"
    title="Tableau de bord"
  >
    <UAlert
      v-if="error"
      icon="i-lucide-triangle-alert"
      color="error"
      variant="subtle"
      title="Impossible d'accéder aux données locales"
      description="Le stockage du navigateur est indisponible (navigation privée ou stockage désactivé ?)."
    />

    <UEmpty
      v-else-if="isEmpty"
      icon="i-lucide-sprout"
      title="Bienvenue sur Finemix"
      description="Vos données financières restent sur cet appareil. Commencez par importer un relevé LCL ou un export Trade Republic."
      :actions="[
        { label: 'Importer un relevé', icon: 'i-lucide-file-up', to: '/transactions' },
        { label: 'Restaurer une sauvegarde', icon: 'i-lucide-upload', to: '/parametres', color: 'neutral', variant: 'subtle' }
      ]"
    />

    <div
      v-else-if="ready"
      class="grid gap-4 lg:grid-cols-2"
    >
      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              Patrimoine net
            </h2>
            <ULink
              to="/patrimoine"
              class="text-sm"
            >
              Détail
            </ULink>
          </div>
        </template>
        <p class="text-3xl font-semibold tabular-nums text-highlighted">
          {{ formatCents(Math.round(wealth.total)) }}
        </p>
        <p
          v-if="wealthChange !== null"
          class="mt-1 text-sm tabular-nums"
          :class="wealthChange >= 0 ? 'text-success' : 'text-error'"
        >
          {{ wealthChange >= 0 ? '+' : '' }}{{ formatCents(Math.round(wealthChange)) }} depuis la fin du mois dernier
        </p>
        <PatrimoineAllocationBar
          class="mt-4"
          :slices="wealth.allocation"
        />
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              Budget du mois
            </h2>
            <ULink
              to="/budget"
              class="text-sm"
            >
              Détail
            </ULink>
          </div>
        </template>
        <dl class="grid grid-cols-3 gap-3 text-center">
          <div>
            <dt class="text-xs text-muted">
              Entrées
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-success">
              {{ formatCents(Math.round(budget.income)) }}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted">
              Dépenses
            </dt>
            <dd class="text-lg font-semibold tabular-nums text-warning">
              {{ formatCents(Math.round(budget.expenses)) }}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted">
              {{ balance.label }}
            </dt>
            <dd
              class="text-lg font-semibold tabular-nums"
              :class="TONE_COLORS[balance.tone]"
            >
              {{ formatCents(Math.round(balance.value)) }}
            </dd>
            <dd
              v-if="balance.tone === 'covered'"
              class="text-xs text-muted"
            >
              couvert par le report
            </dd>
          </div>
        </dl>

        <div
          v-if="budget.transactionCount > 0"
          class="mt-5 space-y-4"
        >
          <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
            <span class="text-muted">
              Taux d'épargne
              <strong class="tabular-nums text-default">{{ formatRate(budget.savingsRate) }}</strong>
            </span>
            <span
              class="text-muted"
              title="Dépenses du mois précédent, arrêtées au même jour du mois."
            >
              Dépenses vs mois dernier
              <strong
                class="tabular-nums"
                :class="expensesDelta > 0 ? 'text-warning' : 'text-success'"
              >{{ expensesDelta > 0 ? '+' : '' }}{{ formatCents(Math.round(expensesDelta)) }}</strong>
            </span>
          </div>

          <ul
            v-if="topExpenses.length"
            class="space-y-2"
          >
            <li
              v-for="row in topExpenses"
              :key="row.id"
              class="text-sm"
            >
              <div class="flex justify-between gap-2">
                <span class="truncate text-default">{{ row.label }}</span>
                <span class="tabular-nums text-muted">{{ formatCents(Math.round(row.value)) }}</span>
              </div>
              <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
                <div
                  class="h-full rounded-full"
                  :style="{ width: `${Math.max(2, row.share * 100)}%`, backgroundColor: row.color }"
                />
              </div>
            </li>
          </ul>
        </div>
        <p
          v-else
          class="mt-5 text-center text-sm text-muted"
        >
          Aucune opération ce mois-ci.
        </p>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              Plafonds en alerte
            </h2>
            <ULink
              to="/objectifs"
              class="text-sm"
            >
              Tous les plafonds
            </ULink>
          </div>
        </template>
        <GoalsLimitGauges
          v-if="alerts.length"
          :usages="alerts"
        />
        <p
          v-else
          class="text-sm text-muted"
        >
          {{ monthLimits.length ? 'Aucun plafond à plus de 80 % ce mois-ci.' : 'Aucun plafond défini (Paramètres → Catégories).' }}
        </p>
      </UCard>

      <UCard>
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              Objectifs
            </h2>
            <ULink
              to="/objectifs"
              class="text-sm"
            >
              Tous les objectifs
            </ULink>
          </div>
        </template>
        <ul
          v-if="goals.length"
          class="space-y-3"
        >
          <li
            v-for="item in goals"
            :key="item.goal.id"
            class="space-y-1"
          >
            <div class="flex items-center gap-2 text-sm">
              <UIcon
                :name="item.goal.icon"
                class="size-4 shrink-0"
                :style="{ color: item.goal.color }"
              />
              <span class="min-w-0 flex-1 truncate text-default">{{ item.goal.name }}</span>
              <span class="tabular-nums text-muted">{{ formatCents(Math.round(item.progress.current)) }}{{ item.progress.status === 'no_data' ? ' · cible à calculer' : ` sur ${formatCents(Math.round(item.progress.target))}` }}</span>
            </div>
            <UProgress
              :model-value="item.progress.ratio * 100"
              :color="item.progress.status === 'reached' ? 'success' : 'primary'"
              size="sm"
            />
          </li>
        </ul>
        <p
          v-else
          class="text-sm text-muted"
        >
          Aucun objectif pour l'instant.
        </p>
      </UCard>
    </div>
  </AppPanel>
</template>
