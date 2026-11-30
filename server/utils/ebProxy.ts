/**
 * Règles du proxy Enable Banking (cf. docs/plan.md §2.1) : liste blanche
 * stricte des appels AIS, requêtes de même origine uniquement, rien n'est
 * stocké ni journalisé. Sans la clé privée de l'utilisateur (signée dans son
 * navigateur), ce proxy ne permet rien.
 */

export const EB_API_BASE = 'https://api.enablebanking.com'

type Method = 'GET' | 'POST' | 'DELETE'

const ID = '[A-Za-z0-9-]{1,128}'

const ROUTES: { method: Method, pattern: RegExp, query: string[] }[] = [
  { method: 'GET', pattern: /^aspsps$/, query: ['country', 'psu_type', 'service'] },
  { method: 'POST', pattern: /^auth$/, query: [] },
  { method: 'POST', pattern: /^sessions$/, query: [] },
  { method: 'GET', pattern: new RegExp(`^sessions/${ID}$`), query: [] },
  { method: 'DELETE', pattern: new RegExp(`^sessions/${ID}$`), query: [] },
  { method: 'GET', pattern: new RegExp(`^accounts/${ID}/balances$`), query: [] },
  { method: 'GET', pattern: new RegExp(`^accounts/${ID}/transactions$`), query: ['date_from', 'date_to', 'continuation_key', 'transaction_status'] }
]

/** Paramètres de requête autorisés pour l'appel, ou `undefined` si l'appel est refusé. */
export function allowedQueryKeys(method: string, path: string): string[] | undefined {
  return ROUTES.find(r => r.method === method && r.pattern.test(path))?.query
}

/** Ne garde que les paramètres autorisés (valeurs texte simples). */
export function filterQuery(query: Record<string, unknown>, allowed: string[]): URLSearchParams {
  const params = new URLSearchParams()
  for (const key of allowed) {
    const value = query[key]
    if (typeof value === 'string' && value.length <= 2048) params.set(key, value)
  }
  return params
}

/**
 * Requête émise par l'application elle-même ? Les navigateurs envoient
 * `Sec-Fetch-Site` et `Origin` : on refuse tout appel inter-sites.
 */
export function isSameOrigin(headers: { secFetchSite?: string, origin?: string }, host: string): boolean {
  if (headers.secFetchSite && headers.secFetchSite !== 'same-origin') return false
  if (headers.origin) {
    try {
      return new URL(headers.origin).host === host
    } catch {
      return false
    }
  }
  return true
}

/** En-tête d'autorisation attendu : un JWT (trois segments base64url). */
export function isBearerJwt(authorization: string | undefined): authorization is string {
  return /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization ?? '')
}
