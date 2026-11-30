/**
 * À l'ouverture : si la clé du coffre est mémorisée sur cet appareil (option
 * « Se souvenir »), déverrouille et lance les synchronisations dues.
 */
export default defineNuxtPlugin((nuxtApp) => {
  // Appelé dans le contexte du plugin (accès à useToast, useState…).
  const bank = useBankSync()
  nuxtApp.hook('app:mounted', () => {
    bank.unlockWithDeviceKey().catch(() => {
      // Clé illisible ou coffre absent : l'utilisateur déverrouillera à la main.
    })
  })
})
