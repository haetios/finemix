<script setup lang="ts">
import type { FinemixBackup } from '~/utils/backup'
import type { TableName } from '~/utils/db'
import { ensureCategories } from '~/utils/ledger'

const db = getDb()
const toast = useToast()
const cloud = useCloudSync()

const { data: lastBackupAt } = useLiveQuery(() => getSetting<string>(db, SettingKey.LastBackupAt))

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// --- Export -----------------------------------------------------------------

const exporting = ref(false)

const discreet = useDiscreet()
async function onExport() {
  if (discreet.blocked()) return
  exporting.value = true
  try {
    const now = new Date()
    const backup = await createBackup(db, now)
    downloadJson(backupFileName(toIsoDate(now)), backup)
    await setSetting(db, SettingKey.LastBackupAt, backup.exportedAt)
    toast.add({
      title: 'Sauvegarde exportée',
      description: 'Conservez ce fichier en lieu sûr : il contient toutes vos données financières, en clair.',
      color: 'success',
      icon: 'i-lucide-check'
    })
  } catch (error) {
    toast.add({ title: 'Échec de l\'export', description: errorMessage(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    exporting.value = false
  }
}

// --- Restauration -------------------------------------------------------------

const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const pendingBackup = shallowRef<FinemixBackup>()
const confirmOpen = ref(false)
const restoring = ref(false)

const SUMMARY_LABELS: Partial<Record<TableName, string>> = {
  accounts: 'Comptes',
  transactions: 'Transactions',
  categories: 'Catégories',
  rules: 'Règles',
  holdings: 'Positions',
  operations: 'Opérations d\'investissement',
  goals: 'Objectifs'
}

const summary = computed(() => {
  if (!pendingBackup.value) return []
  const counts = countBackupRows(pendingBackup.value)
  return Object.entries(SUMMARY_LABELS).map(([table, label]) => ({ label, count: counts[table as TableName] }))
})

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // permet de re-sélectionner le même fichier
  if (!file) return

  try {
    pendingBackup.value = parseBackup(await file.text())
    confirmOpen.value = true
  } catch (error) {
    toast.add({ title: 'Sauvegarde refusée', description: errorMessage(error), color: 'error', icon: 'i-lucide-triangle-alert' })
  }
}

async function onConfirmRestore() {
  if (!pendingBackup.value) return
  restoring.value = true
  try {
    await restoreBackup(db, pendingBackup.value)
    await ensureCategories(db)
    // Appareil synchronisé : les données restaurées ne correspondent plus au compte.
    await cloud.unlink()
    confirmOpen.value = false
    pendingBackup.value = undefined
    toast.add({ title: 'Données restaurées', color: 'success', icon: 'i-lucide-check' })
  } catch (error) {
    toast.add({
      title: 'La restauration a échoué',
      description: `Vos données actuelles n'ont pas été modifiées. (${errorMessage(error)})`,
      color: 'error',
      icon: 'i-lucide-triangle-alert'
    })
  } finally {
    restoring.value = false
  }
}
</script>

<template>
  <SettingsCard
    id="backup"
    title="Sauvegarde"
    description="Exportez vos données régulièrement : si le navigateur efface son stockage (ou si la synchronisation pose problème), ce fichier est votre copie de secours."
  >
    <div class="space-y-4">
      <UAlert
        v-if="lastBackupAt"
        icon="i-lucide-history"
        color="neutral"
        variant="subtle"
        :title="`Dernière sauvegarde : ${formatDateTime(lastBackupAt)}`"
      />
      <UAlert
        v-else
        icon="i-lucide-triangle-alert"
        color="warning"
        variant="subtle"
        title="Aucune sauvegarde pour l'instant."
      />

      <div class="flex flex-wrap gap-2">
        <UButton
          icon="i-lucide-download"
          label="Exporter mes données"
          :loading="exporting"
          @click="onExport"
        />
        <UButton
          icon="i-lucide-upload"
          label="Restaurer une sauvegarde"
          color="neutral"
          variant="subtle"
          :disabled="cloud.state.value.mode === 'sync'"
          @click="!discreet.blocked() && fileInput?.click()"
        />
        <input
          ref="fileInput"
          type="file"
          accept="application/json,.json"
          class="hidden"
          @change="onFileChange"
        >
      </div>
      <p
        v-if="cloud.state.value.mode === 'sync'"
        class="text-xs text-muted"
      >
        Restauration indisponible en mode Synchronisé : repassez en mode local pour restaurer.
      </p>
    </div>

    <UModal
      v-model:open="confirmOpen"
      title="Restaurer cette sauvegarde ?"
      :description="pendingBackup ? `Sauvegarde du ${formatDateTime(pendingBackup.exportedAt)}` : undefined"
    >
      <template #body>
        <ul class="mb-4 space-y-1 text-sm">
          <li
            v-for="item in summary"
            :key="item.label"
            class="flex justify-between"
          >
            <span class="text-muted">{{ item.label }}</span>
            <span class="font-medium text-highlighted">{{ item.count }}</span>
          </li>
        </ul>
        <UAlert
          icon="i-lucide-triangle-alert"
          color="error"
          variant="subtle"
          title="Toutes les données actuelles de cet appareil seront remplacées."
        />
      </template>

      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Annuler"
            color="neutral"
            variant="ghost"
            :disabled="restoring"
            @click="confirmOpen = false"
          />
          <UButton
            label="Remplacer mes données"
            color="error"
            :loading="restoring"
            @click="onConfirmRestore"
          />
        </div>
      </template>
    </UModal>
  </SettingsCard>
</template>
