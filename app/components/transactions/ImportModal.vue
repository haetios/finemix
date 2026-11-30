<script setup lang="ts">
import type { Account } from '~/types/finance'
import { decodeBytes, parseStatement, type ParsedStatement } from '~/utils/importers'
import { createTradeRepublicAccounts, importStatement, planImport, type ImportTarget } from '~/utils/ledger'

const open = defineModel<boolean>('open', { default: false })

const { db, accounts } = useLedger()
const toast = useToast()

const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const fileName = ref<string>()
const statement = shallowRef<ParsedStatement>()
const parseError = ref<string>()
const lclAccountId = ref<string>()
const preview = ref<{ fresh: number, duplicates: number, skipped: number }>()
const importing = ref(false)

const lclAccounts = computed(() => accounts.value.filter(a => a.balanceMode === 'statement'))
const trAccountsByRef = computed(() => {
  const map: Record<string, Account> = {}
  for (const account of accounts.value) {
    if (account.externalId === 'DEFAULT' || account.externalId === 'PEA') map[account.externalId] = account
  }
  return map
})
const trRefs = computed(() => [...new Set(statement.value?.transactions.map(t => t.accountRef ?? 'DEFAULT') ?? [])])
const missingTrRefs = computed(() => trRefs.value.filter(ref => !trAccountsByRef.value[ref]))

const target = computed<ImportTarget | undefined>(() => {
  if (!statement.value) return undefined
  if (statement.value.format === 'lcl') return lclAccountId.value ? { accountId: lclAccountId.value } : undefined
  return { accountsByRef: Object.fromEntries(Object.entries(trAccountsByRef.value).map(([ref, a]) => [ref, a.id])) }
})

const canImport = computed(() => Boolean(statement.value && target.value && preview.value && preview.value.fresh > 0 && missingTrRefs.value.length === 0))

function reset() {
  fileName.value = undefined
  statement.value = undefined
  parseError.value = undefined
  preview.value = undefined
}

watch(open, (value) => {
  if (!value) reset()
})

// Compte LCL par défaut : le premier compte « relevé » (compte courant).
watch(lclAccounts, (list) => {
  if (!lclAccountId.value || !list.some(a => a.id === lclAccountId.value)) lclAccountId.value = list[0]?.id
}, { immediate: true })

// Recalcule l'aperçu (nouvelles opérations / doublons) quand la cible change.
let previewRun = 0
watch([statement, target], async ([parsed, currentTarget]) => {
  const run = ++previewRun
  preview.value = undefined
  if (!parsed || !currentTarget) return
  const plan = await planImport(db, parsed, currentTarget)
  if (run !== previewRun) return // une cible plus récente a été choisie entre-temps
  preview.value = { fresh: plan.fresh.length, duplicates: plan.duplicates, skipped: plan.skipped }
})

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  reset()
  fileName.value = file.name
  try {
    statement.value = parseStatement(decodeBytes(await file.arrayBuffer()))
  } catch (error) {
    parseError.value = error instanceof Error ? error.message : String(error)
  }
}

/** Crée les seuls comptes Trade Republic que le fichier mentionne (repérés par `account_type`). */
async function onCreateTrAccounts() {
  const created = await createTradeRepublicAccounts(db, missingTrRefs.value)
  toast.add({ title: `${created} compte${created > 1 ? 's' : ''} Trade Republic créé${created > 1 ? 's' : ''}`, color: 'success', icon: 'i-lucide-check' })
}

async function onImport() {
  if (!statement.value || !target.value) return
  importing.value = true
  try {
    const result = await importStatement(db, statement.value, target.value)
    toast.add({
      title: `${result.added} opération${result.added > 1 ? 's' : ''} importée${result.added > 1 ? 's' : ''}`,
      description: result.duplicates > 0 ? `${result.duplicates} déjà présente${result.duplicates > 1 ? 's' : ''}, ignorée${result.duplicates > 1 ? 's' : ''}.` : undefined,
      color: 'success',
      icon: 'i-lucide-check'
    })
    open.value = false
  } catch (error) {
    toast.add({ title: 'Échec de l\'import', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    importing.value = false
  }
}

const FORMAT_LABELS = { lcl: 'Relevé LCL', trade_republic: 'Export Trade Republic', enable_banking: 'Synchronisation bancaire' } as const
</script>

<template>
  <UModal
    v-model:open="open"
    title="Importer un relevé"
    description="Export CSV LCL (compte courant) ou export des transactions Trade Republic."
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          v-if="accounts.length === 0"
          icon="i-lucide-info"
          color="info"
          variant="subtle"
          title="Aucun compte pour l'instant"
          description="Un relevé de compte courant s'importe dans un compte existant : créez-le dans Paramètres › Comptes. Les comptes Trade Republic peuvent être créés à l'import."
          :actions="[{ label: 'Paramètres', color: 'info', variant: 'solid', to: '/parametres', onClick: () => { open = false } }]"
        />

        <div class="flex items-center gap-3">
          <UButton
            icon="i-lucide-file-up"
            :label="fileName ? 'Choisir un autre fichier' : 'Choisir un fichier CSV'"
            color="neutral"
            variant="subtle"
            @click="fileInput?.click()"
          />
          <span
            v-if="fileName"
            class="truncate text-sm text-muted"
          >{{ fileName }}</span>
          <input
            ref="fileInput"
            type="file"
            accept=".csv,text/csv"
            class="hidden"
            @change="onFileChange"
          >
        </div>

        <UAlert
          v-if="parseError"
          icon="i-lucide-triangle-alert"
          color="error"
          variant="subtle"
          title="Fichier refusé"
          :description="parseError"
        />

        <template v-if="statement">
          <div class="space-y-1 text-sm">
            <p class="font-medium text-highlighted">
              {{ FORMAT_LABELS[statement.format] }} — {{ statement.transactions.length }} opération{{ statement.transactions.length > 1 ? 's' : '' }}
            </p>
            <p
              v-if="preview"
              class="text-muted"
            >
              {{ preview.fresh }} nouvelle{{ preview.fresh > 1 ? 's' : '' }}
              · {{ preview.duplicates }} déjà présente{{ preview.duplicates > 1 ? 's' : '' }}
              <template v-if="preview.skipped">
                · {{ preview.skipped }} sans compte de destination
              </template>
            </p>
          </div>

          <UFormField
            v-if="statement.format === 'lcl'"
            label="Compte de destination"
          >
            <USelect
              v-model="lclAccountId"
              :items="lclAccounts.map(a => ({ label: a.name, value: a.id }))"
              placeholder="Aucun compte courant"
              class="w-full"
            />
          </UFormField>

          <UAlert
            v-if="statement.format === 'trade_republic' && missingTrRefs.length > 0"
            icon="i-lucide-triangle-alert"
            color="warning"
            variant="subtle"
            title="Comptes Trade Republic manquants"
            :description="`Ce fichier contient des opérations de comptes absents (${missingTrRefs.join(', ')}).`"
            :actions="[{ label: 'Créer ces comptes', color: 'warning', variant: 'solid', onClick: onCreateTrAccounts }]"
          />

          <UAlert
            v-if="statement.balanceCheck"
            :icon="statement.balanceCheck.consistent ? 'i-lucide-circle-check' : 'i-lucide-triangle-alert'"
            :color="statement.balanceCheck.consistent ? 'success' : 'warning'"
            variant="subtle"
            :title="statement.balanceCheck.consistent ? 'Relevé complet : les soldes concordent' : 'Les soldes ne concordent pas'"
            :description="statement.balanceCheck.consistent
              ? `${formatCents(statement.balanceCheck.opening.amount)} au ${formatDate(statement.balanceCheck.opening.date)} → ${formatCents(statement.balanceCheck.closing.amount)} au ${formatDate(statement.balanceCheck.closing.date)}.`
              : `Solde final attendu ${formatCents(statement.balanceCheck.closing.amount)}, recalculé ${formatCents(statement.balanceCheck.computedClosing)} : le relevé est peut-être incomplet.`"
          />

          <UAlert
            v-if="statement.unknownTypes.length > 0"
            icon="i-lucide-triangle-alert"
            color="warning"
            variant="subtle"
            title="Types d'opérations inconnus"
            :description="`Importés tels quels, à vérifier : ${statement.unknownTypes.join(', ')}.`"
          />

          <UAlert
            v-if="statement.issues.length > 0"
            icon="i-lucide-triangle-alert"
            color="warning"
            variant="subtle"
            :title="`${statement.issues.length} ligne${statement.issues.length > 1 ? 's' : ''} ignorée${statement.issues.length > 1 ? 's' : ''}`"
            :description="statement.issues.slice(0, 3).map(i => `Ligne ${i.line} : ${i.message}`).join(' ')"
          />
        </template>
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
          label="Importer"
          icon="i-lucide-download"
          :disabled="!canImport"
          :loading="importing"
          @click="onImport"
        />
      </div>
    </template>
  </UModal>
</template>
