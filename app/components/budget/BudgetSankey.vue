<script setup lang="ts">
import { SankeyChart } from 'echarts/charts'
import { TooltipComponent } from 'echarts/components'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import VChart from 'vue-echarts'
import type { BudgetLink, BudgetNode } from '~/utils/budget'

use([SankeyChart, TooltipComponent, CanvasRenderer])

const props = defineProps<{
  nodes: BudgetNode[]
  links: BudgetLink[]
  /** Part du plafond consommée par catégorie (≥ 1 : dépassé). */
  limits?: ReadonlyMap<string, number>
}>()

const emit = defineEmits<{
  select: [node: BudgetNode]
}>()

const { chart } = useTheme()
const colorMode = useColorMode()
const isDark = computed(() => colorMode.value === 'dark')

const byId = computed(() => new Map(props.nodes.map(n => [n.id, n])))
const label = (id: string) => byId.value.get(id)?.label ?? id
const euros = (cents: number) => formatCents(Math.round(cents))
/** Part du plafond d'un nœud de catégorie, ou `undefined`. */
const limitOf = (id: string) => {
  const categoryId = byId.value.get(id)?.categoryId
  return categoryId ? props.limits?.get(categoryId) : undefined
}
const limitText = (id: string) => {
  const ratio = limitOf(id)
  return ratio === undefined ? '' : `<br>${Math.round(ratio * 100)} % du plafond${ratio >= 1 ? ' — dépassé' : ''}`
}

// Hauteur adaptée au nombre de lignes de la colonne la plus chargée.
const height = computed(() => {
  const perDepth = [0, 0, 0, 0]
  for (const node of props.nodes) perDepth[node.depth]!++
  return Math.max(380, Math.max(...perDepth) * 48 + 40)
})

const option = computed(() => ({
  backgroundColor: 'transparent',
  tooltip: {
    show: !isMasked(),
    trigger: 'item',
    confine: true,
    formatter: (params: { dataType: string, name: string, value: number, data: BudgetLink }) =>
      params.dataType === 'edge'
        ? `${label(params.data.source)} → ${label(params.data.target)}<br><b>${euros(params.value)}</b>`
        : `${label(params.name)}<br><b>${euros(params.value)}</b>${limitText(params.name)}`
  },
  series: [{
    type: 'sankey',
    left: 8,
    right: 170,
    top: 12,
    bottom: 12,
    nodeWidth: 14,
    nodeGap: 26,
    // Conserve l'ordre fourni (catégories triées par montant décroissant).
    layoutIterations: 0,
    draggable: false,
    emphasis: { focus: 'adjacency' },
    data: props.nodes.map(node => ({
      name: node.id,
      depth: node.depth,
      value: node.value,
      itemStyle: { color: node.color, borderWidth: 0 },
      // Catégorie au-delà de son plafond : libellé en rouge.
      ...(node.depth >= 2 && (limitOf(node.id) ?? 0) >= 1 ? { label: { rich: { name: { color: '#ef4444', fontWeight: 700 }, value: { color: '#ef4444', fontSize: 11 } } } } : {})
    })),
    links: props.links.map(link => ({ ...link })),
    lineStyle: { color: 'gradient', opacity: isDark.value ? 0.35 : 0.3, curveness: 0.5 },
    label: {
      color: chart.value.strong,
      fontSize: 12,
      formatter: (params: { name: string, value: number }) => `{name|${label(params.name)}}\n{value|${euros(params.value)}}`,
      rich: {
        name: { fontWeight: 600, color: chart.value.title },
        value: { color: chart.value.text, fontSize: 11 }
      }
    }
  }]
}))

function onClick(params: { dataType?: string, name?: string }) {
  if (params.dataType !== 'node' || !params.name) return
  const node = byId.value.get(params.name)
  if (node?.categoryId) emit('select', node)
}
</script>

<template>
  <div class="overflow-x-auto">
    <VChart
      class="min-w-[640px]"
      :style="{ height: `${height}px` }"
      :option="option"
      autoresize
      @click="onClick"
    />
  </div>
</template>
