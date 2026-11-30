<script setup lang="ts">
import { DEFAULT_SCENARIO, detectSavingsPlan, normalizeScenario, projectCompound, SCENARIO_LIMITS, scenarioFromQuery, scenarioQuery, type Scenario } from '~/utils/projection'

/**
 * Calculateur de patrimoine (intérêts composés). Valeurs de départ, par
 * priorité : lien partagé, dernier scénario de l'appareil, puis mes données
 * (valeur actuelle des placements, plan d'investissement TR).
 */
const route = useRoute()
const toast = useToast()
const { ready, wealth, transactions } = usePortfolio()

const STORAGE_KEY = 'finemix-calculator'

function readSaved(): Scenario | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? normalizeScenario({ ...DEFAULT_SCENARIO, ...JSON.parse(raw) as Partial<Scenario> }) : null
  } catch {
    return null
  }
}

const fromLink = scenarioFromQuery(route.query)
// Mode discret : jamais le scénario mémorisé (il peut contenir mes vraies valeurs).
const saved = fromLink || isMasked() ? null : readSaved()
const form = reactive<Scenario>({ ...(fromLink ?? saved ?? DEFAULT_SCENARIO) })

/** Valeur actuelle des placements (titres ; coût de revient si un cours manque), en euros. */
const myInitial = computed(() => wealth.value.accounts.reduce((sum, w) => sum + (w.securities ?? w.securitiesCost), 0) / 100)
const myPlan = computed(() => detectSavingsPlan(transactions.value))

const discreet = useDiscreet()
function useMyData() {
  if (discreet.blocked()) return
  fillMyData()
}
function fillMyData() {
  form.initial = Math.round(myInitial.value * 100) / 100
  if (myPlan.value) form.monthly = myPlan.value.monthly / 100
}

// Premier passage sans lien ni scénario mémorisé : mes données, dès qu'elles sont
// chargées (pas en mode discret : elles s'afficheraient en clair).
if (!fromLink && !saved && !isMasked()) {
  // Sans `immediate` : `stop` n'existerait pas encore si les données étaient déjà prêtes.
  if (ready.value) {
    fillMyData()
  } else {
    const stop = watch(ready, (isReady) => {
      if (!isReady) return
      fillMyData()
      stop()
    })
  }
}

const scenario = computed(() => normalizeScenario({ ...form }))
const projection = computed(() => projectCompound(scenario.value))

watch(scenario, (value) => {
  if (isMasked()) return // ne pas écraser le scénario mémorisé
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Stockage indisponible : le scénario n'est pas mémorisé.
  }
})

const euros = (value: number) => formatCents(Math.round(value * 100), { reveal: true })
const years = computed(() => `${scenario.value.years} an${scenario.value.years > 1 ? 's' : ''}`)
const rate = computed(() => `${scenario.value.rate.toLocaleString('fr-FR')} %`)

async function share() {
  const url = new URL('/calculateur', window.location.origin)
  for (const [key, value] of Object.entries(scenarioQuery(scenario.value))) url.searchParams.set(key, value)
  try {
    await navigator.clipboard.writeText(url.toString())
    toast.add({ title: 'Lien copié', description: 'Il ne contient que les paramètres du calcul.', color: 'success', icon: 'i-lucide-link' })
  } catch {
    toast.add({ title: 'Copie impossible', description: url.toString(), color: 'warning', icon: 'i-lucide-link' })
  }
}

const EURO_FORMAT = { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 } as const
</script>

<template>
  <AppPanel
    id="calculateur"
    title="Calculateur"
  >
    <template #actions>
      <UButton
        icon="i-lucide-user-round"
        color="neutral"
        variant="outline"
        aria-label="Reprendre mes données"
        title="Capital initial = valeur actuelle de vos placements ; épargne mensuelle = votre plan d'investissement Trade Republic."
        :disabled="!ready"
        @click="useMyData"
      >
        <span class="hidden sm:inline">Reprendre mes données</span>
      </UButton>
    </template>

    <div class="grid gap-6 lg:grid-cols-[20rem_1fr]">
      <UCard>
        <div class="space-y-5">
          <UFormField
            label="Capital initial"
            help="Somme déjà placée aujourd'hui."
          >
            <UInputNumber
              v-model="form.initial"
              :min="SCENARIO_LIMITS.initial.min"
              :max="SCENARIO_LIMITS.initial.max"
              :step="100"
              :step-snapping="false"
              :format-options="EURO_FORMAT"
              locale="fr-FR"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Épargne mensuelle"
            help="Versée chaque fin de mois."
          >
            <UInputNumber
              v-model="form.monthly"
              :min="SCENARIO_LIMITS.monthly.min"
              :max="SCENARIO_LIMITS.monthly.max"
              :step="10"
              :step-snapping="false"
              :format-options="EURO_FORMAT"
              locale="fr-FR"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Horizon de placement"
            :help="`${years} (de 1 à 40 ans).`"
          >
            <div class="flex items-center gap-3">
              <USlider
                v-model="form.years"
                :min="SCENARIO_LIMITS.years.min"
                :max="SCENARIO_LIMITS.years.max"
                class="flex-1"
              />
              <UInputNumber
                v-model="form.years"
                :min="SCENARIO_LIMITS.years.min"
                :max="SCENARIO_LIMITS.years.max"
                class="w-24"
              />
            </div>
          </UFormField>
          <UFormField
            label="Taux d'intérêt annuel (%)"
            help="Hypothèse de rendement moyen, pas une promesse."
          >
            <UInputNumber
              v-model="form.rate"
              :min="SCENARIO_LIMITS.rate.min"
              :max="SCENARIO_LIMITS.rate.max"
              :step="0.5"
              :step-snapping="false"
              :format-options="{ maximumFractionDigits: 2 }"
              locale="fr-FR"
              class="w-full"
            />
          </UFormField>
        </div>
      </UCard>

      <UCard>
        <div class="space-y-5">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p class="text-sm text-muted">
                Capital final après {{ years }}
              </p>
              <p class="text-4xl font-semibold tabular-nums text-highlighted">
                {{ euros(projection.final) }}
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <UBadge
                color="primary"
                variant="subtle"
                size="lg"
              >
                Intérêts : {{ euros(projection.interest) }}
              </UBadge>
              <UBadge
                color="neutral"
                variant="subtle"
                size="lg"
              >
                Versements : {{ euros(projection.contributions) }}
              </UBadge>
            </div>
          </div>

          <CalculatorProjectionChart :points="projection.points" />

          <p class="text-sm text-default">
            Avec un capital initial de {{ euros(scenario.initial) }} et en investissant mensuellement
            {{ euros(scenario.monthly) }} pendant {{ years }} à {{ rate }}, vous obtenez un capital de
            <strong>{{ euros(projection.final) }}</strong>.
          </p>
          <p class="text-xs text-muted">
            Convention : taux annuel effectif ; versements investis en fin de mois au taux mensuel équivalent
            (1 + T)<sup>1/12</sup> − 1 ; capital initial placé dès aujourd'hui. Ni frais, ni impôts, ni inflation.
          </p>

          <div class="flex justify-end">
            <UButton
              icon="i-lucide-share-2"
              label="Partager les résultats"
              color="neutral"
              variant="outline"
              @click="share"
            />
          </div>
        </div>
      </UCard>
    </div>
  </AppPanel>
</template>
