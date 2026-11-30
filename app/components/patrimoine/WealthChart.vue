<script setup lang="ts">
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import VChart from 'vue-echarts'
import type { WealthPoint } from '~/utils/wealthHistory'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const props = defineProps<{ points: WealthPoint[] }>()

const { chart } = useTheme()
const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })

/**
 * Aires empilées (liquidités + placements = patrimoine net) seulement si les
 * liquidités ne sont jamais négatives : un découvert ferait passer la bande
 * des liquidités sous zéro et rendrait l'empilement trompeur. Sinon, courbes
 * simples.
 */
const stacked = computed(() => props.points.every(p => p.cash >= 0))

const option = computed(() => {
  const { text, grid } = chart.value
  return {
    backgroundColor: 'transparent',
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: { color: text }, icon: 'roundRect' },
    tooltip: { show: !isMasked(), trigger: 'axis', valueFormatter: (value: number) => formatCents(Math.round(value)) },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: props.points.map(p => formatMonthShort(p.month)),
      axisLabel: { color: text },
      axisLine: { lineStyle: { color: grid } },
      axisTick: { show: false }
    },
    yAxis: {
      type: 'value',
      // Mode discret : forme visible, sans graduation des montants ni infobulle.
      axisLabel: { show: !isMasked(), color: text, formatter: (value: number) => `${compact.format(value / 100)} €` },
      splitLine: { lineStyle: { color: grid } }
    },
    series: [
      // Aires empilées : leur hauteur totale est le patrimoine net (cf. `stacked`).
      ...([
        { name: 'Liquidités et livrets', key: 'cash', color: chart.value.cash },
        { name: 'Placements', key: 'securities', color: chart.value.securities }
      ] as const).map(s => ({
        name: s.name,
        type: 'line',
        ...(stacked.value ? { stack: 'patrimoine', areaStyle: { color: s.color, opacity: 0.35 } } : {}),
        smooth: 0.2,
        symbol: 'none',
        lineStyle: { width: stacked.value ? 1 : 1.5, color: s.color },
        itemStyle: { color: s.color },
        data: props.points.map(p => p[s.key])
      })),
      {
        name: 'Patrimoine net',
        type: 'line',
        smooth: 0.2,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.5, color: chart.value.accent },
        itemStyle: { color: chart.value.accent },
        data: props.points.map(p => p.total)
      }
    ]
  }
})
</script>

<template>
  <!-- Hauteur en style direct : la feuille de style de vue-echarts (hors couche)
       l'emporte sur l'utilitaire Tailwind `h-72` et donnait une hauteur nulle. -->
  <VChart
    class="w-full"
    :style="{ height: '18rem' }"
    :option="option"
    autoresize
  />
</template>
