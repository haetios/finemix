<script setup lang="ts">
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import VChart from 'vue-echarts'
import type { WealthPoint } from '~/utils/wealthHistory'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

/** Placements : montant investi (coût de revient) et valeur ; l'écart est la plus-value latente. */
const props = defineProps<{ points: WealthPoint[] }>()

const { chart } = useTheme()
const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })

const option = computed(() => {
  const { text, grid } = chart.value
  return {
    backgroundColor: 'transparent',
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: { color: text }, icon: 'roundRect' },
    tooltip: {
      show: !isMasked(),
      trigger: 'axis',
      formatter: (items: { dataIndex: number }[]) => {
        const point = props.points[items[0]?.dataIndex ?? 0]
        if (!point) return ''
        const gain = point.securities - point.invested
        return `${formatMonthShort(point.month)}<br>Valeur : <b>${formatCents(Math.round(point.securities))}</b><br>Investi : ${formatCents(Math.round(point.invested))}<br>Plus-value : ${gain >= 0 ? '+' : ''}${formatCents(Math.round(gain))}`
      }
    },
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
      {
        name: 'Valeur des placements',
        type: 'line',
        smooth: 0.2,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { width: 2.5, color: chart.value.securities },
        itemStyle: { color: chart.value.securities },
        areaStyle: { color: chart.value.securities, opacity: 0.15 },
        data: props.points.map(p => p.securities)
      },
      {
        name: 'Montant investi',
        type: 'line',
        step: 'end',
        symbol: 'none',
        lineStyle: { width: 1.5, type: 'dashed', color: text },
        itemStyle: { color: text },
        data: props.points.map(p => p.invested)
      }
    ]
  }
})
</script>

<template>
  <!-- Hauteur en style direct (cf. WealthChart). -->
  <VChart
    class="w-full"
    :style="{ height: '16rem' }"
    :option="option"
    autoresize
  />
</template>
