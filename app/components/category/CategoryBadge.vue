<script setup lang="ts">
import type { Category } from '~/types/finance'

const props = defineProps<{
  category?: Category
  /** Libellé complet « Parent / Enfant ». */
  label?: string
}>()

const name = computed(() => props.label ?? props.category?.name ?? 'Sans catégorie')
</script>

<template>
  <span class="inline-flex min-w-0 items-center gap-1.5">
    <span
      class="flex size-5 shrink-0 items-center justify-center rounded-md text-inverted"
      :style="{ backgroundColor: category?.color ?? '#94a3b8' }"
    >
      <UIcon
        :name="category?.icon ?? 'i-lucide-circle-help'"
        class="size-3.5"
      />
    </span>
    <span class="truncate">{{ name }}</span>
  </span>
</template>
