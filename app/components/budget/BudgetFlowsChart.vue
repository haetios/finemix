<script setup lang="ts">
import { BarChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import VChart from 'vue-echarts'
import type { MonthlyFlow } from '~/utils/budget'

use([BarChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const props = defineProps<{
  flows: MonthlyFlow[]
}>()

const { chart } = useTheme()

const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })

const option = computed(() => {
  const { text, grid } = chart.value
  const series = [
    { name: 'Entrées', key: 'income', color: '#22c55e' },
    { name: 'Dépenses', key: 'expenses', color: '#f97316' },
    { name: 'Épargne', key: 'savings', color: '#14b8a6' }
  ] as const

  return {
    backgroundColor: 'transparent',
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: { color: text }, icon: 'roundRect' },
    tooltip: {
      show: !isMasked(),
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      valueFormatter: (value: number) => formatCents(value)
    },
    xAxis: {
      type: 'category',
      data: props.flows.map(f => formatMonthShort(f.month)),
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
    series: series.map(s => ({
      name: s.name,
      type: 'bar',
      barMaxWidth: 18,
      itemStyle: { color: s.color, borderRadius: [4, 4, 0, 0] },
      data: props.flows.map(f => f[s.key])
    }))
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
