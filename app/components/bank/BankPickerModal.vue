<script setup lang="ts">
import type { EbAspsp } from '~/utils/enablebanking/client'
import { foldText } from '~/utils/labels'

const open = defineModel<boolean>('open', { default: false })

const { listBanks, connect } = useBankSync()

// Trade Republic (banque allemande) peut être rangé sous « Allemagne ».
const COUNTRIES = [
  { label: 'France', value: 'FR' },
  { label: 'Allemagne', value: 'DE' }
]
const country = ref('FR')
const banksByCountry = ref<Record<string, EbAspsp[]>>({})
const banks = computed(() => banksByCountry.value[country.value] ?? [])
const loading = ref(false)
const error = ref<string>()
const search = ref('')
const connecting = ref<string>()

watch([open, country], async ([isOpen, code]) => {
  if (!isOpen || banksByCountry.value[code]) return
  loading.value = true
  error.value = undefined
  try {
    const list = (await listBanks(code)).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    banksByCountry.value = { ...banksByCountry.value, [code]: list }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
})

const filtered = computed(() => {
  const needle = foldText(search.value)
  return banks.value.filter(b => !needle || foldText(b.name).includes(needle))
})

async function onPick(bank: EbAspsp) {
  connecting.value = bank.name
  error.value = undefined
  try {
    await connect(bank) // redirige vers la banque
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    connecting.value = undefined
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Ajouter une banque"
    description="Vous serez redirigé vers votre banque pour autoriser l'accès en lecture à vos comptes."
  >
    <template #body>
      <div class="space-y-3">
        <div class="flex gap-2">
          <UInput
            v-model="search"
            icon="i-lucide-search"
            placeholder="Rechercher (ex. LCL, Trade Republic)"
            class="flex-1"
            autofocus
          />
          <USelect
            v-model="country"
            :items="COUNTRIES"
            class="w-36"
            aria-label="Pays de la banque"
          />
        </div>
        <p
          v-if="error"
          class="text-sm text-error"
        >
          {{ error }}
        </p>
        <div
          v-if="loading"
          class="py-6 text-center text-sm text-muted"
        >
          Chargement des banques…
        </div>
        <ul
          v-else
          class="max-h-80 divide-y divide-default overflow-y-auto"
        >
          <li
            v-for="bank in filtered"
            :key="bank.name"
          >
            <button
              type="button"
              class="flex w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-elevated/50 disabled:opacity-50"
              :disabled="Boolean(connecting)"
              @click="onPick(bank)"
            >
              <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-elevated text-xs font-semibold text-muted">
                {{ bank.name.slice(0, 2).toUpperCase() }}
              </span>
              <span class="flex-1 font-medium text-highlighted">{{ bank.name }}</span>
              <UBadge
                v-if="bank.beta"
                label="BETA"
                color="warning"
                variant="subtle"
                size="sm"
              />
              <UIcon
                v-if="connecting === bank.name"
                name="i-lucide-loader-circle"
                class="size-4 animate-spin text-muted"
              />
            </button>
          </li>
          <li
            v-if="!loading && filtered.length === 0"
            class="py-6 text-center text-sm text-muted"
          >
            Aucune banque trouvée{{ country === 'FR' ? ' : essayez « Allemagne » pour Trade Republic' : '' }}.
          </li>
        </ul>
      </div>
    </template>
  </UModal>
</template>
