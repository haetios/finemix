<script setup lang="ts">
import type { Goal } from '~/types/finance'
import { deleteGoal } from '~/utils/goals'

const { db, ready, accounts, expenses, emergency, savingsGoals, shared, monthLimits, refreshToday } = useGoals()
const toast = useToast()

/** Recalcul instantané : l'icône tourne un court instant pour le montrer. */
const refreshing = ref(false)
function onRefresh() {
  refreshToday()
  refreshing.value = true
  setTimeout(() => (refreshing.value = false), 600)
}

const accountNames = computed(() => new Map(accounts.value.map(a => [a.id, a.name])))

const modalOpen = ref(false)
const editing = ref<Goal>()
const editingEmergency = ref(false)
const editingVirtual = ref(false)

const discreet = useDiscreet()
function openGoal(goal?: Goal, options: { emergency?: boolean, virtual?: boolean } = {}) {
  if (discreet.blocked()) return
  editing.value = goal
  editingEmergency.value = options.emergency ?? false
  editingVirtual.value = options.virtual ?? false
  modalOpen.value = true
}

const deleteOpen = ref(false)
const deleting = ref<Goal>()
async function onDelete() {
  if (!deleting.value) return
  await deleteGoal(db, deleting.value.id)
  deleteOpen.value = false
  toast.add({ title: 'Objectif supprimé', color: 'neutral', icon: 'i-lucide-trash-2' })
}
</script>

<template>
  <AppPanel
    id="objectifs"
    title="Objectifs"
  >
    <template #actions>
      <UButton
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="outline"
        aria-label="Actualiser"
        title="Recalculer avec la date du jour (page restée ouverte)"
        :loading="refreshing"
        @click="onRefresh"
      >
        <span class="hidden sm:inline">Actualiser</span>
      </UButton>
      <UButton
        icon="i-lucide-plus"
        aria-label="Nouvel objectif"
        @click="openGoal()"
      >
        <span class="hidden sm:inline">Nouvel objectif</span>
      </UButton>
    </template>

    <div
      v-if="ready"
      class="mx-auto flex w-full max-w-5xl flex-col gap-6"
    >
      <div class="grid gap-4 lg:grid-cols-2">
        <GoalsGoalCard
          v-if="emergency"
          :view="emergency"
          :account-names="accountNames"
          :shared="shared"
          :expenses="expenses"
          @edit="openGoal(emergency.goal, { emergency: true, virtual: emergency.virtual })"
        />
        <UCard v-else>
          <div class="flex flex-col items-start gap-3">
            <p class="font-semibold text-highlighted">
              Matelas de sécurité
            </p>
            <p class="text-sm text-muted">
              Aucun livret trouvé. Choisissez le compte qui sert de matelas de sécurité.
            </p>
            <UButton
              label="Choisir un compte"
              icon="i-lucide-shield-check"
              :disabled="accounts.length === 0"
              @click="openGoal(undefined, { emergency: true, virtual: true })"
            />
          </div>
        </UCard>

        <GoalsGoalCard
          v-for="item in savingsGoals"
          :key="item.goal.id"
          :view="item"
          :account-names="accountNames"
          :shared="shared"
          @edit="openGoal(item.goal)"
          @delete="deleting = item.goal; deleteOpen = true"
        />

        <button
          v-if="savingsGoals.length === 0"
          type="button"
          class="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-default text-sm text-muted hover:bg-elevated/50"
          @click="openGoal()"
        >
          <UIcon
            name="i-lucide-target"
            class="size-6"
          />
          Ajouter un objectif d'épargne (apport immobilier, voyage…)
        </button>
      </div>

      <UCard>
        <template #header>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              Plafonds du mois
            </h2>
            <ULink
              to="/parametres/categories"
              class="text-sm"
            >
              Définir les plafonds
            </ULink>
          </div>
        </template>
        <GoalsLimitGauges
          v-if="monthLimits.length"
          :usages="monthLimits"
        />
        <p
          v-else
          class="text-sm text-muted"
        >
          Aucun plafond. Fixez un plafond mensuel sur une catégorie de dépenses (Paramètres → Catégories) pour suivre sa consommation ici.
        </p>
      </UCard>
    </div>

    <GoalsGoalModal
      v-model:open="modalOpen"
      :goal="editing"
      :emergency="editingEmergency"
      :virtual="editingVirtual"
      :average-expenses="expenses.average"
    />

    <UModal
      v-model:open="deleteOpen"
      title="Supprimer l'objectif ?"
      :description="deleting ? `« ${deleting.name} » sera supprimé. Vos comptes et opérations ne sont pas modifiés.` : undefined"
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
  </AppPanel>
</template>
