<script setup lang="ts">
import type { AllocationSlice } from '~/utils/wealth'

const props = defineProps<{ slices: AllocationSlice[] }>()

const total = computed(() => props.slices.reduce((sum, s) => sum + s.value, 0))
const share = (value: number) => (total.value > 0 ? value / total.value : 0)
</script>

<template>
  <div class="space-y-3">
    <div
      class="flex h-3 w-full overflow-hidden rounded-full bg-elevated"
      role="img"
      :aria-label="slices.map(s => `${s.label} ${Math.round(share(s.value) * 100)} %`).join(', ')"
    >
      <div
        v-for="slice in slices"
        :key="slice.id"
        class="h-full"
        :style="{ width: `${share(slice.value) * 100}%`, backgroundColor: slice.color }"
      />
    </div>
    <ul class="grid gap-2 text-sm">
      <li
        v-for="slice in slices"
        :key="slice.id"
        class="flex items-center gap-2"
      >
        <span
          class="size-2.5 shrink-0 rounded-full"
          :style="{ backgroundColor: slice.color }"
        />
        <span class="flex-1 text-default">{{ slice.label }}</span>
        <span class="whitespace-nowrap tabular-nums text-muted">{{ Math.round(share(slice.value) * 100) }} %</span>
        <span class="w-28 text-right font-medium tabular-nums text-highlighted">{{ formatCents(Math.round(slice.value)) }}</span>
      </li>
    </ul>
  </div>
</template>
