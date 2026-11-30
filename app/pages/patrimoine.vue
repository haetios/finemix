<script setup lang="ts">
import type { Holding } from '~/types/finance'
import { holdingKey } from '~/utils/holdings'
import type { Position } from '~/utils/portfolio'

const { pending, ready, wealth, performances, globalPerformance, prices, manualSettings, sources, holdings, operations, history, refresh, refreshing } = usePortfolio()
const toast = useToast()

const heldPositions = computed(() => wealth.value.accounts.flatMap(w => w.positions))
const isEmpty = computed(() => !pending.value && wealth.value.accounts.length === 0)

/** Deux références différentes : l'écart entre les deux gains vient des bonus et revenus déjà réinvestis. */
const ACCOUNT_GAIN_HELP = 'Gain du compte = valeur − apports (l\'argent que vous avez versé). Un bonus ou un revenu reçu sur le compte compte comme un gain, même s\'il a servi à acheter des parts.'
const POSITION_GAIN_HELP = 'Gain de la position = valeur − prix payé pour les parts (frais compris), plus ventes et dividendes. Un achat payé avec un bonus fait partie du prix : l\'écart avec le gain du compte vient de là.'

const ANNUALIZED_HELP = 'Taux de rendement interne (XIRR) de vos versements, affiché après un an d\'historique : annualiser une période plus courte exagère le rendement.'

const kpis = computed(() => {
  const g = globalPerformance.value
  return [
    { label: 'Patrimoine net', value: formatCents(Math.round(wealth.value.total)), icon: 'i-lucide-landmark', color: 'text-primary' },
    { label: 'Investi (apports nets)', value: g ? formatCents(Math.round(g.netContributions)) : '—', icon: 'i-lucide-hand-coins', color: 'text-info' },
    {
      label: 'Plus-value',
      value: g?.gain === null || !g ? '—' : `${formatCents(Math.round(g.gain))} (${formatRate(g.totalReturn)})`,
      icon: 'i-lucide-trending-up',
      color: (g?.gain ?? 0) >= 0 ? 'text-success' : 'text-error'
    },
    { label: 'Rendement annualisé', value: formatRate(g?.annualizedReturn), icon: 'i-lucide-percent', color: 'text-highlighted', help: ANNUALIZED_HELP }
  ]
})

async function onRefresh(force: boolean) {
  const result = await refresh(force)
  if (!force || !result) return
  if (result.failed.length > 0) {
    toast.add({ title: 'Cours partiellement mis à jour', description: `Aucun cours en EUR pour : ${result.failed.join(', ')}. Saisissez-le à la main.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
  } else {
    toast.add({ title: 'Cours mis à jour', color: 'success', icon: 'i-lucide-refresh-cw' })
  }
}

// Une seule actualisation à l'ouverture, une fois opérations et placements chargés.
let refreshedOnOpen = false
watch(ready, (isReady) => {
  if (!isReady || refreshedOnOpen) return
  refreshedOnOpen = true
  onRefresh(false).catch(() => {})
}, { immediate: true })

const priceOpen = ref(false)
const pricing = ref<Position>()
const discreet = useDiscreet()
function editPrice(position: Position) {
  if (discreet.blocked()) return
  pricing.value = position
  priceOpen.value = true
}
/** Cours saisi dans cette fenêtre (les valorisations de placements se gèrent dans leurs opérations). */
const manualCurrent = computed(() => (pricing.value ? manualSettings.value[pricing.value.key] : undefined))

/** Placement saisi à la main correspondant à une position. */
const holdingFor = (position: Position) => holdings.value.find(h => h.accountId === position.accountId && holdingKey(h) === position.key)

const holdingOpen = ref(false)
const managed = ref<Holding>()
function openHolding(holding?: Holding) {
  if (discreet.blocked()) return
  managed.value = holding
  holdingOpen.value = true
}
const managedOperations = computed(() => managed.value ? operations.value.filter(o => o.holdingId === managed.value!.id) : [])
// Placement supprimé depuis la fenêtre : on la referme proprement.
watch(holdings, (list) => {
  if (managed.value && !list.some(h => h.id === managed.value!.id)) managed.value = undefined
})

function gainColor(value: number | null) {
  if (value === null || value === 0) return 'text-muted'
  return value > 0 ? 'text-success' : 'text-error'
}
</script>

<template>
  <AppPanel
    id="patrimoine"
    title="Patrimoine"
  >
    <template #actions>
      <UButton
        v-if="!isEmpty"
        icon="i-lucide-plus"
        color="neutral"
        variant="ghost"
        aria-label="Ajouter un placement"
        @click="openHolding()"
      >
        <span class="hidden sm:inline">Ajouter un placement</span>
      </UButton>
      <UButton
        v-if="heldPositions.length > 0"
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="outline"
        aria-label="Actualiser les cours"
        :loading="refreshing"
        @click="onRefresh(true)"
      >
        <span class="hidden sm:inline">Actualiser les cours</span>
      </UButton>
    </template>

    <UEmpty
      v-if="isEmpty"
      icon="i-lucide-landmark"
      title="Aucun compte"
      description="Créez vos comptes et importez vos relevés (LCL, Trade Republic) pour suivre votre patrimoine."
      :actions="[{ label: 'Paramètres', icon: 'i-lucide-settings', to: '/parametres' }]"
    />

    <div
      v-else-if="!pending"
      class="space-y-6"
    >
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <UCard
          v-for="kpi in kpis"
          :key="kpi.label"
        >
          <div class="flex items-center gap-3">
            <UIcon
              :name="kpi.icon"
              class="size-5 shrink-0"
              :class="kpi.color"
            />
            <div class="min-w-0">
              <p
                class="text-sm text-muted"
                :title="kpi.help"
              >
                {{ kpi.label }}
              </p>
              <p class="truncate text-xl font-semibold text-highlighted tabular-nums">
                {{ kpi.value }}
              </p>
            </div>
          </div>
        </UCard>
      </div>

      <UAlert
        v-if="wealth.missingPrices"
        icon="i-lucide-circle-help"
        color="warning"
        variant="subtle"
        title="Cours manquant"
        description="Un titre n'a pas encore de cours : il est compté à son prix de revient. Actualisez les cours ou saisissez-le à la main."
      />

      <UCard v-if="history.length > 1">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Évolution
          </h2>
          <p class="text-sm text-muted">
            Fin de chaque mois, reconstituée à partir de vos opérations et des cours passés.
          </p>
        </template>
        <PatrimoineWealthChart :points="history" />
      </UCard>

      <UCard v-if="history.length > 1 && history.some(p => p.invested > 0)">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Placements : investi et valeur
          </h2>
          <p class="text-sm text-muted">
            L'écart entre la valeur et le montant investi est votre plus-value latente.
          </p>
        </template>
        <PatrimoineInvestedChart :points="history" />
      </UCard>

      <div class="grid gap-6 lg:grid-cols-2">
        <UCard>
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Répartition
            </h2>
          </template>
          <PatrimoineAllocationBar :slices="wealth.allocation" />
        </UCard>

        <UCard>
          <template #header>
            <h2 class="font-semibold text-highlighted">
              Comptes
            </h2>
          </template>
          <ul class="divide-y divide-default text-sm">
            <li
              v-for="w in wealth.accounts"
              :key="w.account.id"
              class="flex items-center gap-3 py-2 first:pt-0 last:pb-0"
            >
              <span class="min-w-0 flex-1 truncate text-default">{{ w.account.name }}</span>
              <span class="w-28 text-right font-medium tabular-nums text-highlighted">
                {{ formatCents(Math.round(w.total ?? w.cash + w.securitiesCost)) }}
              </span>
            </li>
          </ul>
        </UCard>
      </div>

      <UCard
        v-for="{ account, allPositions: positions, performance } in performances"
        :key="account.id"
      >
        <template #header>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              {{ account.name }}
            </h2>
            <p class="text-sm text-muted">
              Apports {{ formatCents(Math.round(performance.netContributions)) }}
              · valeur {{ performance.value === null ? '—' : formatCents(Math.round(performance.value)) }}
              · <span
                class="cursor-help underline decoration-dotted underline-offset-2"
                :class="gainColor(performance.gain)"
                :title="ACCOUNT_GAIN_HELP"
              >{{ performance.gain === null ? '—' : formatCents(Math.round(performance.gain)) }} ({{ formatRate(performance.totalReturn) }})</span>
              · annualisé&nbsp;<span
                :class="gainColor(performance.annualizedReturn)"
                :title="ANNUALIZED_HELP"
              >{{ formatRate(performance.annualizedReturn) }}</span>
            </p>
          </div>
        </template>

        <div class="overflow-x-auto">
          <table class="w-full min-w-180 text-sm">
            <thead class="text-left text-xs text-muted">
              <tr>
                <th class="pb-2 font-medium">
                  Titre
                </th>
                <th class="pb-2 text-right font-medium">
                  Parts
                </th>
                <th class="pb-2 text-right font-medium">
                  PRU
                </th>
                <th class="pb-2 text-right font-medium">
                  Investi
                </th>
                <th class="pb-2 text-right font-medium">
                  Cours
                </th>
                <th class="pb-2 text-right font-medium">
                  Valeur
                </th>
                <th
                  class="pb-2 text-right font-medium"
                  :title="POSITION_GAIN_HELP"
                >
                  <span class="cursor-help underline decoration-dotted underline-offset-2">Gain</span>
                </th>
                <th
                  class="pb-2 text-right font-medium"
                  :title="ANNUALIZED_HELP"
                >
                  Annualisé
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr
                v-for="position in positions"
                :key="position.key"
                :class="position.quantity === 0 ? 'opacity-60' : undefined"
              >
                <td class="py-2 pr-3">
                  <p class="font-medium text-highlighted">
                    {{ position.name }}
                    <UBadge
                      v-if="position.quantity === 0"
                      label="Soldée"
                      color="neutral"
                      variant="subtle"
                      size="sm"
                    />
                  </p>
                  <p class="text-xs text-muted">
                    <template v-if="!position.key.startsWith('manual:')">
                      {{ position.key }}
                    </template>
                    <template v-if="sources[position.key]?.symbol">
                      · {{ sources[position.key]?.symbol }}
                    </template>
                    <UButton
                      v-if="holdingFor(position)"
                      label="Opérations"
                      icon="i-lucide-list"
                      color="neutral"
                      variant="link"
                      size="xs"
                      class="p-0"
                      @click="openHolding(holdingFor(position))"
                    />
                  </p>
                </td>
                <td class="py-2 text-right tabular-nums">
                  {{ formatQuantity(position.quantity) }}
                </td>
                <td class="py-2 text-right tabular-nums">
                  {{ position.averagePrice === null ? '—' : formatUnitPrice(position.averagePrice) }}
                </td>
                <td class="py-2 text-right tabular-nums">
                  {{ formatCents(Math.round(position.costBasis)) }}
                </td>
                <td class="py-2 text-right tabular-nums">
                  <UButton
                    :label="prices.get(position.key) ? formatUnitPrice(prices.get(position.key)!.price) : 'Saisir'"
                    :icon="prices.get(position.key)?.source === 'manual' ? 'i-lucide-pencil' : undefined"
                    color="neutral"
                    variant="link"
                    size="sm"
                    class="tabular-nums"
                    :title="prices.get(position.key) ? `Cours du ${formatDate(prices.get(position.key)!.date)}${prices.get(position.key)!.source === 'manual' ? ' (saisi à la main)' : ''}` : 'Saisir un cours'"
                    @click="editPrice(position)"
                  />
                </td>
                <td class="py-2 text-right font-medium tabular-nums text-highlighted">
                  {{ position.value === null ? '—' : formatCents(Math.round(position.value)) }}
                </td>
                <td
                  class="py-2 text-right tabular-nums"
                  :class="gainColor(position.totalGain)"
                >
                  {{ position.totalGain === null ? '—' : formatCents(Math.round(position.totalGain)) }}
                  <span class="block text-xs">{{ formatRate(position.totalReturn) }}</span>
                </td>
                <td
                  class="py-2 text-right tabular-nums"
                  :class="gainColor(position.annualizedReturn)"
                >
                  {{ formatRate(position.annualizedReturn) }}
                </td>
              </tr>
              <tr v-if="positions.length === 0">
                <td
                  colspan="8"
                  class="py-4 text-center text-muted"
                >
                  Aucun titre détenu actuellement.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>

      <p class="text-xs text-muted">
        Cours : Yahoo Finance (cotation en EUR, différés). Seuls les ISIN de vos titres sont transmis, via le serveur de Finemix, sans autre donnée.
      </p>
    </div>

    <PatrimoineHoldingModal
      v-model:open="holdingOpen"
      :holding="managed"
      :operations="managedOperations"
    />
    <PatrimoineManualPriceModal
      v-model:open="priceOpen"
      :isin="pricing?.key"
      :name="pricing?.name"
      :current="manualCurrent"
    />
  </AppPanel>
</template>
