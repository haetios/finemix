import Dexie from 'dexie'
import { SYNCED_TABLES } from '~/utils/sync/engine'

/**
 * Synchronisation automatique entre appareils (mode « Synchronisé » seulement) :
 * à l'ouverture et au déverrouillage du coffre, quelques secondes après une
 * modification des données, au retour sur l'onglet, et toutes les 5 minutes.
 */
const DEBOUNCE_MS = 5_000
const INTERVAL_MS = 5 * 60_000

export default defineNuxtPlugin((nuxtApp) => {
  const cloud = useCloudSync()
  const bank = useBankSync()
  let timer: ReturnType<typeof setTimeout> | undefined

  const run = () => {
    cloud.syncNow().catch(() => {
      // L'erreur est conservée dans l'état et affichée dans Paramètres.
    })
  }
  const schedule = (delay = DEBOUNCE_MS) => {
    if (cloud.state.value.mode !== 'sync') return
    clearTimeout(timer)
    timer = setTimeout(run, delay)
  }

  nuxtApp.hook('app:mounted', () => {
    if (cloud.state.value.mode !== 'sync') return
    cloud.restoreSession().catch(() => {})
    watch(bank.vaultKey, key => key && schedule(0), { immediate: true })
  })

  // Modification locale d'une table synchronisée (les écritures de la synchronisation
  // elle-même sont ignorées : elles ont lieu pendant `syncing`).
  const watched = new Set<string>(SYNCED_TABLES)
  Dexie.on('storagemutated', (parts: Record<string, unknown>) => {
    if (cloud.syncing.value || cloud.state.value.mode !== 'sync') return
    const touched = Object.keys(parts).some(part => watched.has(part.split('/')[3] ?? ''))
    if (touched) schedule()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(0)
  })
  setInterval(() => schedule(0), INTERVAL_MS)
})
