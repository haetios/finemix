<script setup lang="ts">
const { supported, persisted, usage, quota, refresh, requestPersistence } = useStorageStatus()
const toast = useToast()

async function onRequest() {
  const granted = await requestPersistence()
  await refresh()
  if (!granted) {
    toast.add({
      title: 'Persistance refusée par le navigateur',
      description: 'Installer Finemix comme application augmente les chances de l\'obtenir. Pensez à exporter vos données régulièrement.',
      color: 'warning',
      icon: 'i-lucide-triangle-alert'
    })
  }
}
</script>

<template>
  <SettingsCard
    id="storage"
    title="Stockage sur cet appareil"
    description="Un stockage « persistant » ne peut pas être effacé automatiquement par le navigateur."
  >
    <p
      v-if="!supported"
      class="text-sm text-muted"
    >
      Ce navigateur ne permet pas de vérifier l'état du stockage.
    </p>

    <div
      v-else
      class="space-y-3"
    >
      <div class="flex flex-wrap items-center gap-2">
        <UBadge
          v-if="persisted"
          color="success"
          variant="subtle"
          icon="i-lucide-shield-check"
          label="Persistant"
        />
        <template v-else-if="persisted === false">
          <UBadge
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            label="Non garanti"
          />
          <UButton
            size="xs"
            color="neutral"
            variant="subtle"
            label="Demander la persistance"
            @click="onRequest"
          />
        </template>
      </div>

      <p
        v-if="usage !== undefined && quota"
        class="text-sm text-muted"
      >
        {{ formatBytes(usage) }} utilisés sur {{ formatBytes(quota) }} disponibles.
      </p>
    </div>
  </SettingsCard>
</template>
