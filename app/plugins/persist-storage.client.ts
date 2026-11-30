/**
 * Demande au navigateur un stockage persistant dès le démarrage, pour éviter
 * que les données (IndexedDB) soient effacées automatiquement.
 *
 * La promesse est exposée (`$persistRequest`) pour que l'affichage de l'état
 * du stockage attende la réponse au lieu de lire une valeur périmée.
 */
export default defineNuxtPlugin(() => {
  const supported = 'storage' in navigator && typeof navigator.storage.persist === 'function'

  const persistRequest: Promise<boolean> = supported
    ? navigator.storage.persisted()
        .then(already => already || navigator.storage.persist())
        .catch(() => false) // Non bloquant : réessayable dans les Paramètres.
    : Promise.resolve(false)

  return {
    provide: { persistRequest }
  }
})
