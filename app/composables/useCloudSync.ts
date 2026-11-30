import type { IsoDateTime } from '~/types/finance'
import { adoptRemote, becomeReference, SyncError, syncOnce, type RemoteStore } from '~/utils/sync/engine'
import { getSupabase, supabaseRemote } from '~/utils/sync/supabase'
import { unlockVault, type VaultHeader } from '~/utils/vault'

/**
 * Synchronisation entre appareils (cf. docs/plan.md, phase 5) : mode « Local
 * uniquement » (par défaut, aucune requête vers Supabase) ou « Synchronisé ».
 *
 * L'état propre à l'appareil (mode, curseur, dernière synchronisation) est gardé
 * dans le `localStorage` : il n'entre ni dans les sauvegardes ni dans la
 * synchronisation, et sa perte ne coûte qu'une réception complète.
 */

export type SyncMode = 'local' | 'sync'

interface CloudSyncState {
  mode: SyncMode
  /** Premier branchement effectué (référence ou récupération). */
  linked: boolean
  cursor: IsoDateTime | null
  /** Compte auquel l'appareil est relié (une reconnexion au même compte garde le lien). */
  account?: string
  lastSyncAt?: IsoDateTime
  lastError?: string
  /** Horodatage de la dernière erreur (une alerte masquée revient si l'erreur se reproduit). */
  lastErrorAt?: IsoDateTime
}

const STORAGE_KEY = 'finemix-sync'
const DEFAULT_STATE: CloudSyncState = { mode: 'local', linked: false, cursor: null }

function readState(): CloudSyncState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...DEFAULT_STATE, ...JSON.parse(raw) as Partial<CloudSyncState> } : { ...DEFAULT_STATE }
  } catch {
    return { ...DEFAULT_STATE }
  }
}

const state = ref<CloudSyncState>(import.meta.client ? readState() : { ...DEFAULT_STATE })
const email = ref<string>()
const syncing = ref(false)
/** Données déjà présentes sur le compte (choix du premier branchement). */
const remoteHasData = ref<boolean>()
/**
 * Mot de passe encore provisoire (choisi par l'administrateur) : à remplacer avant
 * toute synchronisation. `undefined` tant que la session n'a pas été lue.
 */
const mustChoosePassword = ref<boolean>()
/** Longueur minimale d'un mot de passe choisi dans Finemix. */
export const PASSWORD_MIN_LENGTH = 10

/** Marque posée sur le compte Supabase une fois le mot de passe choisi par son titulaire. */
function passwordChosen(user: { user_metadata?: Record<string, unknown> } | null | undefined): boolean {
  return user?.user_metadata?.passwordChosen === true
}

/** Messages d'Auth Supabase les plus courants, en français. */
function passwordError(error: { code?: string, message: string }): string {
  if (error.code === 'same_password') return 'Choisissez un mot de passe différent de l\'actuel.'
  if (error.code === 'weak_password') return 'Mot de passe trop faible : allongez-le ou variez les caractères.'
  if (error.code === 'reauthentication_needed') return 'Reconnectez-vous puis réessayez.'
  return error.message
}

function save(changes: Partial<CloudSyncState>) {
  state.value = { ...state.value, ...changes }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.value))
  } catch {
    // Stockage indisponible : l'état reste en mémoire pour la session.
  }
}

export function useCloudSync() {
  const db = getDb()
  const bank = useBankSync()
  const config = useRuntimeConfig().public
  const settings = { url: String(config.supabaseUrl ?? ''), key: String(config.supabaseKey ?? '') }

  const configured = computed(() => Boolean(settings.url && settings.key))
  const signedIn = computed(() => Boolean(email.value))

  async function remote(): Promise<RemoteStore> {
    return supabaseRemote(await getSupabase(settings))
  }

  /** Session Supabase existante sur l'appareil (mode « Synchronisé » uniquement). */
  async function restoreSession() {
    if (state.value.mode !== 'sync' || !configured.value) return
    const supabase = await getSupabase(settings)
    const { data } = await supabase.auth.getSession()
    email.value = data.session?.user.email ?? undefined
    mustChoosePassword.value = Boolean(data.session) && !passwordChosen(data.session?.user)
  }

  async function signIn(address: string, password: string) {
    const supabase = await getSupabase(settings)
    const { data, error } = await supabase.auth.signInWithPassword({ email: address.trim(), password })
    if (error) throw new SyncError(error.message === 'Invalid login credentials' ? 'E-mail ou mot de passe incorrect.' : error.message)
    email.value = data.user?.email ?? address.trim()
    mustChoosePassword.value = !passwordChosen(data.user)
    // Reconnexion au même compte (session expirée) : l'appareil reste relié.
    const sameAccount = state.value.linked && state.value.account === data.user?.id
    save(sameAccount ? { mode: 'sync', lastError: undefined } : { mode: 'sync', linked: false, cursor: null, account: data.user?.id, lastError: undefined })
    remoteHasData.value = (await (await remote()).getVault()) !== null
  }

  /**
   * Nouveau mot de passe du compte connecté, marqué comme choisi par son titulaire ;
   * les autres sessions (ouvertes avec l'ancien mot de passe) sont fermées.
   */
  async function changePassword(password: string) {
    if (password.length < PASSWORD_MIN_LENGTH) throw new SyncError(`Au moins ${PASSWORD_MIN_LENGTH} caractères.`)
    const supabase = await getSupabase(settings)
    const { error } = await supabase.auth.updateUser({ password, data: { passwordChosen: true } })
    if (error) throw new SyncError(passwordError(error))
    mustChoosePassword.value = false
    await supabase.auth.signOut({ scope: 'others' }).catch(() => {})
  }

  /** Premier branchement : cet appareil devient la référence (coffre déverrouillé requis). */
  async function linkAsReference() {
    if (mustChoosePassword.value) throw new SyncError('Choisissez d\'abord votre mot de passe.')
    const key = bank.vaultKey.value
    const header = await bank.loadVaultHeader()
    if (!key || !header) throw new SyncError('Déverrouillez d\'abord la phrase secrète.')
    syncing.value = true
    try {
      const result = await becomeReference(db, await remote(), key, header)
      save({ linked: true, cursor: result.cursor, lastSyncAt: new Date().toISOString(), lastError: undefined })
      remoteHasData.value = true
    } finally {
      syncing.value = false
    }
  }

  /** Premier branchement : récupérer les données du compte avec sa phrase secrète. */
  async function linkByAdopting(passphrase: string) {
    if (mustChoosePassword.value) throw new SyncError('Choisissez d\'abord votre mot de passe.')
    const store = await remote()
    const header = await store.getVault() as VaultHeader | null
    if (!header) throw new SyncError('Aucune donnée sur ce compte : choisissez « Cet appareil devient la référence ».')
    let key: CryptoKey
    try {
      key = await unlockVault(header, passphrase)
    } catch {
      throw new SyncError('Phrase secrète incorrecte pour ce compte.')
    }
    syncing.value = true
    try {
      const result = await adoptRemote(db, store, key, header)
      save({ linked: true, cursor: result.cursor, lastSyncAt: new Date().toISOString(), lastError: undefined })
    } finally {
      syncing.value = false
    }
    // Le coffre local est désormais celui du compte : déverrouillage avec la même phrase
    // (et clé mémorisée sur l'appareil remplacée si l'option était active).
    await bank.unlock(passphrase, { autoSync: false, remember: bank.remembered.value })
  }

  /** Un passage de synchronisation (silencieux si rien n'est possible). */
  async function syncNow(): Promise<{ pulled: number, pushed: number } | undefined> {
    if (state.value.mode !== 'sync' || !state.value.linked || syncing.value || !configured.value) return undefined
    const key = bank.vaultKey.value
    if (!key) return undefined
    // Mot de passe provisoire : rien ne part tant que le titulaire n'a pas choisi le sien.
    if (mustChoosePassword.value === undefined) {
      await restoreSession()
      if (syncing.value) return undefined // un autre passage a démarré pendant la lecture de la session
    }
    if (mustChoosePassword.value !== false) return undefined
    syncing.value = true
    try {
      const result = await syncOnce(db, await remote(), key, state.value.cursor)
      save({ cursor: result.cursor, lastSyncAt: new Date().toISOString(), lastError: undefined })
      return result
    } catch (error) {
      save({ lastError: error instanceof Error ? error.message : String(error), lastErrorAt: new Date().toISOString() })
      throw error
    } finally {
      syncing.value = false
    }
  }

  /**
   * L'appareil n'est plus relié (sauvegarde restaurée, phrase secrète
   * réinitialisée) : il faudra choisir de nouveau « référence » ou « récupérer ».
   * Rien n'est envoyé d'ici là.
   */
  async function unlink() {
    if (state.value.mode !== 'sync') return
    await db.syncMeta.clear()
    save({ linked: false, cursor: null, lastError: undefined })
  }

  /** Retour au mode local : déconnexion, et suppression des données du compte si demandé. */
  async function switchToLocal(options: { deleteCloud?: boolean } = {}) {
    if (options.deleteCloud && !email.value) {
      throw new SyncError('Session expirée : reconnectez-vous (mode Synchronisé) pour supprimer les données du compte.')
    }
    if (configured.value && email.value) {
      const supabase = await getSupabase(settings)
      if (options.deleteCloud) await supabaseRemote(supabase).clear()
      await supabase.auth.signOut()
    }
    await db.syncMeta.clear()
    email.value = undefined
    remoteHasData.value = undefined
    mustChoosePassword.value = undefined
    save({ mode: 'local', linked: false, cursor: null, account: undefined, lastSyncAt: undefined, lastError: undefined })
  }

  return {
    state: readonly(state), configured, signedIn, email: readonly(email), syncing: readonly(syncing), remoteHasData: readonly(remoteHasData),
    mustChoosePassword: readonly(mustChoosePassword),
    restoreSession, signIn, changePassword, linkAsReference, linkByAdopting, syncNow, unlink, switchToLocal
  }
}
