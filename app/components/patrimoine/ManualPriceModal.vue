<script setup lang="ts">
import { setManualPrice } from '~/utils/quotes'

const props = defineProps<{
  /** ISIN du titre. */
  isin?: string
  name?: string
  /** Cours saisi actuel (centimes), s'il existe. */
  current?: { price: number, date: string }
}>()
const open = defineModel<boolean>('open', { default: false })

const db = getDb()
const toast = useToast()
const price = ref('')
const date = ref(toIsoDate(new Date()))

watch(open, (isOpen) => {
  if (!isOpen) return
  price.value = props.current ? String(props.current.price / 100).replace('.', ',') : ''
  date.value = props.current?.date ?? toIsoDate(new Date())
})

const parsed = computed(() => {
  const value = Number(price.value.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100 * 10_000) / 10_000 : undefined
})

async function onSave() {
  if (!props.isin || parsed.value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(date.value)) return
  await setManualPrice(db, props.isin, { price: parsed.value, date: date.value })
  open.value = false
  toast.add({ title: 'Cours enregistré', color: 'success', icon: 'i-lucide-check' })
}

async function onClear() {
  if (!props.isin) return
  await setManualPrice(db, props.isin, undefined)
  open.value = false
  toast.add({ title: 'Cours manuel supprimé', description: 'Le cours de marché est de nouveau utilisé.', color: 'neutral', icon: 'i-lucide-eraser' })
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Saisir un cours"
    :description="name ? `${name}${isin && !isin.startsWith('manual:') ? ` (${isin})` : ''}. Il remplace le cours de marché tant qu'il est plus récent.` : undefined"
  >
    <template #body>
      <form
        class="grid gap-3 sm:grid-cols-2"
        @submit.prevent="onSave"
      >
        <UFormField label="Cours par part (€)">
          <UInput
            v-model="price"
            inputmode="decimal"
            placeholder="7,1632"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Date du cours">
          <UInput
            v-model="date"
            type="date"
            class="w-full"
          />
        </UFormField>
        <button
          type="submit"
          class="hidden"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-between gap-2">
        <UButton
          v-if="current"
          label="Revenir au cours de marché"
          color="neutral"
          variant="ghost"
          @click="onClear"
        />
        <span v-else />
        <UButton
          label="Enregistrer"
          :disabled="parsed === undefined || !date"
          @click="onSave"
        />
      </div>
    </template>
  </UModal>
</template>
