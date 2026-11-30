import { denyMarketRequest, fetchYahooJson, isOwnRequest } from '../../utils/marketProxy'
import { isValidIsin, rankListings, YAHOO_SEARCH_URL } from '../../utils/quotes'

/** Cotations d'un titre à partir de son ISIN, celles en EUR d'abord. */
export default defineEventHandler(async (event) => {
  if (!isOwnRequest(event)) return denyMarketRequest(event, 403, 'Forbidden')
  const { isin } = getQuery(event)
  if (!isValidIsin(isin)) return denyMarketRequest(event, 400, 'ISIN invalide.')

  const url = new URL(YAHOO_SEARCH_URL)
  url.search = new URLSearchParams({ q: isin, quotesCount: '10', newsCount: '0', listsCount: '0' }).toString()
  const json = await fetchYahooJson(url)
  if (!json || typeof json !== 'object') return denyMarketRequest(event, 502, 'Service de cours injoignable.')

  // Données publiques et stables : cache CDN d'un jour.
  setResponseHeader(event, 'Cache-Control', 'public, max-age=3600, s-maxage=86400')
  return { isin, listings: rankListings(json) }
})
