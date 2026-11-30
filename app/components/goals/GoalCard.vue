<script setup lang="ts">
import type { GoalView } from '~/composables/useGoals'
import { formatMonths, goalDeadline, monthsUntil, type MonthlyExpenses } from '~/utils/goals'

const props = defineProps<{
  view: GoalView
  accountNames: Map<string, string>
  /** Comptes partagés avec un autre objectif. */
  shared: Set<string>
  expenses?: MonthlyExpenses
}>()
const emit = defineEmits<{ edit: [], delete: [] }>()

const goal = computed(() => props.view.goal)
const progress = computed(() => props.view.progress)
const isEmergency = computed(() => goal.value.kind === 'emergency')

const STATUS = {
  reached: { label: 'Atteint', color: 'success' },
  on_track: { label: 'Dans les temps', color: 'success' },
  behind: { label: 'En retard', color: 'warning' },
  no_target_date: { label: 'Sans date cible', color: 'neutral' },
  no_progress: { label: 'Pas de progression', color: 'neutral' },
  no_data: { label: 'Pas encore de données', color: 'neutral' }
} as const

const deadline = computed(() => goalDeadline(goal.value))
const remainingMonths = computed(() => (deadline.value ? monthsUntil(toIsoDate(new Date()), deadline.value) : null))
/** `août – oct. 2026` : mois complets pris en compte pour le matelas. */
const monthsRange = computed(() => {
  const months = props.expenses?.months ?? []
  if (months.length === 0) return ''
  const first = formatMonthShort(months[0]!)
  return months.length === 1 ? first : `${first} – ${formatMonthShort(months.at(-1)!)}`
})

const sharedNames = computed(() => goal.value.accountIds.filter(id => props.shared.has(id) && props.accountNames.has(id)).map(id => props.accountNames.get(id)!))
</script>

<template>
  <UCard>
    <div class="space-y-4">
      <div class="flex items-start gap-3">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-lg"
          :style="{ backgroundColor: `${goal.color}22`, color: goal.color }"
        >
          <UIcon
            :name="goal.icon"
            class="size-5"
          />
        </span>
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-center gap-2 font-semibold text-highlighted">
            {{ goal.name }}
            <UBadge
              :label="STATUS[progress.status].label"
              :color="STATUS[progress.status].color"
              variant="subtle"
              size="sm"
            />
          </p>
          <p class="truncate text-xs text-muted">
            {{ goal.accountIds.map(id => accountNames.get(id) ?? 'Compte supprimé').join(' + ') }}
          </p>
        </div>
        <div class="flex gap-1">
          <UButton
            icon="i-lucide-pencil"
            color="neutral"
            variant="ghost"
            size="sm"
            :aria-label="view.virtual ? 'Régler' : 'Modifier'"
            @click="emit('edit')"
          />
          <UButton
            v-if="!isEmergency"
            icon="i-lucide-trash-2"
            color="error"
            variant="ghost"
            size="sm"
            aria-label="Supprimer"
            @click="emit('delete')"
          />
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="flex items-baseline justify-between gap-2">
          <span class="text-xl font-semibold tabular-nums text-highlighted">{{ formatCents(Math.round(progress.current)) }}</span>
          <span
            v-if="progress.status === 'no_data'"
            class="text-sm text-muted"
          >cible calculée après un premier mois complet</span>
          <span
            v-else
            class="text-sm tabular-nums text-muted"
          >sur {{ formatCents(Math.round(progress.target)) }} · {{ Math.round(progress.ratio * 100) }} %</span>
        </div>
        <UProgress
          :model-value="progress.ratio * 100"
          :color="progress.status === 'reached' ? 'success' : 'primary'"
          size="md"
        />
      </div>

      <dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <template v-if="isEmergency && expenses">
          <dt class="text-muted">
            Objectif
          </dt>
          <dd class="text-right tabular-nums sm:text-left">
            {{ goal.months }} mois × {{ formatCents(Math.round(expenses.average)) }}
          </dd>
          <dt
            class="text-muted"
            title="Les derniers mois complets (le mois en cours n'est pas compté)."
          >
            Dépenses moyennes{{ monthsRange ? ` (${monthsRange})` : '' }}
          </dt>
          <dd class="text-right tabular-nums sm:text-left">
            {{ expenses.months.length ? `${formatCents(Math.round(expenses.average))} / mois` : 'pas encore de mois complet' }}
          </dd>
        </template>
        <template v-else-if="deadline">
          <dt class="text-muted">
            Durée cible
          </dt>
          <dd
            class="text-right sm:text-left"
            :title="`Échéance : ${formatDate(deadline)}`"
          >
            {{ formatMonths(goal.years ? goal.years * 12 : remainingMonths!) }}
          </dd>
        </template>
        <template v-if="progress.remaining > 0">
          <dt class="text-muted">
            Rythme actuel
          </dt>
          <dd class="text-right tabular-nums sm:text-left">
            {{ progress.pace === null ? '—' : `${formatCents(Math.round(progress.pace))} / mois` }}
          </dd>
          <dt
            class="text-muted"
            title="Au rythme actuel, prolongé en ligne droite (sans intérêts composés)."
          >
            Atteint dans
          </dt>
          <dd
            class="text-right sm:text-left"
            :title="progress.projectedMonth ? formatMonthLong(progress.projectedMonth) : undefined"
          >
            {{ progress.monthsToReach === null ? '—' : formatMonths(progress.monthsToReach) }}
          </dd>
          <template v-if="progress.requiredMonthly !== null">
            <dt class="text-muted">
              Effort nécessaire
            </dt>
            <dd class="text-right tabular-nums sm:text-left">
              {{ formatCents(Math.round(progress.requiredMonthly)) }} / mois
            </dd>
          </template>
        </template>
      </dl>

      <p
        v-if="sharedNames.length"
        class="text-xs text-warning"
      >
        {{ sharedNames.join(', ') }} : compté aussi dans un autre objectif.
      </p>
      <p
        v-if="view.virtual"
        class="text-xs text-muted"
      >
        Proposé par défaut sur votre livret. Cliquez sur le crayon pour choisir le compte et le nombre de mois.
      </p>
    </div>
  </UCard>
</template>
