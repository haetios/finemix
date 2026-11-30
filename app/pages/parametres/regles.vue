<script setup lang="ts">
import type { Rule, RuleMatchType } from '~/types/finance'
import { compareRules, isValidRegex, previewRule } from '~/utils/categorize'
import { buildRule, deleteRule, saveRule } from '~/utils/ledger'

const { db, accounts, categories, rules, transactions, accountsById, categoriesById } = useLedger()
const toast = useToast()

const MATCH_LABELS: Record<RuleMatchType, string> = { merchantKey: 'Libellé identique', contains: 'Libellé contenant', regex: 'Expression régulière' }
const DIRECTION_LABELS: Record<Rule['direction'], string> = { in: 'Entrées', out: 'Dépenses', any: 'Toutes' }

const usage = computed(() => {
  const counts = new Map<string, number>()
  for (const tx of transactions.value) if (tx.ruleId) counts.set(tx.ruleId, (counts.get(tx.ruleId) ?? 0) + 1)
  return counts
})

const sorted = computed(() => [...rules.value].sort(compareRules))

// --- Édition ------------------------------------------------------------------------

const formOpen = ref(false)
const editing = ref<Rule>()
const form = reactive({ type: 'merchantKey' as RuleMatchType, value: '', direction: 'out' as Rule['direction'], categoryId: undefined as string | undefined, accountId: '__all__' })
const saving = ref(false)

const discreet = useDiscreet()
function openForm(rule: Rule) {
  if (discreet.blocked()) return
  editing.value = rule
  form.type = rule.match.type
  form.value = rule.match.value
  form.direction = rule.direction
  form.categoryId = rule.categoryId
  form.accountId = rule.accountId ?? '__all__'
  formOpen.value = true
}

const regexError = computed(() => form.type === 'regex' && !isValidRegex(form.value) ? 'Expression régulière invalide.' : undefined)

const input = computed(() => form.categoryId && form.value.trim() && !regexError.value
  ? {
      match: { type: form.type, value: form.value },
      direction: form.direction,
      categoryId: form.categoryId,
      accountId: form.accountId === '__all__' ? undefined : form.accountId
    }
  : undefined)

const preview = computed(() => {
  if (!input.value || !editing.value) return undefined
  const candidate = { ...buildRule(rules.value.filter(r => r.id !== editing.value!.id), input.value), id: editing.value.id }
  return previewRule(candidate, transactions.value, { accounts: accounts.value, categories: categories.value, rules: rules.value })
})

async function onSave() {
  if (!input.value || !editing.value) return
  saving.value = true
  try {
    await saveRule(db, input.value, { ruleId: editing.value.id })
    toast.add({ title: 'Règle enregistrée', color: 'success', icon: 'i-lucide-check' })
    formOpen.value = false
  } catch (error) {
    toast.add({ title: 'Enregistrement impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
}

async function onDelete(rule: Rule) {
  await deleteRule(db, rule.id)
  toast.add({ title: 'Règle supprimée', description: 'Les opérations concernées ont été reclassées.', color: 'success', icon: 'i-lucide-check' })
}

const MATCH_ITEMS = Object.entries(MATCH_LABELS).map(([value, label]) => ({ label, value }))
const DIRECTION_ITEMS = Object.entries(DIRECTION_LABELS).map(([value, label]) => ({ label, value }))
const accountItems = computed(() => [{ label: 'Tous les comptes', value: '__all__' }, ...accounts.value.map(a => ({ label: a.name, value: a.id }))])
</script>

<template>
  <AppPanel
    id="regles"
    title="Règles de classement"
  >
    <div class="mx-auto w-full max-w-4xl space-y-6">
      <UButton
        to="/parametres"
        icon="i-lucide-arrow-left"
        label="Paramètres"
        color="neutral"
        variant="link"
        class="px-0"
      />

      <UEmpty
        v-if="rules.length === 0"
        icon="i-lucide-list-checks"
        title="Aucune règle"
        description="Classez une opération depuis la page Transactions : une règle est créée et s'applique à toutes les opérations similaires, passées et futures."
        :actions="[{ label: 'Voir les transactions', to: '/transactions', color: 'neutral', variant: 'subtle' }]"
      />

      <UCard v-else>
        <template #header>
          <p class="text-sm text-muted">
            Appliquées dans cet ordre : règles limitées à un compte, puis expressions régulières, libellés identiques, libellés contenant ; à égalité, la plus récente l'emporte.
          </p>
        </template>
        <ul class="divide-y divide-default">
          <li
            v-for="rule in sorted"
            :key="rule.id"
            class="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div class="min-w-0 flex-1">
              <p class="truncate font-medium text-highlighted">
                {{ maskText(rule.match.value) }}
              </p>
              <p class="text-xs text-muted">
                {{ MATCH_LABELS[rule.match.type] }} · {{ DIRECTION_LABELS[rule.direction] }}
                <template v-if="rule.accountId">
                  · {{ accountsById.get(rule.accountId)?.name }}
                </template>
                · {{ usage.get(rule.id) ?? 0 }} opération{{ (usage.get(rule.id) ?? 0) > 1 ? 's' : '' }}
              </p>
            </div>
            <CategoryBadge
              :category="categoriesById.get(rule.categoryId)"
              :label="categoryLabel(categoriesById.get(rule.categoryId), categoriesById)"
              class="max-w-60 text-sm"
            />
            <div class="flex gap-1">
              <UButton
                icon="i-lucide-pencil"
                color="neutral"
                variant="ghost"
                size="sm"
                aria-label="Modifier"
                @click="openForm(rule)"
              />
              <UButton
                icon="i-lucide-trash-2"
                color="error"
                variant="ghost"
                size="sm"
                aria-label="Supprimer"
                @click="onDelete(rule)"
              />
            </div>
          </li>
        </ul>
      </UCard>
    </div>

    <UModal
      v-model:open="formOpen"
      title="Modifier la règle"
    >
      <template #body>
        <div class="space-y-4">
          <div class="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <UFormField label="Reconnaître par">
              <USelect
                v-model="form.type"
                :items="MATCH_ITEMS"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Motif"
              :error="regexError"
            >
              <UInput
                v-model="form.value"
                class="w-full"
              />
            </UFormField>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="Sens">
              <USelect
                v-model="form.direction"
                :items="DIRECTION_ITEMS"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Compte">
              <USelect
                v-model="form.accountId"
                :items="accountItems"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField label="Catégorie">
            <CategorySelect
              v-model="form.categoryId"
              :categories="categories"
            />
          </UFormField>
          <p
            v-if="preview"
            class="text-sm text-muted"
          >
            <span class="font-medium text-highlighted">{{ preview.matched.length }} opération{{ preview.matched.length > 1 ? 's' : '' }}</span>
            classée{{ preview.matched.length > 1 ? 's' : '' }} par cette règle.
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Annuler"
            color="neutral"
            variant="ghost"
            @click="formOpen = false"
          />
          <UButton
            label="Enregistrer"
            :disabled="!input"
            :loading="saving"
            @click="onSave"
          />
        </div>
      </template>
    </UModal>
  </AppPanel>
</template>
