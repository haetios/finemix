<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Transaction } from '~/types/finance'
import { foldText } from '~/utils/labels'

const route = useRoute()
const router = useRouter()
const { pending, error, accounts, categories, rules, transactions, merchantNames, nameOf, accountsById, categoriesById } = useLedger()

// --- Filtres (synchronisés avec l'URL, pour les liens depuis le Budget) ---------

const search = ref('')
const accountId = ref<string>()
const categoryId = ref<string>()
const from = ref<string>()
const to = ref<string>()

function readQuery() {
  const q = route.query
  const str = (v: unknown) => typeof v === 'string' && v !== '' ? v : undefined
  search.value = str(q.q) ?? ''
  accountId.value = str(q.account)
  categoryId.value = str(q.category)
  from.value = str(q.from)
  to.value = str(q.to)
}
readQuery()
watch(() => route.query, readQuery)

watch([search, accountId, categoryId, from, to], () => {
  const query = Object.fromEntries(Object.entries({
    q: search.value || undefined,
    account: accountId.value,
    category: categoryId.value,
    from: from.value,
    to: to.value
  }).filter(([, v]) => v !== undefined))
  router.replace({ query })
})

const ALL = '__all__'
const accountItems = computed(() => [{ label: 'Tous les comptes', value: ALL }, ...accounts.value.map(a => ({ label: a.name, value: a.id }))])
const accountModel = computed({
  get: () => accountId.value ?? ALL,
  set: (value: string) => {
    accountId.value = value === ALL ? undefined : value
  }
})

const monthItems = computed(() => {
  const months = [...new Set(transactions.value.map(t => monthKey(t.date)))].sort().reverse()
  return [{ label: 'Toutes les dates', value: ALL }, ...months.map(m => ({ label: formatMonthShort(m), value: m }))]
})
const monthModel = computed({
  get: () => {
    if (!from.value && !to.value) return ALL
    if (from.value && to.value && from.value === `${monthKey(from.value)}-01` && to.value === lastDayOfMonth(monthKey(from.value))) return monthKey(from.value)
    return undefined
  },
  set: (value: string | undefined) => {
    if (!value || value === ALL) {
      from.value = undefined
      to.value = undefined
    } else {
      from.value = `${value}-01`
      to.value = lastDayOfMonth(value)
    }
  }
})
const customRange = computed(() => monthModel.value === undefined && (from.value || to.value))

const filtered = computed(() => {
  // Mode discret : pas de recherche (les résultats révéleraient les libellés).
  const needle = isMasked() ? '' : foldText(search.value)
  const selected = categoryId.value
  const categoryIds = selected
    ? new Set([selected, ...categories.value.filter(c => c.parentId === selected).map(c => c.id)])
    : undefined

  return transactions.value
    .filter(t =>
      (!accountId.value || t.accountId === accountId.value)
      && (!categoryIds || categoryIds.has(t.categoryId))
      && (!from.value || t.date >= from.value)
      && (!to.value || t.date <= to.value)
      && (!needle || foldText(t.rawLabel).includes(needle) || t.merchantKey.includes(needle) || foldText(nameOf(t)).includes(needle)))
    // Opérations en attente regroupées en tête, puis par date.
    .sort((a, b) => Number(!!b.pending) - Number(!!a.pending)
      || b.date.localeCompare(a.date) || b.bookingDate.localeCompare(a.bookingDate) || a.id.localeCompare(b.id))
})

const total = computed(() => filtered.value.reduce((sum, t) => sum + t.amount, 0))

const PAGE = 100
const limit = ref(PAGE)
watch(filtered, () => {
  limit.value = PAGE
})
const visible = computed(() => filtered.value.slice(0, limit.value))

const hasFilters = computed(() => Boolean(search.value || accountId.value || categoryId.value || from.value || to.value))
function clearFilters() {
  search.value = ''
  accountId.value = undefined
  categoryId.value = undefined
  from.value = undefined
  to.value = undefined
}

// --- Tableau ----------------------------------------------------------------------

const columns: TableColumn<Transaction>[] = [
  { accessorKey: 'date', header: 'Date' },
  { accessorKey: 'rawLabel', header: 'Libellé' },
  { accessorKey: 'accountId', header: 'Compte' },
  { accessorKey: 'categoryId', header: 'Catégorie' },
  { accessorKey: 'amount', header: () => h('span', { class: 'block text-right' }, 'Montant') }
]

const SOURCE_HINTS: Record<Transaction['categorySource'], string | undefined> = {
  manual: 'Classée à la main',
  rule: 'Classée par une règle',
  transfer: 'Virement entre vos comptes',
  default: undefined
}

// --- Modales ------------------------------------------------------------------------

const importOpen = ref(false)
const categorizeOpen = ref(false)
const selectedTx = ref<Transaction>()

/**
 * Opérations importées depuis la dernière visite de la page (mémorisée sur
 * l'appareil) : surlignées jusqu'à ce qu'on quitte la page.
 */
const SEEN_KEY = 'finemix-transactions-seen'
function readSeen(): string | undefined {
  try {
    return localStorage.getItem(SEEN_KEY) ?? undefined
  } catch {
    return undefined
  }
}
const seenBefore = readSeen()
const isNew = (tx: Transaction) => Boolean(seenBefore && tx.importedAt && tx.importedAt > seenBefore)
const newCount = computed(() => transactions.value.filter(isNew).length)
/** Style d'une ligne : nouvelle (surlignée) ou en attente (atténuée, en italique). */
const rowClass = (tx: Transaction) => [isNew(tx) ? 'bg-primary/10' : '', tx.pending ? 'italic opacity-75' : ''].join(' ')
const tableMeta = { class: { tr: (row: { original: Transaction }) => rowClass(row.original) } }
onBeforeUnmount(() => {
  try {
    localStorage.setItem(SEEN_KEY, new Date().toISOString())
  } catch {
    // Stockage indisponible : pas de surbrillance à la prochaine visite.
  }
})

const discreet = useDiscreet()
const toast = useToast()
function openImport() {
  if (!discreet.blocked()) importOpen.value = true
}

function openCategorize(tx: Transaction) {
  if (discreet.blocked()) return
  if (tx.pending) {
    toast.add({ title: 'Opération en attente', description: 'Elle sera classée (règle ou « Dépenses inconnues ») une fois comptabilisée par la banque.', color: 'neutral', icon: 'i-lucide-hourglass' })
    return
  }
  selectedTx.value = tx
  categorizeOpen.value = true
}
</script>

<template>
  <AppPanel
    id="transactions"
    title="Transactions"
  >
    <template #actions>
      <BankSyncButton />
      <UButton
        icon="i-lucide-file-up"
        label="Importer un relevé"
        @click="openImport"
      />
    </template>

    <UAlert
      v-if="error"
      icon="i-lucide-triangle-alert"
      color="error"
      variant="subtle"
      title="Impossible d'accéder aux données locales"
    />

    <UEmpty
      v-else-if="!pending && transactions.length === 0"
      icon="i-lucide-file-up"
      title="Aucune opération"
      description="Importez un export CSV de votre compte LCL ou de Trade Republic pour commencer."
      :actions="[{ label: 'Importer un relevé', icon: 'i-lucide-file-up', onClick: openImport }]"
    />

    <div
      v-else
      class="space-y-4"
    >
      <div class="flex flex-wrap items-center gap-2">
        <UInput
          v-model="search"
          icon="i-lucide-search"
          :placeholder="isMasked() ? 'Recherche indisponible (mode discret)' : 'Rechercher un libellé'"
          :disabled="isMasked()"
          class="w-full sm:w-64"
        />
        <USelect
          v-model="accountModel"
          :items="accountItems"
          class="w-full sm:w-56"
        />
        <div class="w-full sm:w-64">
          <CategorySelect
            v-model="categoryId"
            :categories="categories"
            all
            placeholder="Toutes les catégories"
          />
        </div>
        <USelect
          v-if="!customRange"
          v-model="monthModel"
          :items="monthItems"
          class="w-full sm:w-44"
        />
        <UBadge
          v-else
          color="neutral"
          variant="subtle"
          size="lg"
        >
          {{ from ? formatDate(from) : '…' }} → {{ to ? formatDate(to) : '…' }}
        </UBadge>
        <UButton
          v-if="hasFilters"
          icon="i-lucide-x"
          label="Effacer les filtres"
          color="neutral"
          variant="ghost"
          @click="clearFilters"
        />
      </div>

      <p class="text-sm text-muted">
        {{ filtered.length }} opération{{ filtered.length > 1 ? 's' : '' }} · solde net
        <span
          class="font-medium"
          :class="total < 0 ? 'text-default' : 'text-success'"
        >{{ formatCents(total) }}</span>
      </p>

      <p
        v-if="newCount > 0"
        class="flex items-center gap-2 text-sm text-primary"
      >
        <UIcon name="i-lucide-sparkles" />
        {{ newCount }} nouvelle{{ newCount > 1 ? 's' : '' }} opération{{ newCount > 1 ? 's' : '' }} depuis votre dernière visite (surlignée{{ newCount > 1 ? 's' : '' }}).
      </p>

      <!-- Téléphone : une carte par opération (le tableau couperait catégorie et montant). -->
      <ul class="divide-y divide-default rounded-lg border border-default sm:hidden">
        <li
          v-for="tx in visible"
          :key="tx.id"
          class="px-3 py-2.5"
          :class="rowClass(tx)"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="truncate text-sm font-medium text-highlighted">
                {{ maskText(nameOf(tx)) }}
              </p>
              <p class="truncate text-xs text-muted">
                {{ formatDate(tx.date) }} · {{ accountsById.get(tx.accountId)?.name ?? '—' }}
              </p>
            </div>
            <span
              class="shrink-0 text-sm font-medium whitespace-nowrap tabular-nums"
              :class="tx.amount < 0 ? 'text-highlighted' : 'text-success'"
            >
              <UBadge
                v-if="tx.pending"
                label="En attente"
                color="neutral"
                variant="outline"
                size="sm"
                class="mr-1 not-italic"
              />{{ formatCents(tx.amount) }}</span>
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            class="mt-1 -ml-2 max-w-full"
            :trailing-icon="tx.categorySource === 'manual' ? 'i-lucide-pin' : tx.categorySource === 'transfer' ? 'i-lucide-link' : undefined"
            :aria-label="`Classer : ${categoryLabel(categoriesById.get(tx.categoryId), categoriesById)}`"
            @click="openCategorize(tx)"
          >
            <CategoryBadge
              :category="categoriesById.get(tx.categoryId)"
              :label="categoryLabel(categoriesById.get(tx.categoryId), categoriesById)"
            />
          </UButton>
        </li>
      </ul>

      <UTable
        :data="visible"
        :columns="columns"
        :meta="tableMeta"
        :loading="pending"
        class="hidden rounded-lg border border-default sm:block"
      >
        <template #date-cell="{ row }">
          <span class="whitespace-nowrap text-muted">{{ formatDate(row.original.date) }}</span>
        </template>
        <template #rawLabel-cell="{ row }">
          <div class="max-w-xs min-w-40">
            <p class="truncate font-medium text-highlighted">
              {{ maskText(nameOf(row.original)) }}
            </p>
            <p class="truncate text-xs text-muted">
              {{ maskText(row.original.rawLabel) }}
            </p>
          </div>
        </template>
        <template #accountId-cell="{ row }">
          <span class="whitespace-nowrap text-muted">{{ accountsById.get(row.original.accountId)?.name ?? '—' }}</span>
        </template>
        <template #categoryId-cell="{ row }">
          <UTooltip
            :text="SOURCE_HINTS[row.original.categorySource] ?? 'Cliquer pour classer'"
          >
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              class="max-w-60"
              :trailing-icon="row.original.categorySource === 'manual' ? 'i-lucide-pin' : row.original.categorySource === 'transfer' ? 'i-lucide-link' : undefined"
              @click="openCategorize(row.original)"
            >
              <CategoryBadge
                :category="categoriesById.get(row.original.categoryId)"
                :label="categoryLabel(categoriesById.get(row.original.categoryId), categoriesById)"
              />
            </UButton>
          </UTooltip>
        </template>
        <template #amount-cell="{ row }">
          <span
            class="block text-right font-medium whitespace-nowrap tabular-nums"
            :class="row.original.amount < 0 ? 'text-highlighted' : 'text-success'"
          >
            <UBadge
              v-if="row.original.pending"
              label="En attente"
              color="neutral"
              variant="outline"
              size="sm"
              class="mr-1 not-italic"
            />{{ formatCents(row.original.amount) }}</span>
        </template>
      </UTable>

      <div
        v-if="filtered.length > visible.length"
        class="flex justify-center"
      >
        <UButton
          :label="`Afficher plus (${filtered.length - visible.length} restantes)`"
          color="neutral"
          variant="subtle"
          @click="limit += PAGE"
        />
      </div>
    </div>

    <TransactionsImportModal v-model:open="importOpen" />
    <TransactionsCategorizeModal
      v-model:open="categorizeOpen"
      :transaction="selectedTx"
      :transactions="transactions"
      :accounts="accounts"
      :categories="categories"
      :rules="rules"
      :merchant-names="merchantNames"
    />
  </AppPanel>
</template>
