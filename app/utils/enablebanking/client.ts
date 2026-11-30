/**
 * Client de l'API Enable Banking (AIS), appelé via le proxy sans état
 * `/api/eb/*` (cf. docs/plan.md §5). Chaque requête porte un JWT signé dans
 * le navigateur.
 */

export interface EbAspsp {
  name: string
  country: string
  logo?: string
  psu_types: string[]
  maximum_consent_validity: number
  beta: boolean
}

export interface EbAmount {
  amount: string
  currency: string
}

export interface EbSessionAccount {
  uid: string
  name?: string
  details?: string
  product?: string
  currency?: string
  cash_account_type?: string
  account_id?: { iban?: string }
  identification_hash?: string
}

export interface EbSession {
  session_id: string
  accounts: EbSessionAccount[]
  aspsp: { name: string, country: string }
  access: { valid_until: string }
}

export interface EbSessionStatus {
  status: 'AUTHORIZED' | 'CANCELLED' | 'CLOSED' | 'EXPIRED' | 'INVALID' | 'PENDING_AUTHORIZATION' | 'RETURNED_FROM_BANK' | 'REVOKED'
  access?: { valid_until: string }
}

export interface EbBalance {
  name?: string
  balance_amount: EbAmount
  balance_type: string
  reference_date?: string
}

export interface EbTransaction {
  entry_reference?: string | null
  transaction_id?: string | null
  transaction_amount: EbAmount
  credit_debit_indicator: 'CRDT' | 'DBIT'
  status: string
  booking_date?: string | null
  value_date?: string | null
  transaction_date?: string | null
  remittance_information?: string[] | null
  creditor?: { name?: string | null } | null
  debtor?: { name?: string | null } | null
  bank_transaction_code?: { description?: string | null, code?: string | null, sub_code?: string | null } | null
  merchant_category_code?: string | null
}

export class EnableBankingError extends Error {
  override name = 'EnableBankingError'
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
  }

  /** Session expirée, révoquée ou inconnue : il faut renouveler le consentement. */
  get needsReconsent(): boolean {
    return this.code === 'EXPIRED_SESSION' || this.code === 'REVOKED_SESSION' || this.code === 'CLOSED_SESSION'
      || (this.status === 404 && /session/i.test(this.message))
  }
}

/** Message lisible (en français) pour une erreur de l'API. */
export function describeError(status: number, code: string | undefined, message: string | undefined): string {
  if (code === 'ASPSP_RATE_LIMIT_EXCEEDED' || status === 429) {
    return 'La banque limite le nombre de synchronisations (souvent 4 par jour). Réessayez plus tard.'
  }
  if (code === 'EXPIRED_SESSION') return 'Le consentement bancaire a expiré : renouvelez la connexion.'
  const reason = message ? ` (${message})` : ''
  if (status === 401) return `Identifiants Enable Banking refusés : vérifiez l'identifiant d'application et la clé privée${reason}.`
  if (status === 403) return `Accès refusé par Enable Banking : application inconnue, en attente d'activation, ou compte non lié en mode restreint${reason}.`
  if (status >= 500) return 'Enable Banking ou la banque est momentanément indisponible. Réessayez plus tard.'
  return message ? `Enable Banking : ${message}` : `Erreur Enable Banking (${status}).`
}

export interface ClientOptions {
  /** Fournit un JWT valide (signé à la demande). */
  getToken: () => Promise<string>
  baseUrl?: string
  fetch?: typeof fetch
}

export class EnableBankingClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: ClientOptions) {
    this.baseUrl = options.baseUrl ?? '/api/eb'
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  private async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) params.set(key, value)
    const url = `${this.baseUrl}/${path}${params.size ? `?${params}` : ''}`

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${await this.options.getToken()}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
    } catch {
      throw new EnableBankingError('Connexion impossible : vérifiez votre accès à Internet.', 0)
    }

    const text = await response.text()
    let data: unknown
    try {
      data = text ? JSON.parse(text) : undefined
    } catch {
      data = undefined
    }

    if (!response.ok) {
      const err = (data ?? {}) as { error?: string, message?: string, detail?: unknown }
      throw new EnableBankingError(describeError(response.status, err.error, err.message), response.status, err.error)
    }
    return data as T
  }

  async listAspsps(country = 'FR'): Promise<EbAspsp[]> {
    const data = await this.request<{ aspsps: EbAspsp[] }>('GET', 'aspsps', undefined, { country, psu_type: 'personal', service: 'AIS' })
    return data.aspsps
  }

  startAuth(input: { aspsp: { name: string, country: string }, validUntil: string, state: string, redirectUrl: string }) {
    return this.request<{ url: string, authorization_id: string }>('POST', 'auth', {
      access: { valid_until: input.validUntil },
      aspsp: input.aspsp,
      state: input.state,
      redirect_url: input.redirectUrl,
      psu_type: 'personal',
      language: 'fr'
    })
  }

  createSession(code: string) {
    return this.request<EbSession>('POST', 'sessions', { code })
  }

  getSession(sessionId: string) {
    return this.request<EbSessionStatus>('GET', `sessions/${encodeURIComponent(sessionId)}`)
  }

  deleteSession(sessionId: string) {
    return this.request<{ message: string }>('DELETE', `sessions/${encodeURIComponent(sessionId)}`)
  }

  async getBalances(uid: string): Promise<EbBalance[]> {
    const data = await this.request<{ balances: EbBalance[] }>('GET', `accounts/${encodeURIComponent(uid)}/balances`)
    return data.balances ?? []
  }

  /** Toutes les opérations depuis `dateFrom`, pages comprises (`continuation_key`). */
  async getTransactions(uid: string, dateFrom: string, maxPages = 50): Promise<EbTransaction[]> {
    const all: EbTransaction[] = []
    let continuationKey: string | undefined
    for (let page = 0; page < maxPages; page++) {
      const data = await this.request<{ transactions: EbTransaction[], continuation_key?: string | null }>(
        'GET',
        `accounts/${encodeURIComponent(uid)}/transactions`,
        undefined,
        { date_from: dateFrom, continuation_key: continuationKey }
      )
      all.push(...(data.transactions ?? []))
      continuationKey = data.continuation_key ?? undefined
      if (!continuationKey) break
    }
    return all
  }
}
