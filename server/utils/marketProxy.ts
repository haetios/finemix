import type { H3Event } from 'h3'
import { isSameOrigin } from './ebProxy'

/**
 * Refus renvoyé directement (et non via `createError`, dont le gestionnaire
 * d'erreurs réécrit `Cache-Control`) : la réponse reste `no-store`.
 */
export function denyMarketRequest(event: H3Event, status: number, message: string) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  setResponseStatus(event, status)
  setResponseHeader(event, 'Content-Type', 'application/json')
  return { message }
}

/** Appel émis par l'application elle-même (même origine) ? */
export function isOwnRequest(event: H3Event): boolean {
  return isSameOrigin({ secFetchSite: getHeader(event, 'sec-fetch-site'), origin: getHeader(event, 'origin') }, getRequestHost(event))
}

/** Taille maximale d'une réponse de Yahoo (historique « max » d'un titre ancien ≈ 1 Mo). */
const MAX_RESPONSE_CHARS = 4_000_000

/**
 * Appel à Yahoo Finance : URL construite à partir d'entrées déjà validées,
 * sans cookie ni donnée de l'utilisateur, avec un délai maximal.
 */
export async function fetchYahooJson(url: URL): Promise<unknown | undefined> {
  try {
    const response = await fetch(url, {
      headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Finemix)' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    })
    if (!response.ok) return undefined
    // Réponse plafonnée : l'hôte est fixe, mais rien ne garantit sa taille.
    const text = await response.text()
    if (text.length > MAX_RESPONSE_CHARS) return undefined
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
