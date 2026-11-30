<script setup lang="ts">
import { daysLeft, isExpired, RENEWAL_WARNING_DAYS } from '~/utils/enablebanking/sync'

/** Synchronisation bancaire depuis une page (déverrouillage à la demande). */
const bank = useBankSync()
const { connections, unlocked, syncing } = bank

const unlockOpen = ref(false)

const linked = computed(() => connections.value.filter(c => c.accounts.some(a => a.accountId)))
const needsRenewal = computed(() => linked.value.filter(c => isExpired(c) || daysLeft(c) <= RENEWAL_WARNING_DAYS))

function onClick() {
  if (unlocked.value) void bank.syncAll()
  else unlockOpen.value = true
}

async function onUnlocked() {
  unlockOpen.value = false
  await bank.syncAll()
}
</script>

<template>
  <div
    v-if="linked.length"
    class="flex items-center gap-1"
  >
    <UTooltip
      v-if="needsRenewal.length"
      :text="`Consentement à renouveler : ${needsRenewal.map(c => c.aspspName).join(', ')}`"
    >
      <UButton
        to="/parametres"
        icon="i-lucide-triangle-alert"
        color="warning"
        variant="ghost"
        aria-label="Consentement bancaire à renouveler"
      />
    </UTooltip>
    <UButton
      icon="i-lucide-refresh-cw"
      label="Synchroniser"
      color="neutral"
      variant="subtle"
      :loading="syncing"
      @click="onClick"
    />

    <UModal
      v-model:open="unlockOpen"
      title="Déverrouiller la synchronisation"
      description="Votre phrase secrète déchiffre vos identifiants Enable Banking, le temps de cette session."
    >
      <template #body>
        <BankPassphraseForm
          mode="unlock"
          :auto-sync="false"
          @done="onUnlocked"
        />
      </template>
    </UModal>
  </div>
</template>
