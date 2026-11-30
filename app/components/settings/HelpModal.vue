<script setup lang="ts">
/** Aide pas à pas : connexion bancaire (Enable Banking), synchronisation entre appareils, imports. */
const props = defineProps<{ section?: 'bank' | 'sync' | 'import' }>()
const open = defineModel<boolean>('open', { default: false })

const callbackUrl = computed(() => (import.meta.client ? `${window.location.origin}/bank/callback` : '/bank/callback'))
const origin = computed(() => (import.meta.client ? window.location.origin : ''))

const items = computed(() => [
  { label: 'Connexion bancaire (Enable Banking)', value: 'bank', icon: 'i-lucide-landmark', slot: 'bank' as const },
  { label: 'Synchronisation entre appareils', value: 'sync', icon: 'i-lucide-refresh-cw', slot: 'sync' as const },
  { label: 'Imports CSV (LCL, Trade Republic)', value: 'import', icon: 'i-lucide-file-up', slot: 'import' as const }
])
const active = ref<string>(props.section ?? 'bank')
watch(open, (isOpen) => {
  if (isOpen) active.value = props.section ?? 'bank'
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Aide"
    description="Les étapes pour connecter vos banques et synchroniser vos appareils."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <UAccordion
        v-model="active"
        :items="items"
      >
        <template #bank>
          <ol class="list-decimal space-y-2 pb-3 pl-5 text-sm text-default">
            <li>
              Créez un compte gratuit sur
              <ULink
                to="https://enablebanking.com"
                target="_blank"
                class="text-primary"
              >
                enablebanking.com
              </ULink>.
            </li>
            <li>
              Dans votre tableau de bord Enable Banking, créez une application de type <strong>Production</strong>, en cochant « Account Information » :
              <ul class="mt-1 list-disc space-y-1 pl-5">
                <li>URL de redirection : <code class="break-all rounded bg-elevated px-1">{{ callbackUrl }}</code> ;</li>
                <li>politique de confidentialité : <code class="break-all rounded bg-elevated px-1">{{ origin }}/confidentialite</code> ;</li>
                <li>conditions d'utilisation : <code class="break-all rounded bg-elevated px-1">{{ origin }}/conditions</code> ;</li>
                <li>e-mail pour la protection des données : le vôtre.</li>
              </ul>
            </li>
            <li>Une <strong>clé privée</strong> (fichier <code>.pem</code>) se télécharge à la création : conservez-la précieusement (par exemple dans un gestionnaire de mots de passe), elle n'est fournie qu'une fois. Notez aussi l'<strong>identifiant de l'application</strong>.</li>
            <li>Cliquez sur <strong>« Activate by linking accounts »</strong> (gratuit pour un usage personnel) et liez vos comptes en vous identifiant auprès de votre banque. N'utilisez pas « Request activation ».</li>
            <li>Dans Finemix (Paramètres, Synchronisation bancaire) : choisissez une <strong>phrase secrète</strong>, saisissez l'identifiant de l'application et importez le <code>.pem</code>. Ils restent chiffrés par la phrase secrète (et ne sont partagés entre appareils que chiffrés, en mode Synchronisé).</li>
            <li>« Ajouter une banque », autorisez l'accès chez votre banque, puis reliez chaque compte bancaire à un compte Finemix. Le premier passage récupère 90 jours ; importez un CSV pour l'historique plus ancien (les doublons sont écartés).</li>
            <li>Le consentement dure au plus 180 jours : Finemix prévient 14 jours avant et propose « Renouveler ».</li>
          </ol>
          <p class="pb-3 text-xs text-muted">
            LCL ne transmet que le compte de dépôts (pas le Livret A). Le connecteur Trade Republic (BETA) n'envoie aucun libellé : préférez l'import CSV de Trade Republic.
          </p>
        </template>

        <template #sync>
          <ol class="list-decimal space-y-2 pb-3 pl-5 text-sm text-default">
            <li>Pour synchroniser vos données entre vos appareils, il vous faut un compte Finemix. Les inscriptions ne sont pas ouvertes : demandez à l'administrateur de vous en créer un. Il vous communiquera votre identifiant (votre e-mail) et un mot de passe provisoire.</li>
            <li>Dans Paramètres, passez en mode <strong>Synchronisé</strong> et connectez-vous avec cet e-mail et ce mot de passe. Finemix vous demande alors de <strong>choisir votre propre mot de passe</strong> : l'administrateur ne le connaîtra pas.</li>
            <li>Sur votre premier appareil, choisissez <strong>« Cet appareil devient la référence »</strong> et créez une <strong>phrase secrète</strong>. Notez-la bien : elle ne peut pas être récupérée.</li>
            <li>Sur vos autres appareils, choisissez <strong>« Récupérer les données du compte »</strong> et saisissez la même phrase secrète. Les données déjà présentes sur l'appareil sont remplacées : exportez une sauvegarde avant si besoin.</li>
            <li>Ensuite, tout se synchronise seul. Les connexions bancaires sont à refaire sur chaque appareil.</li>
          </ol>
          <p class="pb-3 text-xs text-muted">
            Vos données sont chiffrées avec votre phrase secrète avant d'être envoyées : personne d'autre ne peut les lire, pas même l'administrateur. Si vous perdez la phrase, les données du compte deviennent illisibles, mais celles de vos appareils et vos sauvegardes restent utilisables.
          </p>
        </template>

        <template #import>
          <ul class="list-disc space-y-2 pb-3 pl-5 text-sm text-default">
            <li><strong>LCL</strong> : espace client, « Mes comptes », exporter les opérations au format CSV. Le contrôle de solde vérifie que le relevé est complet.</li>
            <li><strong>Trade Republic</strong> : application, Profil, Relevés, « Export des transactions » (CSV). Il couvre le compte espèces et le PEA (achats, versements, bonus).</li>
            <li>Réimporter un fichier ne crée pas de doublon ; un CSV et la synchronisation bancaire se complètent sans doublon (même montant, ±1 jour).</li>
          </ul>
        </template>
      </UAccordion>
    </template>
  </UModal>
</template>
