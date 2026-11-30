<script setup lang="ts">
import { fr } from '@nuxt/ui/locale'

// Mode discret : l'interface est remontée à chaque bascule pour (ré)afficher les valeurs.
const { revision } = useDiscreet()
</script>

<template>
  <UApp :locale="fr">
    <NuxtPwaManifest />
    <NuxtLayout :key="revision">
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
