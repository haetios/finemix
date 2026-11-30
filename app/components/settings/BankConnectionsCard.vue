<script setup lang="ts">
import type { Connection } from '~/types/finance'
import { daysLeft, isExpired, linkAccounts, RENEWAL_WARNING_DAYS } from '~/utils/enablebanking/sync'

const { db, accounts } = useLedger()
const bank = useBankSync()
const { hasVault, hasCredentials, connections, unlocked, ready, syncing, remembered } = bank
const toast = useToast()

// --- Identifiants Enable Banking --------------------------------------------------

const editingCredentials = ref(false)
const applicationId = ref('')
const pemName = ref<string>()
const pem = ref<string>()
const savingCredentials = ref(false)
const credentialsError = ref<string>()
const pemInput = useTemplateRef<HTMLInputElement>('pemInput')
const callbackUrl = computed(() => import.meta.client ? bank.redirectUrl() : '')

async function onPemChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  pemName.value = file.name
  pem.value = await file.text()
}

async function onSaveCredentials() {
  if (!applicationId.value.trim() || !pem.value) return
  savingCredentials.value = true
  credentialsError.value = undefined
  try {
    await bank.saveBankCredentials(applicationId.value, pem.value)
    pem.value = undefined
    pemName.value = undefined
    editingCredentials.value = false
    toast.add({ title: 'Identifiants vérifiés et enregistrés', description: 'Ils sont chiffrés par votre phrase secrète.', color: 'success', icon: 'i-lucide-check' })
  } catch (e) {
    credentialsError.value = e instanceof Error ? e.message : String(e)
  } finally {
    savingCredentials.value = false
  }
}

const showCredentialsForm = computed(() => unlocked.value && (!hasCredentials.value || editingCredentials.value))

// --- Connexions -----------------------------------------------------------------------

const pickerOpen = ref(false)
const links = ref<Record<string, Record<string, string | undefined>>>({})

// Liaisons enregistrées (dernier état connu) : une liaison modifiée mais pas
// encore enregistrée n'est pas écrasée quand une autre connexion change
// (fin de synchronisation, par exemple).
const savedLinks = new Map<string, string>()
watch(connections, (list) => {
  // Oublie les liaisons des connexions supprimées.
  const ids = new Set(list.map(c => c.id))
  for (const id of [...savedLinks.keys()]) {
    if (ids.has(id)) continue
    savedLinks.delete(id)
    links.value = Object.fromEntries(Object.entries(links.value).filter(([key]) => key !== id))
  }
  for (const connection of list) {
    const stored = Object.fromEntries(connection.accounts.map(a => [a.uid, a.accountId]))
    const snapshot = JSON.stringify(stored)
    const edited = links.value[connection.id] && JSON.stringify(links.value[connection.id]) !== savedLinks.get(connection.id)
    if (!edited) links.value[connection.id] = stored
    savedLinks.set(connection.id, snapshot)
  }
}, { immediate: true })

function linksChanged(connection: Connection) {
  const current = links.value[connection.id] ?? {}
  return connection.accounts.some(a => (current[a.uid] ?? undefined) !== a.accountId)
}

async function onSaveLinks(connection: Connection) {
  await linkAccounts(db, connection.id, links.value[connection.id] ?? {})
  toast.add({ title: 'Comptes liés', color: 'success', icon: 'i-lucide-check' })
}

function statusOf(connection: Connection): { label: string, color: 'success' | 'warning' | 'error' } {
  if (isExpired(connection)) return { label: 'Consentement expiré', color: 'error' }
  if (connection.status === 'error') return { label: 'Erreur', color: 'warning' }
  if (daysLeft(connection) <= RENEWAL_WARNING_DAYS) return { label: `Expire dans ${Math.max(0, daysLeft(connection))} j`, color: 'warning' }
  return { label: 'Active', color: 'success' }
}

/** Connexion en cours de synchronisation (bouton « Synchroniser » qui tourne). */
const syncingId = ref<string>()

async function onSync(connection: Connection) {
  syncingId.value = connection.id
  try {
    const result = await bank.sync(connection.id)
    if (result.accounts === 0) {
      toast.add({ title: `${connection.aspspName} : aucun compte relié`, description: 'Choisissez un compte Finemix pour au moins un compte bancaire, puis synchronisez.', color: 'warning', icon: 'i-lucide-link' })
      return
    }
    toast.add({ title: `${connection.aspspName} synchronisé`, description: `${result.added} nouvelle${result.added > 1 ? 's' : ''} opération${result.added > 1 ? 's' : ''}.`, color: 'success', icon: 'i-lucide-refresh-cw' })
  } catch (e) {
    toast.add({ title: 'Synchronisation impossible', description: e instanceof Error ? e.message : String(e), color: 'error', icon: 'i-lucide-triangle-alert' })
  } finally {
    syncingId.value = undefined
  }
}

async function onRenew(connection: Connection) {
  try {
    await bank.renew(connection.id)
  } catch (e) {
    toast.add({ title: 'Renouvellement impossible', description: e instanceof Error ? e.message : String(e), color: 'error', icon: 'i-lucide-triangle-alert' })
  }
}

const deleting = ref<Connection>()
const deleteOpen = ref(false)
async function onDelete() {
  if (!deleting.value) return
  await bank.disconnect(deleting.value.id)
  deleteOpen.value = false
  toast.add({ title: 'Connexion supprimée', description: 'Les opérations déjà importées sont conservées.', color: 'success', icon: 'i-lucide-check' })
}

const helpOpen = ref(false)

const STEPS = [
  'Créez un compte sur enablebanking.com, puis une application de production.',
  'Déclarez l\'URL de redirection ci-dessous et générez la clé privée (fichier .pem).',
  'Liez vos comptes LCL (et Trade Republic) dans votre tableau de bord Enable Banking (gratuit pour un usage personnel).',
  'Saisissez ici l\'identifiant d\'application et importez le fichier .pem.'
]
</script>

<template>
  <SettingsCard
    id="bank"
    title="Synchronisation bancaire"
    description="Via Enable Banking (DSP2). Vos identifiants restent chiffrés par votre phrase secrète (sur cet appareil, et sur votre compte en mode Synchronisé) ; seuls les appels à l'API transitent par le serveur, sans être enregistrés."
  >
    <template #actions>
      <UButton
        v-if="unlocked"
        icon="i-lucide-lock"
        :label="remembered ? 'Verrouiller et oublier cet appareil' : 'Verrouiller'"
        color="neutral"
        variant="ghost"
        size="sm"
        @click="bank.lock()"
      />
      <UButton
        icon="i-lucide-info"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Aide : connexion bancaire"
        @click="helpOpen = true"
      />
    </template>

    <div class="space-y-5">
      <!-- 1. Phrase secrète -->
      <BankPassphraseForm
        v-if="!hasVault"
        mode="create"
      />
      <template v-else-if="!unlocked">
        <ul
          v-if="connections.length"
          class="space-y-1 text-sm"
        >
          <li
            v-for="connection in connections"
            :key="connection.id"
            class="flex flex-wrap items-center gap-2"
          >
            <span class="font-medium text-highlighted">{{ connection.aspspName }}</span>
            <UBadge
              :label="statusOf(connection).label"
              :color="statusOf(connection).color"
              variant="subtle"
              size="sm"
            />
            <span
              v-if="connection.lastSyncAt"
              class="text-xs text-muted"
            >synchronisé le {{ formatDateTime(connection.lastSyncAt) }}</span>
          </li>
        </ul>
        <BankPassphraseForm mode="unlock" />
      </template>

      <!-- 2. Identifiants Enable Banking -->
      <div
        v-if="showCredentialsForm"
        class="space-y-4"
      >
        <ol class="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li
            v-for="step in STEPS"
            :key="step"
          >
            {{ step }}
          </li>
        </ol>
        <UFormField
          label="URL de redirection à déclarer"
        >
          <UInput
            :model-value="callbackUrl"
            readonly
            class="w-full font-mono"
          />
        </UFormField>
        <UFormField
          label="Identifiant d'application (application_id)"
          required
        >
          <UInput
            v-model="applicationId"
            placeholder="ex. 3f1c…"
            class="w-full font-mono"
          />
        </UFormField>
        <UFormField
          label="Clé privée"
          required
        >
          <div class="flex items-center gap-3">
            <UButton
              icon="i-lucide-file-key"
              :label="pemName ? 'Changer de fichier' : 'Importer le fichier .pem'"
              color="neutral"
              variant="subtle"
              @click="pemInput?.click()"
            />
            <span
              v-if="pemName"
              class="truncate text-sm text-muted"
            >{{ pemName }}</span>
            <input
              ref="pemInput"
              type="file"
              accept=".pem,.key,application/x-pem-file"
              class="hidden"
              @change="onPemChange"
            >
          </div>
        </UFormField>
        <p
          v-if="credentialsError"
          class="text-sm text-error"
        >
          {{ credentialsError }}
        </p>
        <div class="flex gap-2">
          <UButton
            label="Vérifier et enregistrer"
            icon="i-lucide-shield-check"
            :loading="savingCredentials"
            :disabled="!applicationId.trim() || !pem"
            @click="onSaveCredentials"
          />
          <UButton
            v-if="hasCredentials"
            label="Annuler"
            color="neutral"
            variant="ghost"
            @click="editingCredentials = false"
          />
        </div>
      </div>

      <!-- 3. Connexions -->
      <template v-if="unlocked && ready && !editingCredentials">
        <div class="flex flex-wrap gap-2">
          <UButton
            icon="i-lucide-plus"
            label="Ajouter une banque"
            @click="pickerOpen = true"
          />
          <UButton
            v-if="connections.length"
            icon="i-lucide-refresh-cw"
            label="Tout synchroniser"
            color="neutral"
            variant="subtle"
            :loading="syncing"
            @click="bank.syncAll()"
          />
          <UButton
            icon="i-lucide-key-round"
            label="Identifiants Enable Banking"
            color="neutral"
            variant="ghost"
            @click="editingCredentials = true"
          />
        </div>

        <p
          v-if="connections.length === 0"
          class="text-sm text-muted"
        >
          Aucune banque connectée.
        </p>

        <div
          v-for="connection in connections"
          :key="connection.id"
          class="space-y-3 rounded-lg border border-default p-4"
        >
          <div class="flex flex-wrap items-center gap-2">
            <p class="flex-1 font-medium text-highlighted">
              {{ connection.aspspName }}
            </p>
            <UBadge
              :label="statusOf(connection).label"
              :color="statusOf(connection).color"
              variant="subtle"
            />
          </div>
          <p class="text-xs text-muted">
            Consentement valable jusqu'au {{ formatDateTime(connection.validUntil) }}
            <template v-if="connection.lastSyncAt">
              · dernière synchronisation le {{ formatDateTime(connection.lastSyncAt) }}
            </template>
          </p>
          <p
            v-if="connection.lastError"
            class="text-xs text-error"
          >
            {{ connection.lastError }}
          </p>

          <BankAccountLinks
            v-if="links[connection.id]"
            v-model="links[connection.id]!"
            :connection="connection"
            :accounts="accounts"
          />

          <div class="flex flex-wrap gap-2">
            <UButton
              v-if="linksChanged(connection)"
              label="Enregistrer les liaisons"
              icon="i-lucide-link"
              size="sm"
              @click="onSaveLinks(connection)"
            />
            <UButton
              label="Synchroniser"
              icon="i-lucide-refresh-cw"
              size="sm"
              color="neutral"
              variant="subtle"
              :loading="syncingId === connection.id || (syncing && !isExpired(connection))"
              :disabled="isExpired(connection) || linksChanged(connection) || syncing || Boolean(syncingId)"
              @click="onSync(connection)"
            />
            <UButton
              label="Renouveler le consentement"
              icon="i-lucide-rotate-ccw"
              size="sm"
              :color="isExpired(connection) || daysLeft(connection) <= RENEWAL_WARNING_DAYS ? 'warning' : 'neutral'"
              variant="subtle"
              @click="onRenew(connection)"
            />
            <UButton
              icon="i-lucide-trash-2"
              size="sm"
              color="error"
              variant="ghost"
              aria-label="Supprimer la connexion"
              @click="deleting = connection; deleteOpen = true"
            />
          </div>
        </div>
      </template>
    </div>

    <BankPickerModal v-model:open="pickerOpen" />

    <UModal
      v-model:open="deleteOpen"
      :title="`Supprimer la connexion ${deleting?.aspspName ?? ''} ?`"
      description="Le consentement est révoqué auprès de la banque quand c'est possible. Les opérations déjà importées sont conservées."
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
    <SettingsHelpModal
      v-model:open="helpOpen"
      section="bank"
    />
  </SettingsCard>
</template>
