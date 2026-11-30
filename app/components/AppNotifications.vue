<script setup lang="ts">
/** Cloche des notifications (cf. `useNotifications`) : badge, liste, masquage. */
const notifications = useNotifications()
const { active } = notifications
const open = ref(false)

const COLORS = { error: 'text-error', warning: 'text-warning', info: 'text-info' } as const

// Nouvelle alerte, onglet en arrière-plan : notification système si activée.
watch(active, () => notifications.notifySystem(), { immediate: true })

function go(to?: string) {
  open.value = false
  if (to) navigateTo(to)
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ side: 'top', align: 'start' }"
  >
    <UTooltip text="Notifications">
      <UChip
        :show="active.length > 0"
        :text="active.length > 9 ? '9+' : active.length"
        size="3xl"
        color="error"
        inset
      >
        <UButton
          icon="i-lucide-bell"
          color="neutral"
          variant="ghost"
          :aria-label="active.length ? `Notifications (${active.length})` : 'Notifications'"
        />
      </UChip>
    </UTooltip>

    <template #content>
      <div class="w-80 max-w-[calc(100vw-2rem)]">
        <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-2">
          <p class="text-sm font-semibold text-highlighted">
            Notifications
          </p>
          <UButton
            v-if="active.length"
            label="Tout masquer"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="notifications.dismissAll()"
          />
        </div>
        <p
          v-if="active.length === 0"
          class="px-3 py-6 text-center text-sm text-muted"
        >
          Aucune notification.
        </p>
        <ul
          v-else
          class="max-h-96 divide-y divide-default overflow-y-auto"
        >
          <li
            v-for="n in active"
            :key="n.key"
            class="flex items-start gap-2 px-3 py-2.5"
          >
            <UIcon
              :name="n.icon"
              class="mt-0.5 size-4 shrink-0"
              :class="COLORS[n.level]"
            />
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click="go(n.to)"
            >
              <p class="text-sm font-medium text-highlighted">
                {{ n.title }}
              </p>
              <p class="text-xs text-muted">
                {{ n.description }}
              </p>
            </button>
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Masquer"
              @click="notifications.dismiss(n.key)"
            />
          </li>
        </ul>
        <div
          v-if="notifications.systemSupported"
          class="border-t border-default px-3 py-2"
        >
          <USwitch
            :model-value="notifications.systemEnabled.value"
            size="sm"
            label="Notifications système"
            description="Quand Finemix est ouvert en arrière-plan."
            @update:model-value="notifications.setSystemEnabled($event)"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>
