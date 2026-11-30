<script setup lang="ts">
import type { NuxtError } from '#app'
import { fr } from '@nuxt/ui/locale'

const props = defineProps<{
  error: NuxtError
}>()

const isNotFound = computed(() => props.error.statusCode === 404)

const title = computed(() => isNotFound.value ? 'Page introuvable' : 'Une erreur est survenue')

const description = computed(() => isNotFound.value
  ? 'Cette page n\'existe pas ou a été déplacée.'
  : 'Rechargez la page. Si le problème persiste, vos données restent intactes sur cet appareil.')

useHead({ title: () => `${title.value} — Finemix` })
</script>

<template>
  <UApp :locale="fr">
    <UError
      :error="{ statusCode: error.statusCode, statusMessage: title, message: description }"
      :clear="{ label: 'Retour au tableau de bord', icon: 'i-lucide-layout-dashboard' }"
      redirect="/"
    />
  </UApp>
</template>
