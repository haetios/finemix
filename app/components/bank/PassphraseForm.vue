<script setup lang="ts">
import { passphraseIssue } from '~/utils/vault'

const props = defineProps<{
  mode: 'create' | 'unlock'
  /** Lancer les synchronisations dues après déverrouillage. */
  autoSync?: boolean
}>()

const emit = defineEmits<{ done: [] }>()

const { createAndUnlock, unlock, resetVault } = useBankSync()
const toast = useToast()
const cloud = useCloudSync()

const passphrase = ref('')
const confirmation = ref('')
const show = ref(false)
const busy = ref(false)
const error = ref<string>()
const resetOpen = ref(false)
const rememberDevice = ref(false)

const issue = computed(() => props.mode === 'create' && passphrase.value ? passphraseIssue(passphrase.value) : undefined)
const mismatch = computed(() => props.mode === 'create' && confirmation.value !== '' && confirmation.value !== passphrase.value)
const canSubmit = computed(() => passphrase.value !== '' && (props.mode === 'unlock' || (!issue.value && confirmation.value === passphrase.value)))

async function onSubmit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = undefined
  try {
    if (props.mode === 'create') await createAndUnlock(passphrase.value, { remember: rememberDevice.value })
    else await unlock(passphrase.value, { autoSync: props.autoSync ?? true, remember: rememberDevice.value })
    passphrase.value = ''
    confirmation.value = ''
    emit('done')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function onReset() {
  await resetVault()
  // Nouvelle phrase = nouvelle clé : l'appareil devra être relié de nouveau au compte.
  await cloud.unlink()
  resetOpen.value = false
  toast.add({ title: 'Phrase secrète réinitialisée', description: 'Ressaisissez vos identifiants Enable Banking et reconnectez vos banques.', color: 'warning', icon: 'i-lucide-key-round' })
}
</script>

<template>
  <form
    class="space-y-3"
    @submit.prevent="onSubmit"
  >
    <UAlert
      v-if="mode === 'create'"
      icon="i-lucide-key-round"
      color="neutral"
      variant="subtle"
      title="Choisissez une phrase secrète"
      description="Elle chiffre vos identifiants bancaires sur cet appareil et vous sera demandée pour synchroniser. Elle n'est stockée nulle part : si vous l'oubliez, il faudra ressaisir vos identifiants Enable Banking."
    />

    <UFormField
      label="Phrase secrète"
      :error="issue"
    >
      <UInput
        v-model="passphrase"
        :type="show ? 'text' : 'password'"
        :autocomplete="mode === 'create' ? 'new-password' : 'current-password'"
        class="w-full"
        :ui="{ trailing: 'pe-1' }"
      >
        <template #trailing>
          <UButton
            color="neutral"
            variant="link"
            size="sm"
            :icon="show ? 'i-lucide-eye-off' : 'i-lucide-eye'"
            :aria-label="show ? 'Masquer' : 'Afficher'"
            @click="show = !show"
          />
        </template>
      </UInput>
    </UFormField>

    <UFormField
      v-if="mode === 'create'"
      label="Confirmation"
      :error="mismatch ? 'Les deux phrases diffèrent.' : undefined"
    >
      <UInput
        v-model="confirmation"
        :type="show ? 'text' : 'password'"
        autocomplete="new-password"
        class="w-full"
      />
    </UFormField>

    <UCheckbox
      v-model="rememberDevice"
      label="Se souvenir sur cet appareil"
      description="Déverrouillage et synchronisation automatiques à l'ouverture. À n'activer que sur un appareil personnel."
    />

    <p
      v-if="error"
      class="text-sm text-error"
    >
      {{ error }}
    </p>

    <div class="flex flex-wrap items-center justify-between gap-2">
      <UButton
        type="submit"
        :label="mode === 'create' ? 'Créer' : 'Déverrouiller'"
        icon="i-lucide-lock-open"
        :loading="busy"
        :disabled="!canSubmit"
      />
      <UButton
        v-if="mode === 'unlock'"
        label="Phrase oubliée ?"
        color="neutral"
        variant="link"
        size="sm"
        @click="resetOpen = true"
      />
    </div>

    <UModal
      v-model:open="resetOpen"
      title="Réinitialiser la phrase secrète ?"
      description="Vos identifiants Enable Banking et vos connexions bancaires seront oubliés. Vos comptes et opérations sont conservés."
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Annuler"
            color="neutral"
            variant="ghost"
            @click="resetOpen = false"
          />
          <UButton
            label="Réinitialiser"
            color="error"
            @click="onReset"
          />
        </div>
      </template>
    </UModal>
  </form>
</template>
