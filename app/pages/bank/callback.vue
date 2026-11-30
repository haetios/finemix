<script setup lang="ts">
import type { Connection } from '~/types/finance'
import { linkAccounts } from '~/utils/enablebanking/sync'

/**
 * Retour de la banque après autorisation (`?code=…&state=…`, ou `?error=…`).
 * Le coffre doit être déverrouillé pour signer l'appel qui crée la session.
 */
const route = useRoute()
const { db, accounts } = useLedger()
const bank = useBankSync()
const { unlocked, ready } = bank
const toast = useToast()

const code = typeof route.query.code === 'string' ? route.query.code : undefined
const state = typeof route.query.state === 'string' ? route.query.state : undefined
const bankError = typeof route.query.error === 'string'
  ? (typeof route.query.error_description === 'string' ? route.query.error_description : route.query.error)
  : undefined

const step = ref<'unlock' | 'working' | 'link' | 'error'>(bankError || !code || !state ? 'error' : 'unlock')
const error = ref<string | undefined>(bankError
  ? `La banque a refusé ou annulé l'autorisation (${bankError}).`
  : (!code || !state ? 'Lien de retour incomplet : recommencez depuis les Paramètres.' : undefined))
const connection = ref<Connection>()
const links = ref<Record<string, string | undefined>>({})
const saving = ref(false)

async function finish() {
  if (!code || !state) return
  step.value = 'working'
  try {
    connection.value = await bank.complete(code, state)
    links.value = Object.fromEntries(connection.value.accounts.map(a => [a.uid, a.accountId]))
    step.value = 'link'
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    step.value = 'error'
  }
}

// Déjà déverrouillé (session en cours) : on enchaîne directement.
watch(ready, (isReady) => {
  if (isReady && step.value === 'unlock') void finish()
}, { immediate: true })

async function onSave() {
  if (!connection.value) return
  saving.value = true
  try {
    await linkAccounts(db, connection.value.id, links.value)
    const result = await bank.sync(connection.value.id)
    toast.add(result.accounts === 0
      ? { title: `${connection.value.aspspName} connecté`, description: 'Aucun compte relié : rien n\'a été importé. Reliez un compte dans Paramètres.', color: 'warning', icon: 'i-lucide-link' }
      : { title: `${connection.value.aspspName} connecté`, description: `${result.added} opération${result.added > 1 ? 's' : ''} importée${result.added > 1 ? 's' : ''}.`, color: 'success', icon: 'i-lucide-check' })
  } catch (e) {
    toast.add({ title: 'Connexion enregistrée, synchronisation impossible', description: e instanceof Error ? e.message : String(e), color: 'warning', icon: 'i-lucide-triangle-alert' })
  } finally {
    saving.value = false
  }
  await navigateTo('/transactions')
}
</script>

<template>
  <AppPanel
    id="bank-callback"
    title="Connexion bancaire"
  >
    <div class="mx-auto w-full max-w-xl">
      <UCard>
        <template v-if="step === 'unlock'">
          <p class="mb-4 text-sm text-muted">
            Déverrouillez vos identifiants pour terminer la connexion.
          </p>
          <BankPassphraseForm
            v-if="!unlocked"
            mode="unlock"
            :auto-sync="false"
          />
          <p
            v-else-if="!ready"
            class="text-sm text-error"
          >
            Identifiants Enable Banking introuvables : enregistrez-les d'abord dans les Paramètres.
          </p>
        </template>

        <div
          v-else-if="step === 'working'"
          class="flex items-center gap-3 py-6 text-sm text-muted"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-5 animate-spin"
          />
          Création de la session avec votre banque…
        </div>

        <div
          v-else-if="step === 'link' && connection"
          class="space-y-4"
        >
          <UAlert
            icon="i-lucide-circle-check"
            color="success"
            variant="subtle"
            :title="`${connection.aspspName} autorisé`"
            :description="`Consentement valable jusqu'au ${formatDateTime(connection.validUntil)}. Choisissez le compte Finemix alimenté par chaque compte bancaire.`"
          />
          <BankAccountLinks
            v-model="links"
            :connection="connection"
            :accounts="accounts"
          />
          <UButton
            label="Enregistrer et synchroniser"
            icon="i-lucide-refresh-cw"
            :loading="saving"
            @click="onSave"
          />
        </div>

        <div
          v-else
          class="space-y-4"
        >
          <UAlert
            icon="i-lucide-triangle-alert"
            color="error"
            variant="subtle"
            title="Connexion non aboutie"
            :description="error"
          />
          <UButton
            to="/parametres"
            label="Retour aux paramètres"
            color="neutral"
            variant="subtle"
          />
        </div>
      </UCard>
    </div>
  </AppPanel>
</template>
