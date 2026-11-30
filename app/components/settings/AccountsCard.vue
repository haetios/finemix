<script setup lang="ts">
import type { Account } from '~/types/finance'
import { accountBalance, reconciliationGap } from '~/utils/balances'
import { acceptsBalanceAdjustment, acceptsManualEntries, deleteAccount, reconcileBalance } from '~/utils/ledger'

const { db, accounts, transactions, categories } = useLedger()
/** Compte-titres : montant investi (apports nets, hors plus-values et intérêts) au lieu des seules espèces. */
const { performances } = usePortfolio()
const investedBy = computed(() => new Map(performances.value
  .filter(row => row.account.type === 'brokerage')
  .map(row => [row.account.id, row.performance.netContributions])))
const toast = useToast()

const MODE_LABELS = { statement: 'Solde des relevés', transactions: 'Solde calculé', transfers: 'Solde calculé (virements)' } as const

const rows = computed(() => accounts.value
  .map(account => ({
    account,
    balance: accountBalance(account, transactions.value, categories.value, accounts.value),
    /** Compte à relevé avec solde de départ : solde d'après les opérations et écart avec la banque. */
    check: reconciliationGap(account, transactions.value),
    /** Opérations en attente (déjà dans le budget, pas encore dans le solde de la banque). */
    pending: transactions.value.filter(t => t.pending && t.accountId === account.id).reduce((sum, t) => sum + t.amount, 0)
  }))
  .sort((a, b) => Number(b.account.includeInBudget) - Number(a.account.includeInBudget) || a.account.name.localeCompare(b.account.name, 'fr')))

const formOpen = ref(false)
const editing = ref<Account>()
const discreet = useDiscreet()
function openForm(account?: Account) {
  if (discreet.blocked()) return
  editing.value = account
  formOpen.value = true
}

async function onReconcile(account: Account) {
  if (discreet.blocked()) return
  try {
    const gap = await reconcileBalance(db, account.id)
    toast.add(gap === 0
      ? { title: 'Aucun écart', color: 'neutral', icon: 'i-lucide-check' }
      : { title: 'Écart enregistré', description: `${gap > 0 ? '+' : ''}${formatCents(gap)} en « Écart de rapprochement » (compté dans le budget).`, color: 'success', icon: 'i-lucide-scale' })
  } catch (e) {
    toast.add({ title: 'Ajustement impossible', description: e instanceof Error ? e.message : String(e), color: 'error', icon: 'i-lucide-triangle-alert' })
  }
}

/** Intérêts : ajuster le solde ou saisir un montant (comptes d'épargne hors budget). */
const entryOpen = ref(false)
const entryMode = ref<'adjust' | 'interest'>('adjust')
const entryAccount = ref<Account>()
function openEntry(account: Account, mode: 'adjust' | 'interest') {
  if (discreet.blocked()) return
  entryAccount.value = account
  entryMode.value = mode
  entryOpen.value = true
}

const deleteOpen = ref(false)
const deleting = ref<Account>()
const deleteCount = computed(() => deleting.value ? transactions.value.filter(t => t.accountId === deleting.value!.id).length : 0)
function askDelete(account: Account) {
  deleting.value = account
  deleteOpen.value = true
}
async function onDelete() {
  if (!deleting.value) return
  await deleteAccount(db, deleting.value.id)
  toast.add({ title: 'Compte supprimé', color: 'success', icon: 'i-lucide-check' })
  deleteOpen.value = false
}
</script>

<template>
  <SettingsCard
    id="accounts"
    title="Comptes"
    description="Le budget ne prend en compte que les comptes marqués « Budget »."
  >
    <template #actions>
      <UButton
        icon="i-lucide-plus"
        label="Ajouter"
        color="neutral"
        variant="subtle"
        size="sm"
        @click="openForm()"
      />
    </template>

    <p
      v-if="accounts.length === 0"
      class="text-sm text-muted"
    >
      Aucun compte. Ajoutez-en un, ou importez un export Trade Republic : ses comptes (espèces, PEA) seront proposés à l'import.
    </p>

    <ul
      v-else
      class="divide-y divide-default"
    >
      <li
        v-for="{ account, balance, check, pending } in rows"
        :key="account.id"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0"
      >
        <!-- Téléphone : nom sur toute la largeur, puis solde et actions. -->
        <div class="w-full min-w-0 sm:w-auto sm:flex-1">
          <p class="flex items-center gap-2 font-medium text-highlighted">
            <span class="truncate">{{ account.name }}</span>
            <UBadge
              v-if="account.includeInBudget"
              label="Budget"
              size="sm"
              variant="subtle"
            />
          </p>
          <p class="text-xs text-muted">
            {{ MODE_LABELS[account.balanceMode] }}
            <template v-if="balance.at">
              · au {{ formatDate(balance.at) }}
            </template>
            <span
              v-if="account.balanceMode === 'transfers' && account.initialBalance === undefined"
              class="text-warning"
            > · solde initial à renseigner</span>
          </p>
          <p
            v-if="pending"
            class="text-xs text-muted"
          >
            En attente {{ formatCents(pending) }} → <strong class="text-default">{{ formatCents(balance.amount + pending) }}</strong> après comptabilisation
          </p>
          <p
            v-if="check"
            class="text-xs"
            :class="check.gap === 0 ? 'text-success' : 'text-warning'"
          >
            D'après vos opérations : {{ formatCents(check.operations) }}
            <template v-if="check.gap !== 0">
              · écart {{ check.gap > 0 ? '+' : '' }}{{ formatCents(check.gap) }}
              <UButton
                label="Ajuster"
                size="xs"
                color="warning"
                variant="link"
                class="p-0"
                @click="onReconcile(account)"
              />
            </template>
            <template v-else>
              · aucun écart
            </template>
          </p>
        </div>
        <span
          v-if="investedBy.has(account.id)"
          class="mr-auto text-left sm:mr-0 sm:text-right"
        >
          <span class="block font-semibold text-highlighted tabular-nums">{{ formatCents(Math.round(investedBy.get(account.id)!)) }}</span>
          <span class="block text-xs text-muted">investis</span>
        </span>
        <span
          v-else
          class="mr-auto font-semibold text-highlighted tabular-nums sm:mr-0"
        >{{ formatCents(balance.amount) }}</span>
        <div class="flex gap-1">
          <!-- Compte-titres : seulement le montant investi ici (gains et intérêts dans Patrimoine). -->
          <template v-if="acceptsManualEntries(account) && account.type !== 'brokerage'">
            <UTooltip
              v-if="acceptsBalanceAdjustment(account)"
              text="Ajuster le solde (solde réel de la banque)"
            >
              <UButton
                icon="i-lucide-scale"
                color="neutral"
                variant="ghost"
                size="sm"
                aria-label="Ajuster le solde"
                @click="openEntry(account, 'adjust')"
              />
            </UTooltip>
            <UTooltip text="Ajouter des intérêts">
              <UButton
                icon="i-lucide-percent"
                color="neutral"
                variant="ghost"
                size="sm"
                aria-label="Ajouter des intérêts"
                @click="openEntry(account, 'interest')"
              />
            </UTooltip>
          </template>
          <UButton
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Modifier"
            @click="openForm(account)"
          />
          <UButton
            icon="i-lucide-trash-2"
            color="error"
            variant="ghost"
            size="sm"
            aria-label="Supprimer"
            @click="askDelete(account)"
          />
        </div>
      </li>
    </ul>

    <SettingsAccountFormModal
      v-model:open="formOpen"
      :account="editing"
    />
    <SettingsManualEntryModal
      v-model:open="entryOpen"
      :account="entryAccount"
      :mode="entryMode"
    />

    <UModal
      v-model:open="deleteOpen"
      :title="`Supprimer « ${deleting?.name} » ?`"
      :description="`Le compte et ses ${deleteCount} opération${deleteCount > 1 ? 's' : ''} seront supprimés de cet appareil.`"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Annuler"
            color="neutral"
            variant="ghost"
            @click="deleteOpen = false"
          />
          <UButton
            label="Supprimer"
            color="error"
            @click="onDelete"
          />
        </div>
      </template>
    </UModal>
  </SettingsCard>
</template>
