<script setup lang="ts">
import type { BudgetNode, BudgetSummary } from '~/utils/budget'

/**
 * Flux du budget sur téléphone (le Sankey serait illisible) :
 * - une barre pleine largeur = vos entrées de la période, découpée en
 *   Dépenses / Épargne / Non dépensé (dépassement signalé en rouge) ;
 * - chaque catégorie de dépenses avec sa part des entrées : la barre est à
 *   l'échelle des entrées (15 % = 15 % de la largeur) ;
 * - toucher une catégorie déplie ses sous-catégories ; « Voir les opérations »
 *   émet la même sélection que le Sankey.
 */
const props = defineProps<{
  summary: BudgetSummary
  /** Nœud racine de l'épargne (`out:<id>`), affiché après les dépenses. */
  savingsNodeId?: string
  /** Part du plafond consommée par catégorie (≥ 1 : dépassé). */
  limits?: ReadonlyMap<string, number>
}>()

const emit = defineEmits<{
  select: [node: BudgetNode]
}>()

const COLORS = { expenses: '#f59e0b', savings: '#14b8a6', unspent: '#34d399' } as const

/** Échelle commune : les entrées (ou les sorties si elles les dépassent). */
const carryIn = computed(() => Math.max(0, props.summary.carryOver))
const carryOut = computed(() => Math.max(0, -props.summary.carryOver))
const base = computed(() => Math.max(props.summary.income + carryIn.value, props.summary.expenses + props.summary.savingsTransfers + carryOut.value, 1))
const percent = (value: number) => (props.summary.income > 0 ? Math.round((value / props.summary.income) * 100) : 0)

const segments = computed(() => [
  { key: 'expenses', label: 'Dépenses', value: props.summary.expenses, color: COLORS.expenses },
  { key: 'savings', label: 'Épargne', value: props.summary.savingsTransfers, color: COLORS.savings },
  { key: 'carry-debt', label: 'Découvert reporté', value: carryOut.value, color: '#ef4444' },
  { key: 'unspent', label: props.summary.carryOver !== 0 ? 'Reste sur le compte' : 'Non dépensé', value: props.summary.remaining, color: COLORS.unspent }
].filter(s => s.value > 0))

/** Sous-catégories d'un nœud (le « Non dépensé » est déjà dans la barre des entrées). */
const childrenOf = (id: string) => {
  const targets = new Set(props.summary.links.filter(l => l.source === id).map(l => l.target))
  return props.summary.nodes.filter(n => targets.has(n.id) && n.id !== 'out:unspent').sort((a, b) => b.value - a.value)
}
const isOver = (node: BudgetNode) => (node.categoryId ? props.limits?.get(node.categoryId) ?? 0 : 0) >= 1

const roots = computed(() => props.summary.nodes.filter(n => n.depth === 2 && n.value > 0))
const expenseRows = computed(() => roots.value.filter(n => n.id !== props.savingsNodeId).sort((a, b) => b.value - a.value))
/** Épargne : virements seulement (sans le non dépensé, rangé sous elle dans le Sankey). */
const savingsRow = computed(() => {
  const node = roots.value.find(n => n.id === props.savingsNodeId)
  return node && props.summary.savingsTransfers > 0 ? { ...node, value: props.summary.savingsTransfers } : undefined
})

const expanded = ref<string>()
const toggle = (id: string) => (expanded.value = expanded.value === id ? undefined : id)
</script>

<template>
  <div class="space-y-5">
    <!-- Où vont les entrées de la période. -->
    <div>
      <div class="flex justify-between text-sm">
        <span class="text-muted">Entrées</span>
        <span class="font-semibold text-highlighted tabular-nums">{{ formatCents(Math.round(summary.income)) }}</span>
      </div>
      <div
        v-if="carryIn > 0"
        class="flex justify-between text-xs text-muted"
      >
        <span>+ Report du mois précédent</span>
        <span class="tabular-nums">{{ formatCents(Math.round(carryIn)) }}</span>
      </div>
      <div class="mt-2 flex h-3 overflow-hidden rounded-full bg-elevated">
        <div
          v-for="s in segments"
          :key="s.key"
          class="h-full"
          :style="{ width: `${(s.value / base) * 100}%`, backgroundColor: s.color }"
        />
      </div>
      <ul class="mt-2 grid gap-1 text-xs">
        <li
          v-for="s in segments"
          :key="s.key"
          class="flex items-center gap-2"
        >
          <span
            class="size-2.5 shrink-0 rounded-full"
            :style="{ backgroundColor: s.color }"
          />
          <span class="flex-1 text-default">{{ s.label }}</span>
          <span class="text-muted tabular-nums">{{ formatCents(Math.round(s.value)) }} · {{ percent(s.value) }} %</span>
        </li>
        <li
          v-if="summary.shortfall > 0"
          class="flex items-center gap-2 text-error"
        >
          <UIcon
            name="i-lucide-triangle-alert"
            class="size-3.5 shrink-0"
          />
          <span class="flex-1">Dépassement des entrées</span>
          <span class="tabular-nums">{{ formatCents(Math.round(summary.shortfall)) }}</span>
        </li>
      </ul>
    </div>

    <!-- Catégories : part des entrées, sous-catégories au toucher. -->
    <div>
      <p class="mb-1 text-xs font-medium text-muted uppercase">
        Par catégorie (part des entrées)
      </p>
      <ul class="space-y-1">
        <li
          v-for="node in [...expenseRows, ...(savingsRow ? [savingsRow] : [])]"
          :key="node.id"
        >
          <button
            type="button"
            class="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-elevated/50"
            :aria-expanded="expanded === node.id"
            @click="toggle(node.id)"
          >
            <div class="flex items-center justify-between gap-2">
              <span
                class="flex min-w-0 items-center gap-1"
                :class="isOver(node) ? 'font-semibold text-error' : 'text-default'"
              >
                <UIcon
                  :name="expanded === node.id ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                  class="size-3.5 shrink-0 text-muted"
                />
                <span class="truncate">{{ node.label }}</span>
              </span>
              <span
                class="shrink-0 tabular-nums"
                :class="isOver(node) ? 'text-error' : 'text-muted'"
              >{{ formatCents(Math.round(node.value)) }} · {{ percent(node.value) }} %</span>
            </div>
            <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
              <div
                class="h-full rounded-full"
                :style="{ width: `${Math.max(1, (node.value / base) * 100)}%`, backgroundColor: node.color }"
              />
            </div>
          </button>

          <div
            v-if="expanded === node.id"
            class="mb-2 ml-5 space-y-1 border-l border-default pl-3"
          >
            <button
              v-for="child in childrenOf(node.id)"
              :key="child.id"
              type="button"
              class="flex w-full justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-elevated/50"
              :disabled="!child.categoryId"
              @click="emit('select', child)"
            >
              <span class="truncate text-default">{{ child.label }}</span>
              <span class="shrink-0 text-muted tabular-nums">{{ formatCents(Math.round(child.value)) }} · {{ percent(child.value) }} %</span>
            </button>
            <UButton
              label="Voir les opérations"
              size="xs"
              color="neutral"
              variant="link"
              trailing-icon="i-lucide-arrow-right"
              @click="emit('select', node)"
            />
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
