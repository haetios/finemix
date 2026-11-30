<script setup lang="ts">
import { PASSWORD_MIN_LENGTH } from '~/composables/useCloudSync'

/**
 * Choix du mot de passe du compte de synchronisation : obligatoire à la première
 * connexion (mot de passe provisoire de l'administrateur), ou changement volontaire.
 */
defineProps<{ submitLabel?: string }>()
const emit = defineEmits<{ done: [] }>()

const cloud = useCloudSync()
const form = reactive({ password: '', confirm: '' })
const busy = ref(false)
const error = ref<string>()

const problem = computed(() => {
  if (form.password && form.password.length < PASSWORD_MIN_LENGTH) return `Au moins ${PASSWORD_MIN_LENGTH} caractères.`
  // Signalé une fois la confirmation entièrement saisie (pas pendant la frappe).
  if (form.confirm.length >= form.password.length && form.confirm !== form.password) return 'Les deux saisies diffèrent.'
  return undefined
})
const canSubmit = computed(() => form.password.length >= PASSWORD_MIN_LENGTH && form.confirm === form.password)

async function onSubmit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = undefined
  try {
    await cloud.changePassword(form.password)
    form.password = ''
    form.confirm = ''
    useToast().add({ title: 'Mot de passe enregistré', color: 'success', icon: 'i-lucide-check' })
    emit('done')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form
    class="space-y-3"
    @submit.prevent="onSubmit"
  >
    <div class="grid gap-3 sm:grid-cols-2">
      <UFormField label="Nouveau mot de passe">
        <UInput
          v-model="form.password"
          type="password"
          autocomplete="new-password"
          class="w-full"
        />
      </UFormField>
      <UFormField label="Confirmation">
        <UInput
          v-model="form.confirm"
          type="password"
          autocomplete="new-password"
          class="w-full"
        />
      </UFormField>
    </div>
    <p
      v-if="error || problem"
      class="text-sm text-error"
    >
      {{ error ?? problem }}
    </p>
    <div class="flex justify-end">
      <UButton
        type="submit"
        :label="submitLabel ?? 'Enregistrer le mot de passe'"
        icon="i-lucide-key-round"
        :loading="busy"
        :disabled="!canSubmit"
      />
    </div>
  </form>
</template>
