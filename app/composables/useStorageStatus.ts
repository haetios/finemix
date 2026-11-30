/**
 * État du stockage local du navigateur :
 * - « persistant » = le navigateur s'engage à ne pas effacer les données
 *   d'office quand l'espace disque manque ;
 * - espace utilisé et quota disponible.
 */
export function useStorageStatus() {
  const supported = typeof navigator !== 'undefined' && 'storage' in navigator && typeof navigator.storage.persisted === 'function'

  const { $persistRequest } = useNuxtApp()

  const persisted = ref<boolean>()
  const usage = ref<number>()
  const quota = ref<number>()

  async function refresh() {
    if (!supported) return
    persisted.value = await navigator.storage.persisted()
    const estimate = await navigator.storage.estimate()
    usage.value = estimate.usage
    quota.value = estimate.quota
  }

  /** Redemande la persistance (le navigateur peut afficher une autorisation). */
  async function requestPersistence(): Promise<boolean> {
    if (!supported) return false
    persisted.value = await navigator.storage.persist()
    return persisted.value
  }

  // Attend la demande de persistance faite au démarrage avant de lire l'état.
  onMounted(async () => {
    await $persistRequest
    await refresh()
  })

  return { supported, persisted, usage, quota, refresh, requestPersistence }
}
