import { computeLimits } from '~/utils/limits'
import { buildNotifications, type AppNotification } from '~/utils/notifications'
import { getSetting, SettingKey } from '~/utils/settings'

/**
 * Notifications de l'application (cf. `utils/notifications.ts`). Masquées et
 * déjà signalées : propres à l'appareil (`localStorage`). Notifications système
 * du navigateur en option, seulement application ouverte (aucun serveur d'envoi).
 */
const DISMISSED_KEY = 'finemix-notifications-dismissed'
const SYSTEM_KEY = 'finemix-notifications-system'
const NOTIFIED_KEY = 'finemix-notifications-notified'
/** Nombre de clés conservées (les plus récentes). */
const MAX_KEYS = 200

function readKeys(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}
function writeKeys(key: string, keys: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(keys.slice(-MAX_KEYS)))
  } catch {
    // Stockage indisponible : valable pour la session.
  }
}

const dismissed = ref<string[]>(import.meta.client ? readKeys(DISMISSED_KEY) : [])
function readSystemEnabled(): boolean {
  try {
    return localStorage.getItem(SYSTEM_KEY) === '1'
  } catch {
    return false
  }
}
const systemEnabled = ref(import.meta.client && readSystemEnabled())
/** Horloge (date du jour, échéances), rafraîchie régulièrement. */
const now = ref(new Date())
let clockStarted = false

/**
 * Notification système. Android (Chrome) interdit `new Notification()` : passer
 * par le service worker de la PWA, avec repli sur le constructeur ailleurs.
 */
async function showSystemNotification(n: AppNotification) {
  const options = { body: n.description, tag: n.key, icon: '/pwa-192x192.png' }
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) {
      await registration.showNotification(n.title, options)
      return
    }
  } catch {
    // Pas de service worker utilisable : repli ci-dessous.
  }
  try {
    new Notification(n.title, options)
  } catch {
    // Notifications indisponibles sur ce navigateur.
  }
}

function createNotifications() {
  const { db, pending, accounts, transactions, categories } = useLedger()
  const bank = useBankSync()
  const cloud = useCloudSync()
  const { data: lastBackupAt, pending: backupPending } = useLiveQuery(() => getSetting<string>(db, SettingKey.LastBackupAt))

  if (import.meta.client && !clockStarted) {
    clockStarted = true
    setInterval(() => (now.value = new Date()), 10 * 60_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') now.value = new Date()
    })
  }

  const all = computed<AppNotification[]>(() => {
    // Rien tant que tout n'est pas chargé (sinon « Aucune sauvegarde » s'afficherait un instant).
    if (pending.value || backupPending.value) return []
    const today = toIsoDate(now.value)
    const month = today.slice(0, 7)
    return buildNotifications({
      today,
      now: now.value,
      limits: computeLimits({ transactions: transactions.value, accounts: accounts.value, categories: categories.value, start: `${month}-01`, end: lastDayOfMonth(month) }),
      connections: bank.connections.value,
      cloudError: cloud.state.value.lastError,
      cloudErrorAt: cloud.state.value.lastErrorAt,
      syncMode: cloud.state.value.mode,
      passwordToChoose: cloud.mustChoosePassword.value === true,
      lastBackupAt: lastBackupAt.value,
      hasData: transactions.value.length > 0,
      accounts: accounts.value
    })
  })
  const active = computed(() => all.value.filter(n => !dismissed.value.includes(n.key)))

  function dismiss(key: string) {
    if (dismissed.value.includes(key)) return
    dismissed.value = [...dismissed.value, key]
    writeKeys(DISMISSED_KEY, dismissed.value)
  }
  function dismissAll() {
    dismissed.value = [...dismissed.value, ...active.value.map(n => n.key)]
    writeKeys(DISMISSED_KEY, dismissed.value)
  }

  const systemSupported = import.meta.client && 'Notification' in window

  async function setSystemEnabled(value: boolean) {
    if (value && systemSupported && Notification.permission !== 'granted') {
      if (await Notification.requestPermission() !== 'granted') value = false
    }
    systemEnabled.value = value
    try {
      localStorage.setItem(SYSTEM_KEY, value ? '1' : '0')
    } catch {
      // Stockage indisponible.
    }
    // Les alertes déjà présentes ne sont pas signalées d'un coup à l'activation.
    if (value) writeKeys(NOTIFIED_KEY, [...readKeys(NOTIFIED_KEY), ...active.value.map(n => n.key)])
  }

  /** Signale une seule fois chaque nouvelle alerte par une notification système (onglet en arrière-plan). */
  function notifySystem() {
    if (!systemEnabled.value || !systemSupported || Notification.permission !== 'granted') return
    const notified = readKeys(NOTIFIED_KEY)
    const fresh = active.value.filter(n => !notified.includes(n.key))
    if (fresh.length === 0) return
    // Enregistrées avant l'affichage : une erreur d'affichage ne se répète pas.
    writeKeys(NOTIFIED_KEY, [...notified, ...fresh.map(n => n.key)])
    if (document.visibilityState === 'hidden') {
      for (const n of fresh) void showSystemNotification(n)
    }
  }

  return { active, dismiss, dismissAll, systemSupported, systemEnabled: readonly(systemEnabled), setSystemEnabled, notifySystem }
}

let shared: ReturnType<typeof createNotifications> | undefined

/**
 * Instance unique, partagée par la cloche et le point rouge du menu (téléphone) :
 * un seul calcul et une seule lecture des données, quel que soit le nombre
 * d'appelants ou de remontages (portée détachée, jamais libérée).
 */
export function useNotifications() {
  shared ??= effectScope(true).run(createNotifications)!
  return shared
}
