<script setup lang="ts">
import { budgetCarryOver, computeBudget, computeMonthlyFlows, periodBalance, type BudgetMode, type BudgetNode } from '~/utils/budget'
import { addMonths, type PeriodPreset } from '~/utils/dates'
import { systemCategoryIds } from '~/utils/categories'
import { computeLimits } from '~/utils/limits'

const { pending, error, accounts, categories, transactions } = useLedger()

const preset = ref<PeriodPreset>('current')
const mode = ref<BudgetMode>('average')

const PRESETS = (Object.keys(PERIOD_LABELS) as PeriodPreset[]).map(value => ({ label: PERIOD_LABELS[value], value }))
const MODES = [
  { label: 'Moyenne mensuelle', value: 'average' },
  { label: 'Total', value: 'total' }
]

const period = computed(() => resolvePeriod(preset.value))
const multiMonth = computed(() => period.value.months.length > 1)
// Moyenne sur les mois de la période couverts par des données (pas sur 12 mois
// si seul un mois a été importé).
const budgetAccountIds = computed(() => accounts.value.filter(a => a.includeInBudget).map(a => a.id))
const firstMonth = computed(() => {
  const ids = new Set(budgetAccountIds.value)
  let first: string | undefined
  for (const t of transactions.value) if (ids.has(t.accountId) && (!first || t.date < first)) first = t.date
  return first ? monthKey(first) : undefined
})
const coveredMonths = computed(() => Math.max(1, period.value.months.filter(m => !firstMonth.value || m >= firstMonth.value).length))
const divisor = computed(() => multiMonth.value && mode.value === 'average' ? coveredMonths.value : 1)

const hasBudgetAccount = computed(() => accounts.value.some(a => a.includeInBudget))

/** Nœud racine de l'épargne dans le flux (affiché après les dépenses sur téléphone). */
const savingsNodeId = computed(() => {
  const id = systemCategoryIds(categories.value).savings
  return id ? `out:${id}` : 'out:savings'
})

const ledgerData = computed(() => ({ transactions: transactions.value, accounts: accounts.value, categories: categories.value }))

const summary = computed(() => computeBudget({
  ...ledgerData.value,
  start: period.value.start,
  end: period.value.end,
  divisor: divisor.value,
  // Report : solde du début de période (pas en mode moyenne).
  ...(divisor.value === 1 ? { carryOver: budgetCarryOver(ledgerData.value, period.value.start) } : {})
}))

// Évolution : au moins 6 mois, jusqu'au mois en cours.
const flows = computed(() => {
  const count = Math.max(6, period.value.months.length)
  const last = period.value.months.at(-1)!
  const months = Array.from({ length: count }, (_, i) => addMonths(last, i - count + 1))
  return computeMonthlyFlows(months, { transactions: transactions.value, accounts: accounts.value, categories: categories.value })
})

const unknownExpenseId = computed(() => categories.value.find(c => c.system === 'unknown_expense')?.id)
const unknownExpenses = computed(() => summary.value.nodes.find(n => n.id === `out:${unknownExpenseId.value}`)?.value ?? 0)

const suffix = computed(() => divisor.value > 1 ? ' / mois' : '')

/** Plafonds sur la période (moyenne mensuelle sur les mois couverts si plusieurs mois). */
const limits = computed(() => computeLimits({
  transactions: transactions.value,
  accounts: accounts.value,
  categories: categories.value,
  start: period.value.start,
  end: period.value.end,
  months: multiMonth.value ? coveredMonths.value : 1
}))
const limitRatios = computed(() => new Map(limits.value.map(l => [l.category.id, l.ratio])))
const balance = computed(() => periodBalance(summary.value))
const TONE_COLORS = { saving: 'text-primary', covered: 'text-warning', deficit: 'text-error' } as const
const kpis = computed<{ label: string, value: string, icon: string, color: string, hint?: string }[]>(() => [
  { label: 'Entrées', value: formatCents(Math.round(summary.value.income)) + suffix.value, icon: 'i-lucide-arrow-down-left', color: 'text-success' },
  { label: 'Dépenses', value: formatCents(Math.round(summary.value.expenses)) + suffix.value, icon: 'i-lucide-arrow-up-right', color: 'text-warning' },
  {
    label: balance.value.label,
    value: formatCents(Math.round(balance.value.value)) + suffix.value,
    hint: balance.value.tone === 'covered' ? 'couvert par le report' : undefined,
    icon: 'i-lucide-piggy-bank',
    color: TONE_COLORS[balance.value.tone]
  },
  {
    label: 'Taux d\'épargne',
    value: summary.value.savingsRate === null ? '—' : `${Math.round(summary.value.savingsRate * 100)} %`,
    icon: 'i-lucide-percent',
    color: 'text-info'
  }
])

function openTransactions(categoryId?: string) {
  const account = budgetAccountIds.value.length === 1 ? { account: budgetAccountIds.value[0] } : {}
  navigateTo({ path: '/transactions', query: { ...(categoryId ? { category: categoryId } : {}), ...account, from: period.value.start, to: period.value.end } })
}

function onSelect(node: BudgetNode) {
  openTransactions(node.categoryId)
}
</script>

<template>
  <AppPanel
    id="budget"
    title="Budget"
  >
    <template #actions>
      <BankSyncButton />
    </template>
    <UAlert
      v-if="error"
      icon="i-lucide-triangle-alert"
      color="error"
      variant="subtle"
      title="Impossible d'accéder aux données locales"
    />

    <UEmpty
      v-else-if="!pending && (!hasBudgetAccount || transactions.length === 0)"
      icon="i-lucide-wallet"
      title="Pas encore de budget"
      description="Importez les relevés de votre compte courant LCL : vos entrées, dépenses et votre épargne s'afficheront ici."
      :actions="[{ label: 'Importer un relevé', icon: 'i-lucide-file-up', to: '/transactions' }]"
    />

    <div
      v-else
      class="space-y-6"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 max-w-full space-y-1">
          <div class="overflow-x-auto">
            <UTabs
              v-model="preset"
              :items="PRESETS"
              :content="false"
              size="sm"
              class="w-max"
            />
          </div>
          <p class="text-xs text-muted">
            Du {{ formatDate(period.start) }} au {{ formatDate(period.end) }}
            <template v-if="divisor > 1">
              · moyenne sur {{ divisor }} mois
            </template>
            · compte{{ accounts.filter(a => a.includeInBudget).length > 1 ? 's' : '' }}
            {{ accounts.filter(a => a.includeInBudget).map(a => a.name).join(', ') }}
          </p>
        </div>
        <UTabs
          v-if="multiMonth"
          v-model="mode"
          :items="MODES"
          :content="false"
          size="sm"
          color="neutral"
        />
      </div>

      <div class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <UCard
          v-for="kpi in kpis"
          :key="kpi.label"
        >
          <div class="flex items-center gap-3">
            <UIcon
              :name="kpi.icon"
              class="hidden size-5 shrink-0 sm:block"
              :class="kpi.color"
            />
            <div class="min-w-0">
              <p class="text-sm text-muted">
                {{ kpi.label }}
              </p>
              <p class="truncate text-lg font-semibold text-highlighted tabular-nums sm:text-xl">
                {{ kpi.value }}
              </p>
              <p
                v-if="kpi.hint"
                class="text-xs text-muted"
              >
                {{ kpi.hint }}
              </p>
            </div>
          </div>
        </UCard>
      </div>

      <UAlert
        v-if="unknownExpenses > 0"
        icon="i-lucide-circle-help"
        color="warning"
        variant="subtle"
        :title="`${formatCents(Math.round(unknownExpenses))}${suffix} de dépenses non classées`"
        description="Classez-les une fois : les opérations similaires, passées et futures, suivront automatiquement."
        :actions="[{ label: 'Les classer', color: 'warning', variant: 'solid', onClick: () => openTransactions(unknownExpenseId) }]"
      />

      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Flux du budget
          </h2>
          <p class="text-sm text-muted">
            {{ isMasked() ? 'Masqué en mode discret.' : 'Cliquez sur une catégorie pour voir ses opérations.' }}
          </p>
        </template>
        <!-- Mode discret : flux entièrement flouté et inactif (ni clic ni infobulle). -->
        <div
          v-if="summary.links.length > 0"
          :inert="isMasked()"
          :aria-hidden="isMasked() || undefined"
          :class="isMasked() ? 'pointer-events-none blur-md select-none' : ''"
        >
          <!-- Téléphone : liste des catégories (le Sankey serait illisible à cette largeur). -->
          <BudgetBreakdown
            class="sm:hidden"
            :summary="summary"
            :savings-node-id="savingsNodeId"
            :limits="limitRatios"
            @select="onSelect"
          />
          <BudgetSankey
            class="hidden sm:block"
            :nodes="summary.nodes"
            :links="summary.links"
            :limits="limitRatios"
            @select="onSelect"
          />
        </div>
        <p
          v-else
          class="py-10 text-center text-sm text-muted"
        >
          Aucune opération sur cette période.
        </p>
      </UCard>

      <UCard v-if="limits.length">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Plafonds
          </h2>
          <p
            v-if="multiMonth"
            class="text-sm text-muted"
          >
            Moyenne mensuelle sur {{ coveredMonths }} mois, comparée au plafond mensuel.
          </p>
        </template>
        <GoalsLimitGauges
          :usages="limits"
          :average="multiMonth"
        />
      </UCard>

      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Évolution mensuelle
          </h2>
        </template>
        <BudgetFlowsChart :flows="flows" />
      </UCard>
    </div>
  </AppPanel>
</template>
