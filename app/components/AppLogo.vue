<script setup lang="ts">
defineProps<{
  collapsed?: boolean
}>()
</script>

<template>
  <NuxtLink
    to="/"
    class="flex items-center gap-2 rounded-md outline-primary/25 focus-visible:outline-3"
    aria-label="Finemix — tableau de bord"
  >
    <AppLogoMark class="size-7 shrink-0" />
    <span
      v-if="!collapsed"
      class="text-lg font-semibold text-highlighted"
    >Finemix</span>
  </NuxtLink>
</template>
