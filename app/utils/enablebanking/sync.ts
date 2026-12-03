import type { Account, Connection, ConnectionAccount } from '~/types/finance'
import { toIsoDate } from '../dates'
import type { FinemixDB } from '../db'
import { importStatement, replacePendingTransactions } from '../ledger'
import { getSetting, setSetting, SettingKey } from '../settings'
import { decryptJson, encryptJson, type EncryptedBlob } from '../vault'
import { EnableBankingClient, EnableBankingError, type EbAspsp, type EbSession, type EbSessionAccount } from './client'
import { importPrivateKey, signJwt } from './jwt'
import { mapTransactions, pickBalance } from './mapping'

/**
 * Connexion et synchronisation Enable Banking (cf. docs/plan.md §5).
 * Toutes les données restent locales ; seuls les appels à l'API transitent
 * par le proxy sans état.
 */

export interface BankCredentials {
  applicationId: string
  privateKeyPem: string
}

export interface PendingAuth {
  state: string
  aspspName: string
  aspspCountry: string
  /** Renouvellement d'une connexion existante. */
  connectionId?: string
  /** Durée maximale de consentement de la banque (secondes). */
  maxConsentSeconds?: number
  createdAt: string
}

/** Durée maximale d'un consentement PSD2 demandée (180 jours). */
export const MAX_CONSENT_DAYS = 180
/** Intervalle minimal entre deux synchronisations automatiques (limite PSD2 ≈ 4 accès par jour). */
export const AUTO_SYNC_INTERVAL_HOURS = 6
/** Historique demandé à la première synchronisation. */
export const INITIAL_HISTORY_DAYS = 90
/** Recouvrement des synchronisations suivantes (opérations comptabilisées en retard). */
export const SYNC_OVERLAP_DAYS = 10
/** Alerte de renouvellement avant l'expiration du consentement. */
export const RENEWAL_WARNING_DAYS = 14
/** Durée de validité d'une demande d'autorisation en attente (retour de la banque). */
export const PENDING_AUTH_TTL_MINUTES = 60

const DAY = 86_400_000

// --- Identifiants ------------------------------------------------------------------

export async function saveCredentials(db: FinemixDB, key: CryptoKey, credentials: BankCredentials): Promise<void> {
  await setSetting(db, SettingKey.EbCredentials, await encryptJson(key, credentials))
}

export async function loadCredentials(db: FinemixDB, key: CryptoKey): Promise<BankCredentials | undefined> {
  const blob = await getSetting<EncryptedBlob>(db, SettingKey.EbCredentials)
  return blob ? decryptJson<BankCredentials>(key, blob) : undefined
}

/** Client authentifié : le JWT est signé localement et réutilisé ~50 minutes. */
export async function createClient(credentials: BankCredentials, fetchImpl?: typeof fetch): Promise<EnableBankingClient> {
  const privateKey = await importPrivateKey(credentials.privateKeyPem)
  let token: { value: string, expiresAt: number } | undefined
  return new EnableBankingClient({
    fetch: fetchImpl,
    getToken: async () => {
      if (!token || token.expiresAt < Date.now()) {
        token = { value: await signJwt(privateKey, credentials.applicationId.trim()), expiresAt: Date.now() + 50 * 60_000 }
      }
      return token.value
    }
  })
}

// --- Connexion -------------------------------------------------------------------------

/** Démarre l'autorisation : renvoie l'URL de la banque vers laquelle rediriger. */
export async function beginConnection(
  db: FinemixDB,
  client: EnableBankingClient,
  input: { aspsp: Pick<EbAspsp, 'name' | 'country'> & Partial<Pick<EbAspsp, 'maximum_consent_validity'>>, redirectUrl: string, connectionId?: string },
  now: Date = new Date()
): Promise<string> {
  const maxSeconds = input.aspsp.maximum_consent_validity ?? MAX_CONSENT_DAYS * 86_400
  const validity = Math.min(maxSeconds * 1000, MAX_CONSENT_DAYS * DAY) - 60_000
  const pending: PendingAuth = {
    state: crypto.randomUUID(),
    aspspName: input.aspsp.name,
    aspspCountry: input.aspsp.country,
    maxConsentSeconds: maxSeconds,
    createdAt: now.toISOString(),
    ...(input.connectionId ? { connectionId: input.connectionId } : {})
  }
  const { url } = await client.startAuth({
    aspsp: { name: input.aspsp.name, country: input.aspsp.country },
    validUntil: new Date(now.getTime() + validity).toISOString(),
    state: pending.state,
    redirectUrl: input.redirectUrl
  })
  await setSetting(db, SettingKey.EbPendingAuth, pending)
  return url
}

function describeAccount(account: EbSessionAccount): ConnectionAccount {
  const iban = account.account_id?.iban?.replace(/\s+/g, '')
  return {
    uid: account.uid,
    ...(account.name || account.product || account.details ? { name: account.name ?? account.product ?? account.details } : {}),
    ...(iban ? { ibanEnd: iban.slice(-4) } : {}),
    ...(account.identification_hash ? { identificationHash: account.identification_hash } : {})
  }
}

/**
 * Propose un compte Finemix pour chaque compte bancaire : d'abord la liaison
 * précédente (renouvellement), sinon par établissement et nature du compte.
 */
export function suggestLinks(session: Pick<EbSession, 'accounts' | 'aspsp'>, accounts: Account[], institutionNames: Map<string, string>, previous: ConnectionAccount[] = []): ConnectionAccount[] {
  const used = new Set<string>()
  const sameBank = (a: Account) => {
    const name = (institutionNames.get(a.institutionId) ?? '').toLowerCase()
    const bank = session.aspsp.name.toLowerCase()
    return name !== '' && (bank.includes(name) || name.includes(bank))
  }

  return session.accounts.map((raw) => {
    const account = describeAccount(raw)
    const before = previous.find(p => (p.identificationHash && p.identificationHash === account.identificationHash)
      || (p.ibanEnd && p.ibanEnd === account.ibanEnd && p.name === account.name))
    let accountId = before?.accountId
    // Renouvellement : le lien inchangé garde sa date de synchronisation.
    const syncedAt = accountId ? before?.syncedAt : undefined
    if (!accountId) {
      const candidates = accounts.filter(a => sameBank(a) && !used.has(a.id))
      const isSavings = raw.cash_account_type === 'SVGS' || /livret|epargne|épargne|savings/i.test(account.name ?? '')
      accountId = (isSavings
        ? candidates.find(a => a.type === 'savings')
        : candidates.find(a => a.type === 'checking'))?.id
        ?? candidates.find(a => a.externalId === 'DEFAULT')?.id
    }
    if (accountId) used.add(accountId)
    return accountId ? { ...account, accountId, ...(syncedAt ? { syncedAt } : {}) } : account
  })
}

/** Termine l'autorisation au retour de la banque et enregistre la connexion. */
export async function completeConnection(db: FinemixDB, client: EnableBankingClient, input: { code: string, state: string }, now: Date = new Date()): Promise<Connection> {
  const pending = await getSetting<PendingAuth>(db, SettingKey.EbPendingAuth)
  if (!pending || pending.state !== input.state) {
    throw new EnableBankingError('Demande de connexion inconnue ou expirée : recommencez depuis les Paramètres.', 400)
  }
  if (now.getTime() - Date.parse(pending.createdAt) > PENDING_AUTH_TTL_MINUTES * 60_000) {
    await db.settings.delete(SettingKey.EbPendingAuth)
    throw new EnableBankingError('Demande de connexion expirée (plus d\'une heure) : recommencez depuis les Paramètres.', 400)
  }
  const session = await client.createSession(input.code)

  return db.transaction('rw', [db.connections, db.institutions, db.accounts, db.settings], async () => {
    let institution = await db.institutions.filter(i => i.name.toLowerCase() === session.aspsp.name.toLowerCase()
      || i.aspspName === session.aspsp.name).first()
    if (!institution) {
      institution = { id: crypto.randomUUID(), name: session.aspsp.name, provider: 'enablebanking', aspspName: session.aspsp.name }
      await db.institutions.add(institution)
    } else if (!institution.aspspName) {
      await db.institutions.update(institution.id, { aspspName: session.aspsp.name, provider: 'enablebanking' })
    }

    const previous = pending.connectionId ? await db.connections.get(pending.connectionId) : undefined
    const institutions = new Map((await db.institutions.toArray()).map(i => [i.id, i.name]))
    const accounts = suggestLinks(session, await db.accounts.toArray(), institutions, previous?.accounts)

    const maxConsentSeconds = pending.maxConsentSeconds ?? previous?.maxConsentSeconds
    const connection: Connection = {
      id: previous?.id ?? crypto.randomUUID(),
      institutionId: institution.id,
      aspspName: session.aspsp.name,
      aspspCountry: session.aspsp.country,
      sessionId: session.session_id,
      validUntil: session.access.valid_until,
      status: 'active',
      accounts,
      ...(previous?.lastSyncAt ? { lastSyncAt: previous.lastSyncAt } : {}),
      ...(maxConsentSeconds ? { maxConsentSeconds } : {})
    }
    await db.connections.put(connection)
    await db.settings.delete(SettingKey.EbPendingAuth)
    return connection
  })
}

/**
 * Enregistre la liaison comptes bancaires → comptes Finemix. Un compte sans
 * relevé (Livret A, mode `transfers`) relié à la banque passe en mode
 * `statement` : son solde vient désormais de la banque.
 */
export async function linkAccounts(db: FinemixDB, connectionId: string, links: Record<string, string | undefined>): Promise<void> {
  await db.transaction('rw', db.connections, db.accounts, async () => {
    const connection = await db.connections.get(connectionId)
    if (!connection) return
    // Un compte nouvellement relié (ou relié ailleurs) repart de l'historique initial.
    const accounts = connection.accounts.map(({ accountId: old, syncedAt, ...rest }): ConnectionAccount => {
      const accountId = links[rest.uid]
      if (!accountId) return rest
      return accountId === old && syncedAt ? { ...rest, accountId, syncedAt } : { ...rest, accountId }
    })
    await db.connections.update(connectionId, { accounts })
    for (const link of accounts) {
      if (!link.accountId) continue
      const account = await db.accounts.get(link.accountId)
      if (account?.balanceMode === 'transfers') await db.accounts.update(account.id, { balanceMode: 'statement' })
    }
  })
}

// --- Synchronisation ---------------------------------------------------------------------

export interface SyncResult {
  added: number
  duplicates: number
  accounts: number
}

/** Le consentement est-il expiré (ou la connexion marquée expirée) ? */
export function isExpired(connection: Connection, now: Date = new Date()): boolean {
  return connection.status === 'expired' || Date.parse(connection.validUntil) <= now.getTime()
}

/** Jours restants avant l'expiration du consentement (négatif si expiré). */
export function daysLeft(connection: Connection, now: Date = new Date()): number {
  return Math.floor((Date.parse(connection.validUntil) - now.getTime()) / DAY)
}

/**
 * Synchronisation automatique due : au plus toutes les 6 h, consentement
 * valide. Après une erreur (ex. quota de la banque dépassé), on attend aussi
 * 6 h avant de réessayer automatiquement.
 */
export function isSyncDue(connection: Connection, now: Date = new Date()): boolean {
  if (isExpired(connection, now) || !connection.accounts.some(a => a.accountId)) return false
  const attempts = [connection.lastSyncAt, connection.status === 'error' ? connection.lastErrorAt : undefined]
    .filter((d): d is string => Boolean(d))
    .map(d => Date.parse(d))
  if (attempts.length === 0) return true
  return now.getTime() - Math.max(...attempts) >= AUTO_SYNC_INTERVAL_HOURS * 3_600_000
}

/** Date de début des opérations demandées. */
export function syncStartDate(link: ConnectionAccount, now: Date = new Date()): string {
  const from = link.syncedAt
    ? Date.parse(link.syncedAt) - SYNC_OVERLAP_DAYS * DAY
    : now.getTime() - INITIAL_HISTORY_DAYS * DAY
  return toIsoDate(new Date(from))
}

/** Synchronise les soldes et opérations des comptes liés d'une connexion. */
export async function syncConnection(db: FinemixDB, client: EnableBankingClient, connectionId: string, now: Date = new Date()): Promise<SyncResult> {
  const connection = await db.connections.get(connectionId)
  if (!connection) throw new EnableBankingError('Connexion introuvable.', 404)
  if (isExpired(connection, now)) {
    throw new EnableBankingError('Le consentement bancaire a expiré : renouvelez la connexion.', 401, 'EXPIRED_SESSION')
  }

  const result: SyncResult = { added: 0, duplicates: 0, accounts: 0 }
  const today = toIsoDate(now)
  const links = connection.accounts.map(link => ({ ...link }))

  try {
    for (const link of links) {
      if (!link.accountId) continue
      const account = await db.accounts.get(link.accountId)
      if (!account) continue

      const raw = await client.getTransactions(link.uid, syncStartDate(link, now))
      const transactions = mapTransactions(raw)
      const imported = await importStatement(db, { format: 'enable_banking', transactions, issues: [], unknownTypes: [] }, { accountId: account.id })
      // Opérations en attente : remplacées à chaque passage (après l'import des comptabilisées).
      const pending = mapTransactions(raw, 'PDNG')
      await replacePendingTransactions(db, account.id, pending)
      result.added += imported.added
      result.duplicates += imported.duplicates

      if (account.balanceMode === 'statement') {
        const balance = pickBalance(await client.getBalances(link.uid), today)
        if (balance && (!account.balanceAt || account.balanceAt <= balance.date)) {
          // Solde provisoire (`XPCD`) : on retire les opérations en attente (débits et
          // crédits) pour garder un solde comptabilisé, comme le reste des calculs.
          const amount = balance.includesPending ? balance.amount - pending.reduce((sum, tx) => sum + tx.amount, 0) : balance.amount
          await db.accounts.update(account.id, { balance: amount, balanceAt: balance.date })
        }
      }
      link.syncedAt = now.toISOString()
      result.accounts++
    }
    await db.connections.update(connectionId, { accounts: links, lastSyncAt: now.toISOString(), status: 'active', lastError: undefined, lastErrorAt: undefined })
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const expired = error instanceof EnableBankingError && error.needsReconsent
    await db.connections.update(connectionId, { lastError: message, lastErrorAt: now.toISOString(), status: expired ? 'expired' : 'error' })
    throw error
  }
}

/** Renouvelle le consentement d'une connexion, avec la durée maximale acceptée par la banque. */
export async function renewConnection(db: FinemixDB, client: EnableBankingClient, connectionId: string, redirectUrl: string, now: Date = new Date()): Promise<string> {
  const connection = await db.connections.get(connectionId)
  if (!connection) throw new EnableBankingError('Connexion introuvable.', 404)
  return beginConnection(db, client, {
    aspsp: {
      name: connection.aspspName,
      country: connection.aspspCountry,
      ...(connection.maxConsentSeconds ? { maximum_consent_validity: connection.maxConsentSeconds } : {})
    },
    redirectUrl,
    connectionId
  }, now)
}

/** Supprime une connexion (les opérations déjà importées sont conservées). */
export async function deleteConnection(db: FinemixDB, connectionId: string, client?: EnableBankingClient): Promise<void> {
  const connection = await db.connections.get(connectionId)
  if (!connection) return
  if (client) {
    try {
      await client.deleteSession(connection.sessionId)
    } catch {
      // Session déjà expirée ou révoquée côté banque : sans importance.
    }
  }
  await db.connections.delete(connectionId)
}
