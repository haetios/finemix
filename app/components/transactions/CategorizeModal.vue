<script setup lang="ts">
import type { Account, Category, Rule, RuleMatchType, Transaction } from '~/types/finance'
import { isValidRegex, previewRule } from '~/utils/categorize'
import { isManualEntry } from '~/utils/balances'
import { displayLabel, type MerchantNames } from '~/utils/labels'
import { buildRule, deleteManualEntry, saveRule, setManualCategory, setMerchantName, setTransactionName } from '~/utils/ledger'

const props = defineProps<{
  transaction?: Transaction
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  rules: Rule[]
  /** Noms choisis par marchand (cf. `displayLabel`). */
  merchantNames?: MerchantNames
}>()

const open = defineModel<boolean>('open', { default: false })

const db = getDb()
const toast = useToast()

const categoryId = ref<string>()
const scope = ref<'similar' | 'single'>('similar')
const matchType = ref<RuleMatchType>('merchantKey')
const matchValue = ref('')
const saving = ref(false)

const MATCH_TYPES = [
  { label: 'Libellé identique', value: 'merchantKey' },
  { label: 'Libellé contenant', value: 'contains' },
  { label: 'Expression régulière', value: 'regex' }
]

const SCOPES = [
  { label: 'Toutes les opérations similaires', description: 'Passées et futures, quel que soit le montant.', value: 'similar' },
  { label: 'Uniquement cette opération', description: 'Exception : aucune règle n\'est créée.', value: 'single' }
]

const categoriesById = computed(() => new Map(props.categories.map(c => [c.id, c])))
const accountsById = computed(() => new Map(props.accounts.map(a => [a.id, a])))

// Réinitialise le formulaire à l'ouverture.
watch(() => [open.value, props.transaction] as const, ([isOpen, tx]) => {
  if (!isOpen || !tx) return
  categoryId.value = tx.categoryId
  // Une opération encore « inconnue » doit être classée explicitement (pas de règle vers « inconnu » par mégarde).
  const current = props.categories.find(c => c.id === tx.categoryId)
  if (current?.system === 'unknown_expense' || current?.system === 'unknown_income') {
    categoryId.value = undefined
  }
  scope.value = tx.categorySource === 'manual' ? 'single' : 'similar'
  matchType.value = 'merchantKey'
  matchValue.value = tx.merchantKey
}, { immediate: true })

const previewSentence = computed(() => {
  const p = preview.value
  if (!p || !props.transaction) return ''
  const many = p.matched.length > 1
  const changes = p.changedCount < p.matched.length ? ` (dont ${p.changedCount} changement${p.changedCount > 1 ? 's' : ''})` : ''
  const future = props.transaction.amount < 0 ? 'dépenses' : 'entrées'
  return `${many ? 'seront classées' : 'sera classée'} ainsi${changes}, de même que les prochaines ${future} similaires.`
})

const regexError = computed(() => matchType.value === 'regex' && !isValidRegex(matchValue.value) ? 'Expression régulière invalide.' : undefined)

const candidateRule = computed<Rule | undefined>(() => {
  const tx = props.transaction
  if (!tx || !categoryId.value || scope.value !== 'similar' || !matchValue.value.trim() || regexError.value) return undefined
  return buildRule(props.rules, {
    match: { type: matchType.value, value: matchValue.value },
    direction: tx.amount < 0 ? 'out' : 'in',
    categoryId: categoryId.value
  })
})

const preview = computed(() => {
  if (!candidateRule.value) return undefined
  return previewRule(candidateRule.value, props.transactions, {
    accounts: props.accounts,
    categories: props.categories,
    rules: props.rules
  })
})

const pairedWith = computed(() => {
  const tx = props.transaction
  if (!tx?.transferPairId) return undefined
  const otherId = tx.transferPairId.split(':').find(id => id !== tx.id)
  const other = props.transactions.find(t => t.id === otherId)
  return other ? accountsById.value.get(other.accountId)?.name : undefined
})

const canSave = computed(() => Boolean(categoryId.value) && (scope.value === 'single' || Boolean(candidateRule.value)))

async function onSave() {
  const tx = props.transaction
  if (!tx || !categoryId.value) return
  saving.value = true
  try {
    if (scope.value === 'single') {
      await setManualCategory(db, tx.id, categoryId.value)
      toast.add({ title: 'Opération classée', color: 'success', icon: 'i-lucide-check' })
    } else {
      await saveRule(db, {
        match: { type: matchType.value, value: matchValue.value },
        direction: tx.amount < 0 ? 'out' : 'in',
        categoryId: categoryId.value
      }, { transactionId: tx.id })
      const count = preview.value?.matched.length ?? 0
      toast.add({ title: 'Règle enregistrée', description: `${count} opération${count > 1 ? 's' : ''} classée${count > 1 ? 's' : ''} dans « ${categoryLabel(categoriesById.value.get(categoryId.value), categoriesById.value)} ».`, color: 'success', icon: 'i-lucide-check' })
    }
    open.value = false
  } catch (error) {
    toast.add({ title: 'Enregistrement impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
}

async function onResetManual() {
  if (!props.transaction) return
  await setManualCategory(db, props.transaction.id, null)
  toast.add({ title: 'Classement automatique rétabli', color: 'success', icon: 'i-lucide-check' })
  open.value = false
}

/** Nom affiché : pour tout le marchand (par défaut) ou pour cette opération seulement. */
const nameScope = ref<'merchant' | 'single'>('merchant')
const nameInput = ref('')
watch(() => [open.value, props.transaction] as const, ([isOpen, tx]) => {
  if (!isOpen || !tx) return
  nameScope.value = tx.displayName ? 'single' : 'merchant'
  nameInput.value = displayLabel(tx, props.merchantNames)
})
const NAME_SCOPES = [
  { label: 'Tout ce marchand', value: 'merchant' },
  { label: 'Cette opération', value: 'single' }
]
async function onRename() {
  const tx = props.transaction
  if (!tx) return
  // Nom identique au nom simplifié : on retire le nom choisi.
  const name = nameInput.value.trim() === tx.merchantKey ? '' : nameInput.value
  if (nameScope.value === 'merchant') {
    await setMerchantName(db, tx.merchantKey, name)
    if (tx.displayName) await setTransactionName(db, tx.id, '')
  } else {
    await setTransactionName(db, tx.id, name)
  }
  toast.add({ title: name.trim() ? 'Nom enregistré' : 'Nom d\'origine rétabli', color: 'success', icon: 'i-lucide-pencil' })
}

/** Intérêts ou ajustement saisis à la main : supprimables (pas les opérations importées). */
async function onDeleteEntry() {
  if (!props.transaction) return
  await deleteManualEntry(db, props.transaction.id)
  toast.add({ title: 'Saisie supprimée', color: 'success', icon: 'i-lucide-trash-2' })
  open.value = false
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Classer l'opération"
    :description="transaction ? `${transaction.rawLabel} — ${formatCents(transaction.amount)} le ${formatDate(transaction.date)}` : undefined"
  >
    <template #body>
      <div
        v-if="transaction"
        class="space-y-4"
      >
        <UAlert
          v-if="pairedWith"
          icon="i-lucide-link"
          color="info"
          variant="subtle"
          title="Virement apparié automatiquement"
          :description="`Contrepartie trouvée sur « ${pairedWith} ». Choisir une autre catégorie remplacera cet appariement.`"
        />

        <UFormField
          label="Nom affiché"
          :help="`Nom simplifié : ${transaction.merchantKey}. Laisser vide pour le rétablir.`"
        >
          <div class="flex flex-col gap-2 sm:flex-row">
            <UInput
              v-model="nameInput"
              placeholder="Ex. Boulangerie du coin"
              class="w-full"
              @keydown.enter.prevent="onRename"
            />
            <USelect
              v-model="nameScope"
              :items="NAME_SCOPES"
              class="w-full sm:w-44"
            />
            <UButton
              label="Renommer"
              color="neutral"
              variant="subtle"
              @click="onRename"
            />
          </div>
        </UFormField>

        <UFormField label="Catégorie">
          <CategorySelect
            v-model="categoryId"
            :categories="categories"
          />
        </UFormField>

        <URadioGroup
          v-model="scope"
          :items="SCOPES"
          variant="card"
        />

        <div
          v-if="scope === 'similar'"
          class="space-y-3"
        >
          <div class="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <UFormField label="Reconnaître par">
              <USelect
                v-model="matchType"
                :items="MATCH_TYPES"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Motif"
              :error="regexError"
            >
              <UInput
                v-model="matchValue"
                class="w-full"
              />
            </UFormField>
          </div>

          <p
            v-if="preview"
            class="text-sm text-muted"
          >
            <span class="font-medium text-highlighted">{{ preview.matched.length }} opération{{ preview.matched.length > 1 ? 's' : '' }}</span>
            {{ previewSentence }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap justify-between gap-2">
        <div class="flex flex-wrap gap-2">
          <UButton
            v-if="transaction && isManualEntry(transaction)"
            label="Supprimer cette saisie"
            icon="i-lucide-trash-2"
            color="error"
            variant="ghost"
            @click="onDeleteEntry"
          />
          <UButton
            v-if="transaction?.categorySource === 'manual'"
            label="Rétablir le classement automatique"
            color="neutral"
            variant="ghost"
            @click="onResetManual"
          />
        </div>
        <div class="flex gap-2">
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
      </div>
    </template>
  </UModal>
</template>
