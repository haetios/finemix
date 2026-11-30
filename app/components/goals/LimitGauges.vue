<script setup lang="ts">
import type { LimitUsage } from '~/utils/limits'

defineProps<{
  usages: LimitUsage[]
  /** Dépense ramenée à une moyenne mensuelle (période de plusieurs mois). */
  average?: boolean
}>()

const COLORS = { ok: 'success', warning: 'warning', over: 'error' } as const
</script>

<template>
  <ul class="space-y-3">
    <li
      v-for="usage in usages"
      :key="usage.category.id"
      class="space-y-1"
    >
      <div class="flex items-center gap-2 text-sm">
        <UIcon
          :name="usage.category.icon"
          class="size-4 shrink-0"
          :style="{ color: usage.category.color }"
        />
        <span class="min-w-0 flex-1 truncate text-default">{{ usage.category.name }}</span>
        <span
          class="tabular-nums"
          :class="usage.level === 'over' ? 'font-semibold text-error' : 'text-muted'"
        >
          {{ formatCents(Math.round(usage.spent)) }}{{ average ? ' / mois' : '' }} sur {{ formatCents(usage.limit) }}
        </span>
      </div>
      <UProgress
        :model-value="Math.min(100, usage.ratio * 100)"
        :color="COLORS[usage.level]"
        size="sm"
        :aria-label="`${usage.category.name} : ${Math.round(usage.ratio * 100)} % du plafond`"
      />
    </li>
  </ul>
</template>
