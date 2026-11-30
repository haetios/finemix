<script setup lang="ts">
import type { Account, Connection } from '~/types/finance'

/** Liaison « compte bancaire → compte Finemix » d'une connexion. */
const props = defineProps<{
  connection: Connection
  accounts: Account[]
}>()

const model = defineModel<Record<string, string | undefined>>({ required: true })

const NONE = '__none__'
const items = computed(() => [
  { label: 'Ne pas synchroniser', value: NONE },
  ...props.accounts.map(a => ({ label: a.name, value: a.id }))
])

function valueOf(uid: string) {
  return model.value[uid] ?? NONE
}

function setValue(uid: string, value: string) {
  model.value = { ...model.value, [uid]: value === NONE ? undefined : value }
}
</script>

<template>
  <ul class="space-y-2">
    <li
      v-for="bankAccount in connection.accounts"
      :key="bankAccount.uid"
      class="grid items-center gap-2 sm:grid-cols-[1fr_16rem]"
    >
      <div class="min-w-0 text-sm">
        <p class="truncate font-medium text-highlighted">
          {{ bankAccount.name ? maskText(bankAccount.name) : 'Compte' }}
        </p>
        <p
          v-if="bankAccount.ibanEnd"
          class="text-xs text-muted"
        >
          IBAN ···· {{ maskText(bankAccount.ibanEnd) }}
        </p>
      </div>
      <USelect
        :model-value="valueOf(bankAccount.uid)"
        :items="items"
        class="w-full"
        @update:model-value="setValue(bankAccount.uid, $event as string)"
      />
    </li>
  </ul>
</template>
