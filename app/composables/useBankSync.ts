import type { Connection } from '~/types/finance'
import type { EnableBankingClient, EbAspsp } from '~/utils/enablebanking/client'
import { importPrivateKey } from '~/utils/enablebanking/jwt'
import {
  beginConnection,
  completeConnection,
  createClient,
  deleteConnection,
  isSyncDue,
  loadCredentials,
  renewConnection,
  saveCredentials,
  syncConnection,
  type SyncResult
} from '~/utils/enablebanking/sync'
import { clearDeviceKey, loadDeviceKey, saveDeviceKey } from '~/utils/deviceKey'
import { createVault, keyMatchesVault, unlockVault, type VaultHeader } from '~/utils/vault'

/**
 * État partagé de la synchronisation bancaire. La clé du coffre et le client
 * ne vivent qu'en mémoire : un rechargement de page reverrouille le coffre,
 * sauf si l'option « Se souvenir sur cet appareil » est active (clé non
 * exportable gardée dans une base IndexedDB propre à l'appareil, cf.
 * `utils/deviceKey.ts` ; déverrouillage automatique au démarrage par
 * `plugins/bank-autosync.client.ts`).
 */
const key = shallowRef<CryptoKey>()
const client = shallowRef<EnableBankingClient>()
const syncing = ref(false)
const remembered = ref(false)

export function useBankSync() {
  const db = getDb()
  const toast = useToast()

  const { data } = useLiveQuery(async () => ({
    vault: await getSetting<VaultHeader>(db, SettingKey.Vault),
    hasCredentials: Boolean(await getSetting(db, SettingKey.EbCredentials)),
    connections: await db.connections.toArray()
  }))

  const hasVault = computed(() => Boolean(data.value?.vault))
  const hasCredentials = computed(() => Boolean(data.value?.hasCredentials))
  const connections = computed<Connection[]>(() => data.value?.connections ?? [])
  const unlocked = computed(() => Boolean(key.value))
  const ready = computed(() => Boolean(client.value))

  async function loadVaultHeader(): Promise<VaultHeader | undefined> {
    return getSetting<VaultHeader>(db, SettingKey.Vault)
  }

  async function refreshClient() {
    if (!key.value) return
    const credentials = await loadCredentials(db, key.value)
    client.value = credentials ? markRaw(await createClient(credentials)) : undefined
  }

  async function remember(value: boolean) {
    if (value && key.value) await saveDeviceKey(key.value)
    else await clearDeviceKey()
    remembered.value = value && Boolean(key.value)
  }

  /** Crée le coffre (première fois) et le garde déverrouillé pour la session. */
  async function createAndUnlock(passphrase: string, options: { remember?: boolean } = {}) {
    const created = await createVault(passphrase)
    await setSetting(db, SettingKey.Vault, created.header)
    key.value = markRaw(created.key)
    if (options.remember) await remember(true)
  }

  /** Déverrouille le coffre, puis lance les synchronisations dues. */
  async function unlock(passphrase: string, options: { autoSync?: boolean, remember?: boolean } = {}) {
    const header = await loadVaultHeader()
    if (!header) throw new Error('Aucune phrase secrète n\'est encore définie.')
    key.value = markRaw(await unlockVault(header, passphrase))
    if (options.remember) await remember(true)
    await refreshClient()
    if (options.autoSync !== false) void syncDue()
  }

  /**
   * Déverrouillage silencieux avec la clé mémorisée sur cet appareil (si
   * l'option est active), suivi des synchronisations dues.
   */
  async function unlockWithDeviceKey(options: { autoSync?: boolean } = {}): Promise<boolean> {
    if (key.value) return true
    const [header, stored] = await Promise.all([loadVaultHeader(), loadDeviceKey().catch(() => undefined)])
    if (!header || !stored) return false
    if (!await keyMatchesVault(header, stored)) {
      await clearDeviceKey() // coffre réinitialisé entre-temps
      return false
    }
    key.value = markRaw(stored)
    remembered.value = true
    await refreshClient()
    if (options.autoSync !== false) void syncDue()
    return true
  }

  /** Verrouille et oublie la clé mémorisée sur cet appareil. */
  async function lock() {
    key.value = undefined
    client.value = undefined
    await remember(false)
  }

  /** Vérifie puis enregistre (chiffrés) les identifiants Enable Banking. */
  async function saveBankCredentials(applicationId: string, privateKeyPem: string) {
    if (!key.value) throw new Error('Coffre verrouillé.')
    await importPrivateKey(privateKeyPem) // lève une erreur lisible si la clé est invalide
    const candidate = await createClient({ applicationId: applicationId.trim(), privateKeyPem })
    await candidate.listAspsps('FR') // vérifie que l'API accepte le jeton
    await saveCredentials(db, key.value, { applicationId: applicationId.trim(), privateKeyPem })
    client.value = markRaw(candidate)
  }

  /** Oublie le coffre et les identifiants (phrase perdue) : les connexions devront être recréées. */
  async function resetVault() {
    await db.transaction('rw', db.settings, db.connections, async () => {
      await db.settings.bulkDelete([SettingKey.Vault, SettingKey.EbCredentials, SettingKey.EbPendingAuth])
      await db.connections.clear()
    })
    await lock()
  }

  function requireClient(): EnableBankingClient {
    if (!client.value) throw new Error('Déverrouillez d\'abord la connexion bancaire.')
    return client.value
  }

  function redirectUrl() {
    return `${window.location.origin}/bank/callback`
  }

  /** Banques disponibles dans un pays (Trade Republic peut être rangé sous « DE »). */
  async function listBanks(country = 'FR'): Promise<EbAspsp[]> {
    return requireClient().listAspsps(country)
  }

  /** Redirige vers la banque pour autoriser l'accès. */
  async function connect(aspsp: Pick<EbAspsp, 'name' | 'country'> & Partial<EbAspsp>) {
    const url = await beginConnection(db, requireClient(), { aspsp, redirectUrl: redirectUrl() })
    window.location.assign(url)
  }

  /** Redirige vers la banque pour renouveler le consentement d'une connexion. */
  async function renew(connectionId: string) {
    const url = await renewConnection(db, requireClient(), connectionId, redirectUrl())
    window.location.assign(url)
  }

  async function complete(code: string, state: string) {
    return completeConnection(db, requireClient(), { code, state })
  }

  async function sync(connectionId: string): Promise<SyncResult> {
    return syncConnection(db, requireClient(), connectionId)
  }

  /** Synchronise toutes les connexions (ou seulement celles qui sont dues). */
  async function syncAll(options: { onlyDue?: boolean } = {}) {
    if (syncing.value || !client.value) return
    // Lecture directe (et non via la requête réactive, peut-être pas encore chargée).
    const all = await db.connections.toArray()
    const targets = all.filter(c => (options.onlyDue ? isSyncDue(c) : c.status !== 'expired' && c.accounts.some(a => a.accountId)))
    if (targets.length === 0) return
    syncing.value = true
    let added = 0
    const errors: string[] = []
    try {
      for (const connection of targets) {
        try {
          added += (await sync(connection.id)).added
        } catch (error) {
          errors.push(`${connection.aspspName} : ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    } finally {
      syncing.value = false
    }
    if (errors.length > 0) {
      toast.add({ title: 'Synchronisation incomplète', description: errors.join(' '), color: 'warning', icon: 'i-lucide-triangle-alert' })
    } else {
      toast.add({ title: 'Comptes synchronisés', description: `${added} nouvelle${added > 1 ? 's' : ''} opération${added > 1 ? 's' : ''}.`, color: 'success', icon: 'i-lucide-refresh-cw' })
    }
  }

  async function syncDue() {
    await syncAll({ onlyDue: true })
  }

  async function disconnect(connectionId: string) {
    await deleteConnection(db, connectionId, client.value)
  }

  /** Clé du coffre déverrouillé (aussi utilisée par la synchronisation entre appareils). */
  const vaultKey = computed(() => key.value)

  return {
    hasVault, hasCredentials, connections, unlocked, ready, syncing, remembered, vaultKey, loadVaultHeader,
    createAndUnlock, unlock, unlockWithDeviceKey, lock, remember, saveBankCredentials, resetVault,
    listBanks, connect, renew, complete, sync, syncAll, disconnect, redirectUrl
  }
}
