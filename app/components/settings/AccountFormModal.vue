<script setup lang="ts">
import type { Account, AccountType, BalanceMode } from '~/types/finance'
import { parseAmount } from '~/utils/money'
import { createAccount, updateAccount } from '~/utils/ledger'

const props = defineProps<{
  /** Compte à modifier ; absent = création. */
  account?: Account
}>()

const open = defineModel<boolean>('open', { default: false })

const db = getDb()
const toast = useToast()

const ACCOUNT_TYPES: { label: string, value: AccountType }[] = [
  { label: 'Compte courant', value: 'checking' },
  { label: 'Épargne (livret, compte rémunéré)', value: 'savings' },
  { label: 'Compte-titres / PEA', value: 'brokerage' },
  { label: 'Autre', value: 'other' }
]

const BALANCE_MODES: { label: string, description: string, value: BalanceMode }[] = [
  { label: 'Lu dans les relevés', description: 'Lignes de solde des exports (LCL).', value: 'statement' },
  { label: 'Calculé depuis les opérations', description: 'Solde initial + opérations importées (Trade Republic).', value: 'transactions' },
  { label: 'Calculé depuis les virements', description: 'Solde initial + virements classés vers / depuis ce compte (Livret A sans export).', value: 'transfers' }
]

const form = reactive({
  institutionName: '',
  name: '',
  type: 'checking' as AccountType,
  balanceMode: 'statement' as BalanceMode,
  includeInBudget: true,
  initialBalance: '',
  initialBalanceDate: ''
})
const saving = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  const a = props.account
  form.institutionName = ''
  form.name = a?.name ?? ''
  form.type = a?.type ?? 'checking'
  form.balanceMode = a?.balanceMode ?? 'statement'
  form.includeInBudget = a?.includeInBudget ?? true
  form.initialBalance = a?.initialBalance !== undefined ? String(a.initialBalance / 100).replace('.', ',') : ''
  form.initialBalanceDate = a?.initialBalanceDate ?? ''
})

const initialCents = computed(() => form.initialBalance.trim() === '' ? undefined : parseAmount(form.initialBalance.replace('.', ','), ','))
const balanceError = computed(() => form.initialBalance.trim() !== '' && initialCents.value === undefined ? 'Montant invalide (ex. 1250,30).' : undefined)
/** Solde de départ : solde calculé, ou (relevés) contrôle des opérations face au solde de la banque. */
const needsInitial = computed(() => true)
const isStatement = computed(() => form.balanceMode === 'statement')
/** Compte-titres : le « solde » ne désigne que ses espèces. */
const isSecurities = computed(() => (props.account?.type ?? form.type) === 'brokerage')
const canSave = computed(() => form.name.trim() !== '' && (props.account || form.institutionName.trim() !== '') && !balanceError.value)

async function onSave() {
  saving.value = true
  try {
    const initial = needsInitial.value
      ? { initialBalance: initialCents.value, initialBalanceDate: initialCents.value === undefined ? undefined : form.initialBalanceDate || undefined }
      : {}
    if (props.account) {
      await updateAccount(db, props.account.id, { name: form.name.trim(), includeInBudget: form.includeInBudget, ...initial })
    } else {
      const created = await createAccount(db, {
        institutionName: form.institutionName.trim(),
        name: form.name.trim(),
        type: form.type,
        balanceMode: form.balanceMode,
        includeInBudget: form.includeInBudget
      })
      if (needsInitial.value) await updateAccount(db, created.id, initial)
    }
    toast.add({ title: 'Compte enregistré', color: 'success', icon: 'i-lucide-check' })
    open.value = false
  } catch (error) {
    toast.add({ title: 'Enregistrement impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="account ? 'Modifier le compte' : 'Ajouter un compte'"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          v-if="!account"
          label="Établissement"
          required
        >
          <UInput
            v-model="form.institutionName"
            placeholder="Ex. LCL"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Nom du compte"
          required
        >
          <UInput
            v-model="form.name"
            class="w-full"
          />
        </UFormField>
        <template v-if="!account">
          <UFormField label="Type">
            <USelect
              v-model="form.type"
              :items="ACCOUNT_TYPES"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Calcul du solde">
            <URadioGroup
              v-model="form.balanceMode"
              :items="BALANCE_MODES"
            />
          </UFormField>
        </template>
        <USwitch
          v-model="form.includeInBudget"
          label="Inclure dans le budget"
          description="Seul le compte courant devrait alimenter le budget."
        />
        <div
          v-if="needsInitial"
          class="grid gap-3 sm:grid-cols-2"
        >
          <UFormField
            :label="isSecurities ? 'Espèces au départ (€, hors titres)' : isStatement ? 'Solde de départ (€, facultatif)' : 'Solde initial (€)'"
            :help="isSecurities
              ? 'Espèces seulement : la valeur des titres et le montant investi se calculent à partir des achats importés. Laissez vide si tout est investi.'
              : isStatement ? 'Solde réel à cette date (relevé ou appli de la banque) : sert à vérifier que vos opérations correspondent au solde de la banque.' : undefined"
            :error="balanceError"
          >
            <UInput
              v-model="form.initialBalance"
              inputmode="decimal"
              placeholder="0,00"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="À la date du"
            :help="initialCents === undefined ? 'Saisissez d\'abord un montant (même 0).' : 'Seuls les mouvements postérieurs s\'y ajoutent.'"
          >
            <UInput
              v-model="form.initialBalanceDate"
              type="date"
              :disabled="initialCents === undefined"
              class="w-full"
            />
          </UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Annuler"
          color="neutral"
          variant="ghost"
          @click="open = false"
        />
        <UButton
          label="Enregistrer"
          :disabled="!canSave"
          :loading="saving"
          @click="onSave"
        />
      </div>
    </template>
  </UModal>
</template>
