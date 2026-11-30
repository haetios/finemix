<script setup lang="ts">
/**
 * Carte des Paramètres repliable : l'en-tête reste visible, le contenu se
 * replie. L'état est mémorisé sur l'appareil (`localStorage`).
 */
const props = defineProps<{
  /** Clé de mémorisation de l'état replié. */
  id: string
  title: string
  description?: string
}>()

const STORAGE_KEY = `finemix-collapsed:${props.id}`

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const collapsed = ref(readCollapsed())

function toggle() {
  collapsed.value = !collapsed.value
  try {
    if (collapsed.value) localStorage.setItem(STORAGE_KEY, '1')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Stockage indisponible : l'état reste en mémoire.
  }
}
</script>

<template>
  <UCard :ui="collapsed ? { body: 'hidden', footer: 'hidden' } : undefined">
    <template #header>
      <div class="flex items-start justify-between gap-2">
        <h2 class="min-w-0 pt-1 font-semibold text-highlighted">
          {{ title }}
        </h2>
        <div class="flex shrink-0 items-center gap-1">
          <slot
            v-if="!collapsed"
            name="actions"
          />
          <UButton
            :icon="collapsed ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="collapsed ? `Déplier : ${title}` : `Replier : ${title}`"
            :aria-expanded="!collapsed"
            @click="toggle"
          />
        </div>
      </div>
      <!-- Description sur toute la largeur (sur téléphone, les actions la comprimaient). -->
      <p
        v-if="description && !collapsed"
        class="mt-1 text-sm text-muted"
      >
        {{ description }}
      </p>
      <slot
        v-if="!collapsed"
        name="subtitle"
      />
    </template>

    <slot />

    <template
      v-if="$slots.footer"
      #footer
    >
      <slot name="footer" />
    </template>
  </UCard>
</template>
