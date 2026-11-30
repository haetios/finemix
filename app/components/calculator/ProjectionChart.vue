<script setup lang="ts">
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import VChart from 'vue-echarts'
import type { ProjectionPoint } from '~/utils/projection'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

/** Projection en aires empilées : Versements en bas, Intérêts au-dessus. */
const props = defineProps<{ points: ProjectionPoint[] }>()

const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })
const euros = (value: number) => formatCents(Math.round(value * 100), { reveal: true })
const yearLabel = (year: number) => (year === 0 ? 'Aujourd\'hui' : `Dans ${year} an${year > 1 ? 's' : ''}`)

const { chart } = useTheme()

const option = computed(() => {
  const { text, grid } = chart.value
  const last = props.points.length - 1
  return {
    backgroundColor: 'transparent',
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: { color: text }, icon: 'roundRect' },
    tooltip: {
      trigger: 'axis',
      formatter: (items: { dataIndex: number }[]) => {
        const point = props.points[items[0]?.dataIndex ?? 0]
        if (!point) return ''
        return `${yearLabel(point.year)}<br>Capital : <b>${euros(point.total)}</b><br>Versements : ${euros(point.contributions)}<br>Intérêts : ${euros(point.interest)}`
      }
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: props.points.map(p => yearLabel(p.year)),
      axisLabel: {
        color: text,
        // Seulement « Aujourd'hui » et la dernière année, comme Finary.
        interval: (index: number) => index === 0 || index === last,
        formatter: (value: string, index: number) => (index === last ? value.toLowerCase() : value)
      },
      axisLine: { lineStyle: { color: grid } },
      axisTick: { show: false }
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: text, formatter: (value: number) => `${compact.format(value)} €` },
      splitLine: { lineStyle: { color: grid } }
    },
    series: [
      {
        name: 'Versements',
        type: 'line',
        stack: 'total',
        symbol: 'none',
        lineStyle: { width: 1.5, color: chart.value.muted },
        itemStyle: { color: chart.value.muted },
        areaStyle: { color: chart.value.muted, opacity: 0.35 },
        data: props.points.map(p => p.contributions)
      },
      {
        name: 'Intérêts',
        type: 'line',
        stack: 'total',
        smooth: 0.2,
        symbol: 'none',
        lineStyle: { width: 2.5, color: chart.value.accent },
        itemStyle: { color: chart.value.accent },
        areaStyle: { color: chart.value.accent, opacity: 0.3 },
        data: props.points.map(p => p.interest)
      }
    ]
  }
})
</script>

<template>
  <!-- Hauteur en style direct : la feuille de style de vue-echarts l'emporte sur Tailwind. -->
  <VChart
    class="w-full"
    :style="{ height: '20rem' }"
    :option="option"
    autoresize
  />
</template>
