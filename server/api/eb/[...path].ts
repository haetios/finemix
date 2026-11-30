import type { H3Event } from 'h3'
import { allowedQueryKeys, EB_API_BASE, filterQuery, isBearerJwt, isSameOrigin } from '../../utils/ebProxy'

/**
 * Refus renvoyé directement (et non via `createError`, dont le gestionnaire
 * d'erreurs réécrit `Cache-Control`) : la réponse reste `no-store`.
 */
function deny(event: H3Event, status: number, message: string, error?: string) {
  setResponseStatus(event, status)
  setResponseHeader(event, 'Content-Type', 'application/json')
  return { ...(error ? { error } : {}), message }
}

/**
 * Proxy sans état vers l'API Enable Banking (contournement CORS).
 * Aucune donnée n'est stockée ni journalisée : la réponse est relayée telle quelle.
 */
export default defineEventHandler(async (event) => {
  // Jamais de mise en cache, y compris pour les réponses d'erreur.
  setResponseHeader(event, 'Cache-Control', 'no-store')

  const path = getRouterParam(event, 'path') ?? ''
  const allowed = allowedQueryKeys(event.method, path)
  if (!allowed) return deny(event, 404, 'Not Found')

  if (!isSameOrigin({ secFetchSite: getHeader(event, 'sec-fetch-site'), origin: getHeader(event, 'origin') }, getRequestHost(event))) {
    return deny(event, 403, 'Forbidden')
  }

  const authorization = getHeader(event, 'authorization')
  if (!isBearerJwt(authorization)) return deny(event, 401, 'Unauthorized')

  const query = filterQuery(getQuery(event), allowed)
  const body = event.method === 'POST' ? await readRawBody(event, 'utf8') : undefined
  if (body !== undefined && body.length > 16_384) return deny(event, 413, 'Payload Too Large')

  // L'utilisateur est présent (synchronisation lancée depuis l'application) :
  // certaines banques l'exigent et lèvent alors la limite d'accès sans PSU.
  const ip = getRequestIP(event, { xForwardedFor: true })
  const userAgent = getHeader(event, 'user-agent')

  let response: Response
  try {
    response = await fetch(`${EB_API_BASE}/${path}${query.size ? `?${query}` : ''}`, {
      method: event.method,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(ip ? { 'Psu-Ip-Address': ip } : {}),
        ...(userAgent ? { 'Psu-User-Agent': userAgent.slice(0, 512) } : {})
      },
      body
    })
  } catch {
    return deny(event, 502, 'Enable Banking injoignable.', 'UPSTREAM_UNREACHABLE')
  }

  setResponseStatus(event, response.status)
  setResponseHeader(event, 'Content-Type', response.headers.get('content-type') ?? 'application/json')
  return await response.text()
})
