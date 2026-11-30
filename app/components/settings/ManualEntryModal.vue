<script setup lang="ts">
import type { Account } from '~/types/finance'
import { accountBalanceAt, initialBalanceDateOf } from '~/utils/balances'
import { addManualEntry, adjustBalance } from '~/utils/ledger'
import { parseAmount } from '~/utils/money'

/**
 * Intérêts d'un compte d'épargne (cf. docs/plan.md, phase 7c) :
 * - `adjust` : saisir le solde réel affiché par la banque ; l'écart avec le
 *   solde calculé est enregistré (intérêts si positif, ajustement sinon) ;
 * - `interest` : saisir directement le montant des intérêts.
 */
const props = defineProps<{
  account?: Account
  mode: 'adjust' | 'interest'
}>()

const open = defineModel<boolean>('open', { default: false })

const { db, accounts, transactions, categories } = useLedger()
const toast = useToast()

const form = reactive({ date: '', amount: '' })
const saving = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) return
  form.date = toIsoDate(new Date())
  form.amount = ''
})

const cents = computed(() => (form.amount.trim() === '' ? undefined : parseAmount(form.amount.replace('.', ','), ',')))
const amountError = computed(() => (form.amount.trim() !== '' && cents.value === undefined ? 'Montant invalide (ex. 3052,40).' : undefined))

/** Solde calculé par Finemix à la date choisie. */
const computedBalance = computed(() => (props.account && form.date
  ? accountBalanceAt(props.account, transactions.value, categories.value, accounts.value, form.date)
  : undefined))
/** Premier ajustement : le compte n'a pas de solde initial, le solde saisi le devient. */
const since = computed(() => (props.account ? initialBalanceDateOf(props.account) : undefined))
const initializing = computed(() => props.mode === 'adjust' && (props.account?.initialBalance === undefined || form.date === since.value))
/** Date déjà couverte par le solde initial (refusée, sauf ajustement à sa date même). */
const dateError = computed(() => (since.value && form.date && (props.mode === 'interest' ? form.date <= since.value : form.date < since.value)
  ? `Date déjà comprise dans le solde initial du ${formatDate(since.value)}.`
  : undefined))
const gap = computed(() => (props.mode === 'adjust' && !initializing.value && cents.value !== undefined && computedBalance.value !== undefined
  ? cents.value - computedBalance.value
  : undefined))

const canSave = computed(() => Boolean(props.account && form.date && cents.value !== undefined && !amountError.value && !dateError.value
  && (props.mode === 'adjust' || cents.value > 0)))

async function onSave() {
  if (!props.account || cents.value === undefined) return
  saving.value = true
  try {
    if (props.mode === 'adjust') {
      const { gap: difference, initialized } = await adjustBalance(db, props.account.id, form.date, cents.value)
      toast.add(initialized
        ? { title: 'Solde initial enregistré', description: `${props.account.name} : ${formatCents(cents.value)} au ${formatDate(form.date)}.`, color: 'success', icon: 'i-lucide-check' }
        : difference === 0
          ? { title: 'Solde déjà à jour', description: 'Aucun écart avec le solde calculé.', color: 'neutral', icon: 'i-lucide-check' }
          : { title: difference > 0 ? 'Intérêts enregistrés' : 'Ajustement enregistré', description: `${difference > 0 ? '+' : ''}${formatCents(difference)} sur ${props.account.name}.`, color: 'success', icon: 'i-lucide-check' })
    } else {
      await addManualEntry(db, { accountId: props.account.id, date: form.date, amount: cents.value, kind: 'interest' })
      toast.add({ title: 'Intérêts enregistrés', description: `${formatCents(cents.value)} sur ${props.account.name}.`, color: 'success', icon: 'i-lucide-check' })
    }
    open.value = false
  } catch (e) {
    toast.add({ title: 'Enregistrement impossible', description: e instanceof Error ? e.message : String(e), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="mode === 'adjust' ? `Ajuster le solde — ${account?.name ?? ''}` : `Ajouter des intérêts — ${account?.name ?? ''}`"
    :description="mode === 'adjust'
      ? 'Recopiez le solde affiché par votre banque : l\'écart avec le solde calculé est enregistré (intérêts s\'il est positif).'
      : 'Montant des intérêts versés sur ce compte (ex. au 31 décembre pour un Livret A).'"
  >
    <template #body>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField
          label="Date"
          :error="dateError"
        >
          <UInput
            v-model="form.date"
            type="date"
            class="w-full"
          />
        </UFormField>
        <UFormField
          :label="mode === 'adjust' ? 'Solde réel (€)' : 'Intérêts (€)'"
          :error="amountError"
        >
          <UInput
            v-model="form.amount"
            inputmode="decimal"
            placeholder="0,00"
            autofocus
            class="w-full"
          />
        </UFormField>
      </div>
      <p
        v-if="initializing"
        class="mt-4 text-sm text-muted"
      >
        {{ account?.initialBalance === undefined ? 'Ce compte n\'a pas encore de solde initial : le solde saisi le devient' : 'Même date que le solde initial : le solde saisi le remplace' }} (aucun intérêt enregistré). Les prochains ajustements enregistreront l'écart.
      </p>
      <dl
        v-else-if="mode === 'adjust' && computedBalance !== undefined"
        class="mt-4 grid grid-cols-2 gap-y-1 text-sm"
      >
        <dt class="text-muted">
          Solde calculé par Finemix
        </dt>
        <dd class="text-right tabular-nums">
          {{ formatCents(computedBalance) }}
        </dd>
        <template v-if="gap !== undefined">
          <dt class="text-muted">
            Écart enregistré
          </dt>
          <dd
            class="text-right font-medium tabular-nums"
            :class="gap > 0 ? 'text-success' : gap < 0 ? 'text-warning' : 'text-muted'"
          >
            {{ gap === 0 ? 'aucun' : `${gap > 0 ? '+' : ''}${formatCents(gap)} (${gap > 0 ? 'intérêts' : 'ajustement'})` }}
          </dd>
        </template>
      </dl>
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
