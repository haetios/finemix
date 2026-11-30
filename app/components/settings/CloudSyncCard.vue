<script setup lang="ts">
/** Synchronisation entre appareils : choix Local / Synchronisé, connexion, premier branchement, état. */
const cloud = useCloudSync()
const bank = useBankSync()
const toast = useToast()

const MODES = [
  { label: 'Local uniquement', value: 'local', description: 'Rien ne quitte cet appareil.' },
  { label: 'Synchronisé', value: 'sync', description: 'Données chiffrées partagées entre vos appareils via Supabase.' }
]
/** Choix affiché : « Synchronisé » dès qu'on le sélectionne, même avant connexion. */
const chosen = ref<string>(cloud.state.value.mode)
watch(() => cloud.state.value.mode, mode => (chosen.value = mode))

const helpOpen = ref(false)
const busy = ref(false)
const error = ref<string>()

const form = reactive({ email: '', password: '', passphrase: '' })
const localOpen = ref(false)
const passwordOpen = ref(false)
const deleteCloud = ref(false)

onMounted(() => {
  cloud.restoreSession().catch(() => {})
})

function onModeChange(mode: string) {
  if (mode === 'local' && cloud.state.value.mode === 'sync') {
    deleteCloud.value = false
    localOpen.value = true
    chosen.value = 'sync'
  } else {
    chosen.value = mode
  }
}

async function attempt(action: () => Promise<unknown>, success?: string) {
  busy.value = true
  error.value = undefined
  try {
    await action()
    if (success) toast.add({ title: success, color: 'success', icon: 'i-lucide-check' })
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

const onSignIn = () => attempt(async () => {
  await cloud.signIn(form.email, form.password)
  form.password = ''
}, 'Connecté')
const onReference = () => attempt(() => cloud.linkAsReference(), 'Données envoyées : cet appareil est la référence')
const onAdopt = () => attempt(async () => {
  await cloud.linkByAdopting(form.passphrase)
  form.passphrase = ''
}, 'Données du compte récupérées')
const onSyncNow = () => attempt(async () => {
  const result = await cloud.syncNow()
  if (result) toast.add({ title: 'Synchronisé', description: `${result.pulled} reçu(s), ${result.pushed} envoyé(s).`, color: 'success', icon: 'i-lucide-refresh-cw' })
})
const onLocal = () => attempt(async () => {
  await cloud.switchToLocal({ deleteCloud: deleteCloud.value })
  localOpen.value = false
}, deleteCloud.value ? 'Mode local : données du compte supprimées' : 'Mode local')

const step = computed(() => {
  if (chosen.value === 'local') return 'local'
  if (!cloud.configured.value) return 'unconfigured'
  if (!cloud.signedIn.value) return 'signin'
  if (cloud.mustChoosePassword.value) return 'password'
  if (!cloud.state.value.linked) return 'link'
  return 'linked'
})
</script>

<template>
  <SettingsCard
    id="cloud-sync"
    title="Synchronisation entre appareils"
    description="Chiffrée de bout en bout avec votre phrase secrète."
  >
    <template #actions>
      <UButton
        icon="i-lucide-info"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Aide : synchronisation entre appareils"
        @click="helpOpen = true"
      />
    </template>

    <div class="space-y-4">
      <URadioGroup
        :model-value="chosen"
        :items="MODES"
        orientation="horizontal"
        variant="card"
        @update:model-value="onModeChange(String($event))"
      />

      <p
        v-if="error"
        class="text-sm text-error"
      >
        {{ error }}
      </p>

      <p
        v-if="step === 'unconfigured'"
        class="text-sm text-warning"
      >
        Synchronisation non configurée sur ce déploiement : ajoutez SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY (voir l'aide).
      </p>

      <form
        v-else-if="step === 'signin'"
        class="grid gap-3 sm:grid-cols-2"
        @submit.prevent="onSignIn"
      >
        <UFormField label="E-mail">
          <UInput
            v-model="form.email"
            type="email"
            autocomplete="username"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Mot de passe">
          <UInput
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            class="w-full"
          />
        </UFormField>
        <div class="flex items-center justify-between gap-2 sm:col-span-2">
          <p class="text-xs text-muted">
            Compte créé par l'administrateur (inscriptions fermées).
          </p>
          <UButton
            type="submit"
            label="Se connecter"
            icon="i-lucide-log-in"
            :loading="busy"
            :disabled="!form.email || !form.password"
          />
        </div>
      </form>

      <div
        v-else-if="step === 'password'"
        class="space-y-3"
      >
        <p class="text-sm text-default">
          Connecté en tant que <strong>{{ maskText(cloud.email.value ?? '') }}</strong>.
          Votre mot de passe est provisoire : choisissez le vôtre pour continuer. L'administrateur ne le connaîtra pas, et le mot de passe provisoire ne fonctionnera plus.
        </p>
        <SettingsPasswordForm submit-label="Choisir ce mot de passe" />
      </div>

      <div
        v-else-if="step === 'link'"
        class="space-y-4"
      >
        <p class="text-sm text-default">
          Connecté en tant que <strong>{{ maskText(cloud.email.value ?? '') }}</strong>. Premier branchement de cet appareil :
        </p>
        <div class="grid gap-4 md:grid-cols-2">
          <div class="space-y-3 rounded-lg border border-default p-4">
            <p class="font-medium text-highlighted">
              Cet appareil devient la référence
            </p>
            <p class="text-sm text-muted">
              Ses données sont envoyées sur le compte{{ cloud.remoteHasData.value ? ' et remplacent celles qui s\'y trouvent' : '' }}.
            </p>
            <BankPassphraseForm
              v-if="!bank.unlocked.value"
              :mode="bank.hasVault.value ? 'unlock' : 'create'"
              :auto-sync="false"
            />
            <UButton
              v-else
              label="Envoyer les données de cet appareil"
              icon="i-lucide-upload"
              :color="cloud.remoteHasData.value ? 'warning' : 'primary'"
              :loading="busy"
              @click="onReference"
            />
          </div>
          <form
            v-if="cloud.remoteHasData.value"
            class="space-y-3 rounded-lg border border-default p-4"
            @submit.prevent="onAdopt"
          >
            <p class="font-medium text-highlighted">
              Récupérer les données du compte
            </p>
            <p class="text-sm text-muted">
              Les données de cet appareil sont <strong>remplacées</strong> (faites d'abord une sauvegarde, plus bas) et ses connexions bancaires retirées.
            </p>
            <UFormField label="Phrase secrète du compte">
              <UInput
                v-model="form.passphrase"
                type="password"
                autocomplete="current-password"
                class="w-full"
              />
            </UFormField>
            <UButton
              type="submit"
              label="Récupérer"
              icon="i-lucide-download"
              :loading="busy"
              :disabled="!form.passphrase"
            />
          </form>
        </div>
      </div>

      <div
        v-else-if="step === 'linked'"
        class="flex flex-wrap items-center justify-between gap-3"
      >
        <div class="text-sm">
          <p class="text-default">
            Connecté en tant que <strong>{{ maskText(cloud.email.value ?? '') }}</strong>
          </p>
          <p class="text-muted">
            <template v-if="cloud.state.value.lastSyncAt">
              Dernière synchronisation le {{ formatDateTime(cloud.state.value.lastSyncAt) }}
            </template>
            <template v-else>
              Pas encore synchronisé
            </template>
          </p>
          <p
            v-if="cloud.state.value.lastError"
            class="text-error"
          >
            {{ cloud.state.value.lastError }}
          </p>
          <p
            v-if="!bank.unlocked.value"
            class="text-warning"
          >
            Déverrouillez la phrase secrète (Synchronisation bancaire) pour synchroniser.
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton
            label="Changer le mot de passe"
            icon="i-lucide-key-round"
            color="neutral"
            variant="ghost"
            @click="passwordOpen = true"
          />
          <UButton
            label="Synchroniser maintenant"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            :loading="busy || cloud.syncing.value"
            :disabled="!bank.unlocked.value"
            @click="onSyncNow"
          />
        </div>
      </div>
    </div>

    <SettingsHelpModal
      v-model:open="helpOpen"
      section="sync"
    />

    <UModal
      v-model:open="passwordOpen"
      title="Changer le mot de passe"
      description="Vos autres appareils devront se reconnecter avec le nouveau mot de passe. La phrase secrète ne change pas."
    >
      <template #body>
        <SettingsPasswordForm @done="passwordOpen = false" />
      </template>
    </UModal>

    <UModal
      v-model:open="localOpen"
      title="Revenir en mode local ?"
      description="La synchronisation s'arrête et vous êtes déconnecté. Les données de cet appareil sont conservées."
    >
      <template #body>
        <UCheckbox
          v-model="deleteCloud"
          label="Supprimer aussi mes données du compte Supabase"
          description="Irréversible : les autres appareils ne pourront plus les récupérer."
        />
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Annuler"
            color="neutral"
            variant="ghost"
            @click="localOpen = false"
          />
          <UButton
            label="Revenir en local"
            :color="deleteCloud ? 'error' : 'primary'"
            :loading="busy"
            @click="onLocal"
          />
        </div>
      </template>
    </UModal>
  </SettingsCard>
</template>
