<script setup lang="ts">
/** Panneau de page standard : barre de titre + contenu défilant. */
defineProps<{
  id: string
  title: string
}>()

/** Point rouge sur le bouton du menu (téléphone) : alertes actives, la cloche étant dans le menu. */
const { active } = useNotifications()
</script>

<template>
  <UDashboardPanel :id="id">
    <template #header>
      <UDashboardNavbar :title="title">
        <template #toggle>
          <UChip
            :show="active.length > 0"
            color="error"
            inset
            class="lg:hidden"
          >
            <UDashboardSidebarToggle :aria-label="active.length ? `Ouvrir le menu (${active.length} notification${active.length > 1 ? 's' : ''})` : 'Ouvrir le menu'" />
          </UChip>
        </template>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <slot name="actions" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <slot />
    </template>
  </UDashboardPanel>
</template>
