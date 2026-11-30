<script setup lang="ts">
import type { AssetType, Holding, Operation } from '~/types/finance'
import { addOperation, createHolding, deleteHolding, deleteOperation } from '~/utils/holdings'

/**
 * Placement saisi à la main : création (compte, nom, type, ISIN facultatif,
 * première opération) ou gestion de ses opérations.
 */
const props = defineProps<{
  /** Placement existant à gérer (absent = création). */
  holding?: Holding
  operations?: Operation[]
}>()
const open = defineModel<boolean>('open', { default: false })

const { db, accounts } = useLedger()
const toast = useToast()

const ASSET_TYPES: { label: string, value: AssetType }[] = [
  { label: 'ETF', value: 'etf' },
  { label: 'Action', value: 'stock' },
  { label: 'Crypto', value: 'crypto' },
  { label: 'Immobilier', value: 'real_estate' },
  { label: 'Autre', value: 'other' }
]
const OPERATION_TYPES: { label: string, value: Operation['type'] }[] = [
  { label: 'Achat', value: 'buy' },
  { label: 'Vente', value: 'sell' },
  { label: 'Dividende / revenu', value: 'dividend' },
  { label: 'Frais', value: 'fee' },
  { label: 'Valorisation', value: 'valuation' }
]
const OPERATION_LABELS = Object.fromEntries(OPERATION_TYPES.map(t => [t.value, t.label])) as Record<Operation['type'], string>

/**
 * Comptes de placement uniquement : sur un livret ou un compte courant, le
 * solde (alimenté par des virements d'un autre compte) passerait pour un gain.
 */
const PLACEMENT_TYPES = new Set(['brokerage', 'crypto', 'real_estate', 'other'])
const accountItems = computed(() => accounts.value
  .filter(a => !a.includeInBudget && PLACEMENT_TYPES.has(a.type))
  .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  .map(a => ({ label: a.name, value: a.id })))

const form = reactive({ accountId: '', name: '', assetType: 'etf' as AssetType, isin: '' })
const op = reactive({ type: 'buy' as Operation['type'], date: toIsoDate(new Date()), quantity: '', amount: '' })
const busy = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  Object.assign(form, { accountId: accountItems.value[0]?.value ?? '', name: '', assetType: 'etf', isin: '' })
  Object.assign(op, { type: 'buy', date: toIsoDate(new Date()), quantity: '', amount: '' })
})

const parseNumber = (text: string) => {
  const value = Number(text.replace(/\s/g, '').replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(value) && value > 0 ? value : undefined
}
const needsQuantity = computed(() => op.type === 'buy' || op.type === 'sell')
const isinError = computed(() => form.isin.trim() && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(form.isin.trim().toUpperCase()) ? 'ISIN invalide (12 caractères, ex. FR0000120271).' : undefined)
const opValid = computed(() => Boolean(op.date) && parseNumber(op.amount) !== undefined && (!needsQuantity.value || parseNumber(op.quantity) !== undefined))
const canCreate = computed(() => Boolean(form.accountId) && form.name.trim() !== '' && !isinError.value && opValid.value)

async function saveOperation(holdingId: string) {
  await addOperation(db, {
    holdingId,
    date: op.date,
    type: op.type,
    amount: Math.round(parseNumber(op.amount)! * 100),
    ...(needsQuantity.value ? { quantity: parseNumber(op.quantity)! } : {})
  })
}

async function onCreate() {
  if (!canCreate.value) return
  busy.value = true
  try {
    const holding = await createHolding(db, { accountId: form.accountId, name: form.name, assetType: form.assetType, ...(form.isin.trim() ? { isin: form.isin } : {}) })
    await saveOperation(holding.id)
    open.value = false
    toast.add({ title: 'Placement ajouté', color: 'success', icon: 'i-lucide-check' })
  } finally {
    busy.value = false
  }
}

async function onAddOperation() {
  if (!props.holding || !opValid.value) return
  busy.value = true
  try {
    await saveOperation(props.holding.id)
    Object.assign(op, { quantity: '', amount: '' })
  } finally {
    busy.value = false
  }
}

async function onDeleteHolding() {
  if (!props.holding) return
  await deleteHolding(db, props.holding.id)
  open.value = false
  toast.add({ title: 'Placement supprimé', color: 'neutral', icon: 'i-lucide-trash-2' })
}

const sortedOperations = computed(() => [...(props.operations ?? [])].sort((a, b) => b.date.localeCompare(a.date)))
</script>

<template>
  <UModal
    v-model:open="open"
    :title="holding ? holding.name : 'Ajouter un placement'"
    :description="holding ? 'Opérations saisies à la main.' : 'Un placement hors Trade Republic : titre, crypto, bien immobilier…'"
  >
    <template #body>
      <div class="space-y-4">
        <div
          v-if="!holding"
          class="grid gap-3 sm:grid-cols-2"
        >
          <UFormField
            label="Compte"
            class="sm:col-span-2"
            :help="accountItems.length === 0 ? 'Créez d\'abord un compte de placement (compte-titres, crypto, immobilier ou autre) dans Paramètres.' : undefined"
          >
            <USelect
              v-model="form.accountId"
              :items="accountItems"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Nom">
            <UInput
              v-model="form.name"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Type">
            <USelect
              v-model="form.assetType"
              :items="ASSET_TYPES"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="ISIN (facultatif)"
            class="sm:col-span-2"
            help="Avec un ISIN, le cours est mis à jour automatiquement."
            :error="isinError"
          >
            <UInput
              v-model="form.isin"
              class="w-full"
              placeholder="FR0000120271"
            />
          </UFormField>
        </div>

        <ul
          v-if="holding"
          class="max-h-56 divide-y divide-default overflow-y-auto text-sm"
        >
          <li
            v-for="operation in sortedOperations"
            :key="operation.id"
            class="flex items-center gap-3 py-2"
          >
            <span class="w-24 text-muted">{{ formatDate(operation.date) }}</span>
            <span class="flex-1">{{ OPERATION_LABELS[operation.type] }}<template v-if="operation.quantity"> · {{ formatQuantity(operation.quantity) }} part(s)</template></span>
            <span class="tabular-nums">{{ formatCents(operation.amount) }}</span>
            <UButton
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              size="xs"
              aria-label="Supprimer l'opération"
              @click="deleteOperation(db, operation.id)"
            />
          </li>
        </ul>

        <div class="grid gap-3 sm:grid-cols-4">
          <UFormField label="Opération">
            <USelect
              v-model="op.type"
              :items="OPERATION_TYPES"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Date">
            <UInput
              v-model="op.date"
              type="date"
              class="w-full"
            />
          </UFormField>
          <UFormField
            v-if="needsQuantity"
            label="Parts"
          >
            <UInput
              v-model="op.quantity"
              inputmode="decimal"
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="op.type === 'valuation' ? 'Valeur totale (€)' : 'Montant total (€)'"
            :help="op.type === 'buy' ? 'Frais inclus.' : undefined"
            :class="needsQuantity ? '' : 'sm:col-span-2'"
          >
            <UInput
              v-model="op.amount"
              inputmode="decimal"
              class="w-full"
            />
          </UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-between gap-2">
        <UButton
          v-if="holding"
          label="Supprimer le placement"
          color="error"
          variant="ghost"
          @click="onDeleteHolding"
        />
        <span v-else />
        <UButton
          v-if="holding"
          label="Ajouter l'opération"
          icon="i-lucide-plus"
          :loading="busy"
          :disabled="!opValid"
          @click="onAddOperation"
        />
        <UButton
          v-else
          label="Ajouter"
          :loading="busy"
          :disabled="!canCreate"
          @click="onCreate"
        />
      </div>
    </template>
  </UModal>
</template>
