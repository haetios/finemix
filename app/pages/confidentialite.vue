<script setup lang="ts">
useHead({ title: 'Politique de confidentialité' })
</script>

<template>
  <AppPanel
    id="confidentialite"
    title="Politique de confidentialité"
  >
    <article class="mx-auto flex w-full max-w-3xl flex-col gap-4 text-sm leading-relaxed text-default">
      <p class="text-muted">
        Finemix est une application personnelle, non commerciale, destinée à suivre son budget et son patrimoine.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Où sont vos données
      </h2>
      <p>
        Vos comptes, opérations, catégories et règles sont stockés <strong>dans votre navigateur</strong>
        (IndexedDB). En mode « Local uniquement » (par défaut), aucune donnée financière n'est enregistrée sur un serveur.
      </p>
      <p>
        Si vous activez la synchronisation entre appareils, vos données sont copiées chez l'hébergeur Supabase
        <strong>chiffrées de bout en bout</strong> avec votre phrase secrète, qui n'est jamais transmise : l'hébergeur
        ne voit que des contenus illisibles et quelques informations techniques : le type de chaque élément (opération, compte, catégorie, réglage…), son identifiant technique, s'il a été supprimé, leur nombre, leurs dates de modification et l'e-mail de votre compte.
        Revenir en mode local permet de supprimer ces données.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Connexion bancaire
      </h2>
      <p>
        La synchronisation s'appuie sur le service d'agrégation Enable Banking (directive européenne DSP2), avec
        votre consentement explicite auprès de votre banque et en lecture seule. Vos identifiants Enable Banking sont
        chiffrés sur votre appareil par une phrase secrète que seul vous connaissez. Le serveur de Finemix ne fait que
        relayer les appels vers Enable Banking : il ne conserve ni les requêtes, ni les réponses, ni les identifiants.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Suivi et partage
      </h2>
      <p>
        Finemix n'utilise ni traceur, ni cookie publicitaire, ni outil d'analyse, et ne transmet vos données à aucun
        tiers, hormis les échanges avec votre banque via Enable Banking décrits ci-dessus.
      </p>
      <p>
        Pour valoriser vos placements, Finemix demande les cours de bourse à Yahoo Finance en lui transmettant
        uniquement l'identifiant public des titres concernés (code ISIN), via son serveur et sans aucune autre
        information : ni montant, ni quantité, ni donnée personnelle.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Vos droits
      </h2>
      <p>
        Vous pouvez à tout moment exporter vos données (Paramètres, Sauvegarde), supprimer une connexion bancaire ou
        effacer l'ensemble des données en vidant les données du site dans votre navigateur.
      </p>
    </article>
  </AppPanel>
</template>
