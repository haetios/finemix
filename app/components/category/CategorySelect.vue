<script setup lang="ts">
import type { SelectMenuItem } from '@nuxt/ui'
import type { Category, CategoryKind } from '~/types/finance'

const props = withDefaults(defineProps<{
  categories: Category[]
  placeholder?: string
  /** Inclure toutes les catégories (filtre) plutôt que les seules catégories assignables. */
  all?: boolean
}>(), {
  placeholder: 'Choisir une catégorie'
})

const model = defineModel<string | undefined>()

const GROUPS: { kind: CategoryKind, label: string }[] = [
  { kind: 'income', label: 'Entrées' },
  { kind: 'expense', label: 'Dépenses' },
  { kind: 'savings', label: 'Épargne' },
  { kind: 'transfer', label: 'Mouvements internes' }
]

const items = computed<SelectMenuItem[][]>(() => {
  const source = props.all ? props.categories : assignableCategories(props.categories)
  const byId = new Map(props.categories.map(c => [c.id, c]))
  const roots = source.filter(c => !c.parentId).sort((a, b) => a.name.localeCompare(b.name, 'fr'))

  return GROUPS.map(({ kind, label }) => {
    const entries = roots
      .filter(root => root.kind === kind)
      .flatMap(root => [root, ...source.filter(c => c.parentId === root.id).sort((a, b) => a.name.localeCompare(b.name, 'fr'))])
      .map(c => ({
        label: categoryLabel(c, byId),
        value: c.id,
        icon: c.icon,
        color: c.color
      }))
    return entries.length > 0 ? [{ type: 'label', label } as SelectMenuItem, ...entries] : []
  }).filter(group => group.length > 0)
})

const selected = computed(() => props.categories.find(c => c.id === model.value))

/** Pastille d'une entrée de la liste (absente pour les titres de groupe). */
function swatch(item: SelectMenuItem): { color: string, icon: string } | undefined {
  return typeof item === 'object' && item !== null && 'color' in item && typeof item.color === 'string'
    ? { color: item.color, icon: String(item.icon) }
    : undefined
}
</script>

<template>
  <USelectMenu
    v-model="model"
    :items="items"
    value-key="value"
    :placeholder="placeholder"
    :search-input="{ placeholder: 'Rechercher…' }"
    class="w-full"
  >
    <template #leading>
      <span
        v-if="selected"
        class="block size-3 rounded-full"
        :style="{ backgroundColor: selected.color }"
      />
    </template>
    <template #item-leading="{ item }">
      <span
        v-if="swatch(item)"
        class="flex size-5 items-center justify-center rounded-md text-inverted"
        :style="{ backgroundColor: swatch(item)!.color }"
      >
        <UIcon
          :name="swatch(item)!.icon"
          class="size-3.5"
        />
      </span>
    </template>
  </USelectMenu>
</template>
