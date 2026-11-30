<script setup lang="ts">
import type { Category, CategoryKind } from '~/types/finance'
import { deleteCategory, saveCategory } from '~/utils/ledger'

const { db, categories, transactions, rules } = useLedger()
const toast = useToast()

const SECTIONS: { kind: CategoryKind, label: string }[] = [
  { kind: 'income', label: 'Entrées' },
  { kind: 'expense', label: 'Dépenses' },
  { kind: 'savings', label: 'Épargne' },
  { kind: 'transfer', label: 'Mouvements internes (hors budget)' }
]

const usage = computed(() => {
  const counts = new Map<string, number>()
  for (const tx of transactions.value) counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1)
  return counts
})

const tree = computed(() => SECTIONS.map(section => ({
  ...section,
  roots: categories.value
    .filter(c => c.kind === section.kind && !c.parentId)
    .sort((a, b) => Number(Boolean(a.system)) - Number(Boolean(b.system)) || a.name.localeCompare(b.name, 'fr'))
    .map(root => ({
      root,
      children: categories.value.filter(c => c.parentId === root.id).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    }))
})).filter(section => section.roots.length > 0))

const editable = (c: Category) => !c.system && !c.accountId

// --- Formulaire -------------------------------------------------------------------

const formOpen = ref(false)
const editingId = ref<string>()
const form = reactive({ name: '', kind: 'expense' as CategoryKind, parentId: undefined as string | undefined, icon: CATEGORY_ICONS[0] as string, color: CATEGORY_COLORS[0] as string, limit: '' })
const saving = ref(false)

const parentItems = computed(() => [
  { label: 'Aucune (catégorie principale)', value: '__none__' },
  ...categories.value
    .filter(c => !c.parentId && !c.system && c.kind === form.kind && c.id !== editingId.value)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    .map(c => ({ label: c.name, value: c.id }))
])
const parentModel = computed({
  get: () => form.parentId ?? '__none__',
  set: (value: string) => {
    form.parentId = value === '__none__' ? undefined : value
  }
})
const hasChildren = computed(() => Boolean(editingId.value && categories.value.some(c => c.parentId === editingId.value)))

const discreet = useDiscreet()
function openForm(category?: Category, parent?: Category) {
  if (discreet.blocked()) return
  editingId.value = category?.id
  form.name = category?.name ?? ''
  form.kind = category?.kind ?? parent?.kind ?? 'expense'
  form.parentId = category?.parentId ?? parent?.id
  form.icon = category?.icon ?? parent?.icon ?? CATEGORY_ICONS[0]
  form.color = category?.color ?? parent?.color ?? CATEGORY_COLORS[0]
  form.limit = category?.monthlyLimit ? String(category.monthlyLimit / 100).replace('.', ',') : ''
  formOpen.value = true
}

// Une sous-catégorie hérite du type de sa catégorie principale.
watch(() => form.parentId, (parentId) => {
  const parent = categories.value.find(c => c.id === parentId)
  if (parent) form.kind = parent.kind
})

/** Plafond mensuel saisi en euros (vide = aucun plafond). */
const limitCents = computed(() => {
  const text = form.limit.replace(/\s/g, '')
  if (text === '') return undefined
  const value = parseAmount(text.replace('.', ','), ',')
  return value !== undefined && value > 0 ? value : undefined
})
const limitError = computed(() => form.limit.trim() !== '' && limitCents.value === undefined ? 'Montant invalide (ex. 300 ou 250,50).' : undefined)

async function onSave() {
  if (limitError.value) return
  saving.value = true
  try {
    await saveCategory(db, { name: form.name.trim(), kind: form.kind, parentId: form.parentId, icon: form.icon, color: form.color, monthlyLimit: limitCents.value }, editingId.value)
    toast.add({ title: 'Catégorie enregistrée', color: 'success', icon: 'i-lucide-check' })
    formOpen.value = false
  } catch (error) {
    toast.add({ title: 'Enregistrement impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
}

// --- Suppression ------------------------------------------------------------------

const deleteOpen = ref(false)
const deleting = ref<Category>()
const deleteImpact = computed(() => {
  const target = deleting.value
  if (!target) return { transactions: 0, rules: 0, children: 0 }
  const ids = new Set([target.id, ...categories.value.filter(c => c.parentId === target.id).map(c => c.id)])
  return {
    transactions: transactions.value.filter(t => ids.has(t.categoryId)).length,
    rules: rules.value.filter(r => ids.has(r.categoryId)).length,
    children: ids.size - 1
  }
})

async function onDelete() {
  if (!deleting.value) return
  try {
    await deleteCategory(db, deleting.value.id)
    toast.add({ title: 'Catégorie supprimée', color: 'success', icon: 'i-lucide-check' })
  } catch (error) {
    toast.add({ title: 'Suppression impossible', description: error instanceof Error ? error.message : String(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  }
  deleteOpen.value = false
}

const KIND_ITEMS = [
  { label: 'Entrée', value: 'income' },
  { label: 'Dépense', value: 'expense' }
]
</script>

<template>
  <AppPanel
    id="categories"
    title="Catégories"
  >
    <template #actions>
      <UButton
        icon="i-lucide-plus"
        label="Nouvelle catégorie"
        @click="openForm()"
      />
    </template>

    <div class="mx-auto w-full max-w-3xl space-y-6">
      <UButton
        to="/parametres"
        icon="i-lucide-arrow-left"
        label="Paramètres"
        color="neutral"
        variant="link"
        class="px-0"
      />

      <UCard
        v-for="section in tree"
        :key="section.kind"
      >
        <template #header>
          <h2 class="font-semibold text-highlighted">
            {{ section.label }}
          </h2>
        </template>

        <ul class="divide-y divide-default">
          <li
            v-for="{ root, children } in section.roots"
            :key="root.id"
            class="py-2 first:pt-0 last:pb-0"
          >
            <div class="flex items-center gap-2">
              <CategoryBadge
                :category="root"
                class="flex-1 font-medium text-highlighted"
              />
              <span class="text-xs text-muted">{{ usage.get(root.id) ?? 0 }} op.</span>
              <UBadge
                v-if="root.system"
                label="Système"
                color="neutral"
                variant="subtle"
                size="sm"
              />
              <template v-else>
                <UButton
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  aria-label="Ajouter une sous-catégorie"
                  @click="openForm(undefined, root)"
                />
                <UButton
                  icon="i-lucide-pencil"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  aria-label="Modifier"
                  @click="openForm(root)"
                />
                <UButton
                  icon="i-lucide-trash-2"
                  color="error"
                  variant="ghost"
                  size="xs"
                  aria-label="Supprimer"
                  @click="deleting = root; deleteOpen = true"
                />
              </template>
            </div>
            <ul
              v-if="children.length"
              class="mt-1 ml-7 space-y-1"
            >
              <li
                v-for="child in children"
                :key="child.id"
                class="flex items-center gap-2 text-sm"
              >
                <CategoryBadge
                  :category="child"
                  class="flex-1"
                />
                <span class="text-xs text-muted">{{ usage.get(child.id) ?? 0 }} op.</span>
                <template v-if="editable(child)">
                  <UButton
                    icon="i-lucide-pencil"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    aria-label="Modifier"
                    @click="openForm(child)"
                  />
                  <UButton
                    icon="i-lucide-trash-2"
                    color="error"
                    variant="ghost"
                    size="xs"
                    aria-label="Supprimer"
                    @click="deleting = child; deleteOpen = true"
                  />
                </template>
                <UBadge
                  v-else
                  label="Auto"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </li>
            </ul>
          </li>
        </ul>
      </UCard>
    </div>

    <UModal
      v-model:open="formOpen"
      :title="editingId ? 'Modifier la catégorie' : 'Nouvelle catégorie'"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField
            label="Nom"
            required
          >
            <UInput
              v-model="form.name"
              class="w-full"
              autofocus
            />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="Type">
              <USelect
                v-model="form.kind"
                :items="KIND_ITEMS"
                :disabled="Boolean(form.parentId)"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Catégorie principale"
              :help="hasChildren ? 'Elle a des sous-catégories : elle reste principale.' : undefined"
            >
              <USelect
                v-model="parentModel"
                :items="parentItems"
                :disabled="hasChildren"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField
            v-if="form.kind === 'expense'"
            label="Plafond mensuel (€)"
            help="Facultatif. Une jauge suit la dépense du mois (sous-catégories comprises) ; orange à 80 %, rouge au-delà du plafond."
            :error="limitError"
          >
            <UInput
              v-model="form.limit"
              inputmode="decimal"
              placeholder="Aucun"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Icône">
            <div class="flex flex-wrap gap-1">
              <UButton
                v-for="icon in CATEGORY_ICONS"
                :key="icon"
                :icon="icon"
                :color="form.icon === icon ? 'primary' : 'neutral'"
                :variant="form.icon === icon ? 'solid' : 'ghost'"
                size="sm"
                :aria-label="icon"
                @click="form.icon = icon"
              />
            </div>
          </UFormField>
          <UFormField label="Couleur">
            <div class="flex flex-wrap gap-2">
              <button
                v-for="color in CATEGORY_COLORS"
                :key="color"
                type="button"
                class="size-7 rounded-full ring-offset-2 ring-offset-default transition"
                :class="form.color === color ? 'ring-2 ring-inverted' : ''"
                :style="{ backgroundColor: color }"
                :aria-label="`Couleur ${color}`"
                @click="form.color = color"
              />
            </div>
          </UFormField>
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
            :disabled="!form.name.trim()"
            :loading="saving"
            @click="onSave"
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="`Supprimer « ${deleting?.name} » ?`"
    >
      <template #body>
        <p class="text-sm text-muted">
          <template v-if="deleteImpact.children">
            Ses {{ deleteImpact.children }} sous-catégorie{{ deleteImpact.children > 1 ? 's' : '' }} seront aussi supprimées.
          </template>
          {{ deleteImpact.rules }} règle{{ deleteImpact.rules > 1 ? 's' : '' }} supprimée{{ deleteImpact.rules > 1 ? 's' : '' }} ;
          {{ deleteImpact.transactions }} opération{{ deleteImpact.transactions > 1 ? 's' : '' }} reclassée{{ deleteImpact.transactions > 1 ? 's' : '' }} automatiquement.
        </p>
      </template>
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
