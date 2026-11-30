<script setup lang="ts">
const { categories, rules } = useLedger()
const { themes, theme, select } = useTheme()
const discreet = useDiscreet()

const DELAY_ITEMS = DISCREET_DELAYS.map(minutes => ({
  label: minutes === 0 ? 'Jamais (bouton œil seulement)' : `À l'ouverture et après ${minutes} min d'inactivité`,
  value: minutes
}))

const userCategories = computed(() => categories.value.filter(c => !c.system && !c.accountId).length)
</script>

<template>
  <AppPanel
    id="parametres"
    title="Paramètres"
  >
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <SettingsAccountsCard />
      <SettingsBankConnectionsCard />
      <SettingsCloudSyncCard />

      <div class="grid gap-4 sm:grid-cols-2">
        <UPageCard
          to="/parametres/categories"
          icon="i-lucide-tags"
          title="Catégories"
          :description="`${userCategories} catégories personnalisables, sur 2 niveaux.`"
          variant="subtle"
        />
        <UPageCard
          to="/parametres/regles"
          icon="i-lucide-list-checks"
          title="Règles de classement"
          :description="`${rules.length} règle${rules.length > 1 ? 's' : ''} : les opérations similaires sont classées automatiquement.`"
          variant="subtle"
        />
      </div>

      <SettingsBackupCard />
      <SettingsStorageCard />

      <SettingsCard
        id="appearance"
        title="Apparence"
      >
        <div class="space-y-4">
          <div class="flex items-center justify-between gap-4">
            <span class="text-sm text-muted">Mode</span>
            <UColorModeSelect class="w-40" />
          </div>
          <div>
            <p class="mb-2 text-sm text-muted">
              Thème (propre à cet appareil)
            </p>
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <button
                v-for="t in themes"
                :key="t.id"
                type="button"
                :aria-pressed="t.id === theme.id"
                :aria-label="`Thème ${t.label}`"
                class="flex flex-col items-center gap-2 rounded-lg border p-3 text-sm transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                :class="t.id === theme.id ? 'border-primary ring-1 ring-primary' : 'border-default'"
                @click="select(t.id)"
              >
                <span
                  class="size-8"
                  :style="{ background: `linear-gradient(135deg, ${t.logo.from}, ${t.logo.to})`, borderRadius: '25%' }"
                />
                <span :class="t.id === theme.id ? 'font-medium text-highlighted' : 'text-default'">{{ t.label }}</span>
              </button>
            </div>
          </div>
          <div class="space-y-3 border-t border-default pt-4">
            <div>
              <p class="text-sm font-medium text-highlighted">
                Mode discret
              </p>
              <p class="text-sm text-muted">
                Masque montants, libellés et identifiants (bouton œil ou Maj+D) ; pourcentages, catégories et formes des graphiques restent visibles.
              </p>
            </div>
            <UFormField label="Activation automatique">
              <USelect
                :model-value="discreet.settings.value.delay"
                :items="DELAY_ITEMS"
                :disabled="discreet.masked.value"
                class="w-full sm:w-96"
                @update:model-value="discreet.save({ delay: $event as DiscreetDelay })"
              />
            </UFormField>
            <USwitch
              :model-value="discreet.settings.value.oneClick"
              label="Réafficher d'un simple clic"
              description="Sinon, la phrase secrète est demandée (si elle existe sur cet appareil)."
              :disabled="discreet.masked.value"
              @update:model-value="discreet.save({ oneClick: $event })"
            />
            <p
              v-if="discreet.masked.value"
              class="text-xs text-muted"
            >
              Réaffichez les montants pour modifier ces réglages.
            </p>
          </div>
        </div>
      </SettingsCard>

      <p class="flex flex-wrap justify-center gap-x-4 text-xs text-muted">
        <NuxtLink
          to="/confidentialite"
          class="hover:underline"
        >Confidentialité</NuxtLink>
        <NuxtLink
          to="/conditions"
          class="hover:underline"
        >Conditions d'utilisation</NuxtLink>
      </p>
    </div>
  </AppPanel>
</template>
