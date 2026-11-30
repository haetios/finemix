<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const open = ref(false)

function closeMenu() {
  open.value = false
}

const mainLinks: NavigationMenuItem[] = [
  { label: 'Tableau de bord', icon: 'i-lucide-layout-dashboard', to: '/', onSelect: closeMenu },
  { label: 'Objectifs', icon: 'i-lucide-target', to: '/objectifs', onSelect: closeMenu },
  { label: 'Budget', icon: 'i-lucide-wallet', to: '/budget', onSelect: closeMenu },
  { label: 'Transactions', icon: 'i-lucide-arrow-left-right', to: '/transactions', onSelect: closeMenu },
  { label: 'Patrimoine', icon: 'i-lucide-landmark', to: '/patrimoine', onSelect: closeMenu },
  { label: 'Calculateur', icon: 'i-lucide-calculator', to: '/calculateur', onSelect: closeMenu }
]

const bottomLinks: NavigationMenuItem[] = [
  { label: 'Paramètres', icon: 'i-lucide-settings', to: '/parametres', onSelect: closeMenu }
]

const installPrompt = useNuxtApp().$pwaInstallPrompt

const discreet = useDiscreet()
/** Mode « Synchronisé » (entre appareils) : stockage affiché comme distant. */
const cloud = useCloudSync()
const synced = computed(() => cloud.state.value.mode === 'sync')
defineShortcuts({ shift_d: () => discreet.toggle() })
</script>

<template>
  <UDashboardGroup
    unit="rem"
    storage="local"
  >
    <UDashboardSidebar
      id="main"
      v-model:open="open"
      collapsible
      resizable
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <AppLogo :collapsed="collapsed" />
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          :collapsed="collapsed"
          :items="mainLinks"
          orientation="vertical"
          tooltip
        />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="bottomLinks"
          orientation="vertical"
          tooltip
          class="mt-auto"
        />
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex w-full items-center gap-2"
          :class="collapsed ? 'flex-col' : 'justify-between'"
        >
          <UTooltip :text="synced ? 'Données chiffrées, synchronisées entre vos appareils (copie conservée sur cet appareil)' : 'Vos données restent sur cet appareil'">
            <div class="flex items-center gap-1.5 text-xs text-muted">
              <UIcon
                :name="synced ? 'i-lucide-cloud' : 'i-lucide-hard-drive'"
                class="size-4 shrink-0"
              />
              <span v-if="!collapsed">{{ synced ? 'Stockage distant' : 'Stockage local' }}</span>
            </div>
          </UTooltip>

          <div class="flex items-center gap-1">
            <UButton
              v-if="installPrompt?.showInstallPrompt.value"
              icon="i-lucide-smartphone"
              color="neutral"
              variant="ghost"
              aria-label="Installer l'application"
              @click="installPrompt.install()"
            />
            <AppNotifications />
            <UTooltip :text="discreet.masked.value ? 'Réafficher les montants (Maj+D)' : 'Mode discret (Maj+D)'">
              <UButton
                :icon="discreet.masked.value ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                color="neutral"
                variant="ghost"
                :aria-label="discreet.masked.value ? 'Réafficher les montants' : 'Activer le mode discret'"
                :aria-pressed="discreet.masked.value"
                @click="discreet.toggle()"
              />
            </UTooltip>
            <UColorModeButton />
          </div>
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
    <DiscreetRevealModal />
  </UDashboardGroup>
</template>
