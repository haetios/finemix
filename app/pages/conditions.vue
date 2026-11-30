<script setup lang="ts">
useHead({ title: 'Conditions d\'utilisation' })
</script>

<template>
  <AppPanel
    id="conditions"
    title="Conditions d'utilisation"
  >
    <article class="mx-auto flex w-full max-w-3xl flex-col gap-4 text-sm leading-relaxed text-default">
      <p class="text-muted">
        Finemix est une application personnelle, gratuite et non commerciale.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Usage
      </h2>
      <p>
        L'application est fournie « en l'état », sans garantie de disponibilité ni d'exactitude. Elle accède à vos
        comptes en <strong>lecture seule</strong> : elle ne peut initier aucun paiement ni virement.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Pas de conseil financier
      </h2>
      <p>
        Les graphiques, rendements et estimations affichés sont informatifs et ne constituent pas un conseil en
        investissement. Vérifiez toujours les chiffres auprès de votre banque ou de votre courtier.
      </p>

      <h2 class="text-base font-semibold text-highlighted">
        Responsabilité
      </h2>
      <p>
        Les données étant stockées dans votre navigateur, pensez à les sauvegarder régulièrement (Paramètres,
        Sauvegarde). Le service peut être modifié ou interrompu à tout moment.
      </p>

      <p class="text-muted">
        Voir aussi la
        <NuxtLink
          to="/confidentialite"
          class="text-primary underline"
        >politique de confidentialité</NuxtLink>.
      </p>
    </article>
  </AppPanel>
</template>
