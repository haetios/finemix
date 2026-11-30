import { denyMarketRequest, fetchYahooJson, isOwnRequest } from '../../utils/marketProxy'
import { isValidRange, isValidSymbol, parseChart, YAHOO_CHART_URL } from '../../utils/quotes'

/** Cours de clôture journaliers d'une cotation (symbole Yahoo, ex. `WPEA.PA`). */
export default defineEventHandler(async (event) => {
  if (!isOwnRequest(event)) return denyMarketRequest(event, 403, 'Forbidden')
  const { symbol, range } = getQuery(event)
  if (!isValidSymbol(symbol)) return denyMarketRequest(event, 400, 'Symbole invalide.')
  if (!isValidRange(range)) return denyMarketRequest(event, 400, 'Période invalide.')

  const url = new URL(`${YAHOO_CHART_URL}/${encodeURIComponent(symbol)}`)
  url.search = new URLSearchParams({ range, interval: '1d' }).toString()
  const chart = parseChart((await fetchYahooJson(url) ?? {}) as Parameters<typeof parseChart>[0])
  if (!chart) return denyMarketRequest(event, 502, 'Cours indisponibles pour ce titre.')

  // Cours du jour : cache CDN d'une heure, servi périmé pendant la mise à jour.
  setResponseHeader(event, 'Cache-Control', 'public, max-age=900, s-maxage=3600, stale-while-revalidate=86400')
  return chart
})
