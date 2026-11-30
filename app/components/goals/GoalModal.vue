<script setup lang="ts">
import type { Goal } from '~/types/finance'
import { DEFAULT_EMERGENCY_MONTHS, saveGoal } from '~/utils/goals'

/**
 * Création ou modification d'un objectif d'épargne, ou réglage du matelas de
 * sécurité (compte et nombre de mois ; la cible découle des dépenses moyennes).
 */
const props = defineProps<{
  goal?: Goal
  /** Matelas proposé par défaut, pas encore enregistré. */
  virtual?: boolean
  emergency?: boolean
  /** Dépenses mensuelles moyennes (centimes), pour afficher la cible du matelas. */
  averageExpenses?: number
}>()
const open = defineModel<boolean>('open', { default: false })

const { db, accounts } = useLedger()
const toast = useToast()

const COLORS = ['#14b8a6', '#22c55e', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899', '#f97316', '#eab308']
const ICONS = ['i-lucide-target', 'i-lucide-house', 'i-lucide-car', 'i-lucide-plane', 'i-lucide-graduation-cap', 'i-lucide-baby', 'i-lucide-gift', 'i-lucide-piggy-bank']

const accountItems = computed(() => [...accounts.value]
  .sort((a, b) => Number(a.includeInBudget) - Number(b.includeInBudget) || a.name.localeCompare(b.name, 'fr'))
  .map(a => ({ label: a.name, value: a.id })))

const form = reactive({ name: '', target: '', years: '', accountIds: [] as string[], months: DEFAULT_EMERGENCY_MONTHS, icon: ICONS[0]!, color: COLORS[0]! })
/** Durée affichée à l'ouverture : la conserver telle quelle garde l'échéance d'origine. */
let initialYears = ''
const busy = ref(false)

/** Durée d'un objectif : saisie en années, ou années restantes (arrondies au supérieur) d'une ancienne date cible. */
function initialYearsOf(goal?: Goal): string {
  if (goal?.years) return String(goal.years)
  if (goal?.targetDate) return String(Math.max(1, Math.ceil(monthsUntil(toIsoDate(new Date()), goal.targetDate) / 12)))
  return ''
}

watch(open, (isOpen) => {
  if (!isOpen) return
  const g = props.goal
  Object.assign(form, {
    name: g?.name ?? '',
    target: g && !props.emergency ? String(g.targetAmount / 100).replace('.', ',') : '',
    years: initialYearsOf(g),
    // Comptes encore existants seulement (un compte a pu être supprimé).
    accountIds: (g?.accountIds ?? []).filter(id => accounts.value.some(a => a.id === id)),
    months: g?.months ?? DEFAULT_EMERGENCY_MONTHS,
    icon: g?.icon ?? ICONS[0],
    color: g?.color ?? COLORS[0]
  })
  initialYears = form.years
})

const yearsValue = computed(() => {
  const text = form.years.trim()
  if (text === '') return undefined
  const value = Number(text)
  return Number.isInteger(value) && value >= 1 && value <= 50 ? value : Number.NaN
})
const yearsError = computed(() => Number.isNaN(yearsValue.value) ? 'Entre 1 et 50 ans.' : undefined)

/** Durée et échéance à enregistrer pour un objectif d'épargne. */
function schedule(): Pick<Goal, 'years' | 'startDate' | 'targetDate'> {
  const g = props.goal && !props.virtual ? props.goal : undefined
  // Ancienne date cible conservée tant que la durée affichée n'est pas modifiée.
  if (g?.targetDate && !g.years && form.years === initialYears) return { targetDate: g.targetDate }
  if (yearsValue.value === undefined || Number.isNaN(yearsValue.value)) return {}
  return { years: yearsValue.value, startDate: g?.startDate ?? toIsoDate(new Date()) }
}

const targetCents = computed(() => {
  const value = parseAmount(form.target.replace(/\s/g, '').replace('.', ','), ',')
  return value !== undefined && value > 0 ? value : undefined
})
const monthsValid = computed(() => Number.isInteger(form.months) && form.months >= 1 && form.months <= 36)
const knownAccount = (id: string) => accounts.value.some(a => a.id === id)
const canSave = computed(() => props.emergency
  ? monthsValid.value && form.accountIds.length === 1 && knownAccount(form.accountIds[0]!)
  : form.name.trim() !== '' && targetCents.value !== undefined && form.accountIds.length > 0 && !yearsError.value)

/** Matelas : un seul compte. */
const emergencyAccount = computed({
  get: () => form.accountIds[0] ?? '',
  set: (id: string) => {
    form.accountIds = id ? [id] : []
  }
})

async function onSave() {
  if (!canSave.value) return
  busy.value = true
  try {
    const accountIds = [...form.accountIds]
    const base = props.emergency
      ? { kind: 'emergency' as const, name: props.goal?.name ?? 'Matelas de sécurité', targetAmount: 0, months: form.months, accountIds, icon: props.goal?.icon ?? 'i-lucide-shield-check', color: props.goal?.color ?? '#14b8a6' }
      : { kind: 'savings' as const, name: form.name.trim(), targetAmount: targetCents.value!, accountIds, icon: form.icon, color: form.color, ...schedule() }
    await saveGoal(db, base, props.goal && !props.virtual ? props.goal.id : undefined)
    open.value = false
    toast.add({ title: props.emergency ? 'Matelas de sécurité enregistré' : 'Objectif enregistré', color: 'success', icon: 'i-lucide-check' })
  } catch (error) {
    toast.add({ title: 'Enregistrement impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="emergency ? 'Matelas de sécurité' : goal ? 'Modifier l\'objectif' : 'Nouvel objectif'"
    :description="emergency ? 'Le montant à mettre de côté couvre vos dépenses moyennes des 3 derniers mois complets, pendant le nombre de mois choisi.' : 'La progression suit la valeur des comptes associés (titres compris).'"
  >
    <template #body>
      <form
        class="grid gap-3 sm:grid-cols-2"
        @submit.prevent="onSave"
      >
        <template v-if="emergency">
          <UFormField
            label="Compte du matelas"
            class="sm:col-span-2"
          >
            <USelect
              v-model="emergencyAccount"
              :items="accountItems"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Nombre de mois à couvrir"
            :error="monthsValid ? undefined : 'Entre 1 et 36 mois.'"
          >
            <UInputNumber
              v-model="form.months"
              :min="1"
              :max="36"
              class="w-full"
            />
          </UFormField>
          <div class="flex flex-col justify-end text-sm">
            <span class="text-muted">À mettre de côté</span>
            <span class="font-semibold tabular-nums text-highlighted">
              {{ formatCents(Math.round((averageExpenses ?? 0) * (monthsValid ? form.months : 0))) }}
            </span>
          </div>
        </template>

        <template v-else>
          <UFormField
            label="Nom"
            class="sm:col-span-2"
          >
            <UInput
              v-model="form.name"
              placeholder="Apport immobilier"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Montant cible (€)">
            <UInput
              v-model="form.target"
              inputmode="decimal"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Durée (années)"
            help="Facultative, de 1 à 50 ans."
            :error="yearsError"
          >
            <UInput
              v-model="form.years"
              inputmode="numeric"
              placeholder="30"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Comptes associés"
            class="sm:col-span-2"
          >
            <USelectMenu
              v-model="form.accountIds"
              :items="accountItems"
              value-key="value"
              multiple
              placeholder="Choisir les comptes"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Apparence"
            class="sm:col-span-2"
          >
            <div class="flex flex-wrap items-center gap-1">
              <UButton
                v-for="icon in ICONS"
                :key="icon"
                :icon="icon"
                :color="form.icon === icon ? 'primary' : 'neutral'"
                :variant="form.icon === icon ? 'solid' : 'ghost'"
                size="sm"
                :aria-label="icon"
                @click="form.icon = icon"
              />
              <span class="mx-2 h-5 w-px bg-default" />
              <button
                v-for="color in COLORS"
                :key="color"
                type="button"
                class="size-6 rounded-full ring-offset-2 ring-offset-default"
                :class="form.color === color ? 'ring-2 ring-primary' : ''"
                :style="{ backgroundColor: color }"
                :aria-label="`Couleur ${color}`"
                @click="form.color = color"
              />
            </div>
          </UFormField>
        </template>
        <button
          type="submit"
          class="hidden"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton
          label="Enregistrer"
          :loading="busy"
          :disabled="!canSave"
          @click="onSave"
        />
      </div>
    </template>
  </UModal>
</template>
