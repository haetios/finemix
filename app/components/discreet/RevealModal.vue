<script setup lang="ts">
/** Réaffichage des montants après le mode discret : phrase secrète demandée. */
const { revealOpen, revealWithPassphrase } = useDiscreet()

const passphrase = ref('')
const error = ref<string>()
const busy = ref(false)

watch(revealOpen, (open) => {
  if (open) {
    passphrase.value = ''
    error.value = undefined
  }
})

async function onSubmit() {
  busy.value = true
  error.value = undefined
  try {
    if (!(await revealWithPassphrase(passphrase.value))) error.value = 'Phrase secrète incorrecte.'
  } finally {
    busy.value = false
    passphrase.value = ''
  }
}
</script>

<template>
  <UModal
    v-model:open="revealOpen"
    title="Réafficher les montants"
    description="Saisissez votre phrase secrète pour quitter le mode discret."
  >
    <template #body>
      <form
        class="space-y-3"
        @submit.prevent="onSubmit"
      >
        <UFormField
          label="Phrase secrète"
          :error="error"
        >
          <UInput
            v-model="passphrase"
            type="password"
            autocomplete="current-password"
            autofocus
            class="w-full"
          />
        </UFormField>
        <div class="flex justify-end">
          <UButton
            type="submit"
            label="Réafficher"
            icon="i-lucide-eye"
            :loading="busy"
            :disabled="!passphrase"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
