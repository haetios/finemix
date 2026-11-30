<script setup lang="ts">
/** Écran d'attente d'une fonctionnalité pas encore développée. */
defineProps<{
  icon: string
  title: string
  description: string
}>()
</script>

<template>
  <UEmpty
    :icon="icon"
    :title="title"
    :description="description"
    variant="naked"
  />
</template>
