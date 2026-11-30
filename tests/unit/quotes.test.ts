import { beforeEach, describe, expect, it } from 'vitest'
import type { FinemixDB } from '~/utils/db'
import { latestPrices, priceAt, rangeFor, refreshQuotes, setManualPrice, type FetchJson } from '~/utils/quotes'
import { getSetting, SettingKey } from '~/utils/settings'
import { createTestDb } from '../helpers'

const ISIN = 'IE0002XZSHO1'
let db: FinemixDB

beforeEach(() => {
  db = createTestDb()
})

/** Relais simulé : WPEA.PA (EUR) et une cotation en USD classée avant elle. */
function fakeRelay() {
  const calls: string[] = []
  const fetchJson: FetchJson = async (url) => {
    calls.push(url)
    if (url.startsWith('/api/quotes/search')) return { listings: [{ symbol: 'WPEA.US', exchange: 'NYSE' }, { symbol: 'WPEA.PA', exchange: 'Paris' }] }
    const symbol = new URL(url, 'http://x').searchParams.get('symbol')
    if (symbol === 'WPEA.US') return { symbol, currency: 'USD', price: 8, points: [] }
    return { symbol, currency: 'EUR', price: 6.949, points: [{ date: '2026-10-15', close: 7 }, { date: '2026-10-16', close: 7.215 }, { date: '2026-11-20', close: 6.9 }, { date: '2026-11-23', close: 6.949 }] }
  }
  return { calls, fetchJson }
}

describe('cours de bourse', () => {
  it('choisit la plage d\'historique minimale', () => {
    expect(rangeFor(3)).toBe('5d')
    expect(rangeFor(40)).toBe('3mo')
    expect(rangeFor(5000)).toBe('max')
  })

  it('retient la première cotation en EUR et enregistre les cours depuis le premier achat', async () => {
    const relay = fakeRelay()
    const now = new Date('2026-11-24T10:00:00Z')
    const result = await refreshQuotes(db, [{ key: ISIN, firstDate: '2026-10-16' }], { fetchJson: relay.fetchJson, now })
    expect(result).toEqual({ updated: [ISIN], failed: [] })
    expect((await getSetting(db, SettingKey.QuoteSources))).toMatchObject({ [ISIN]: { symbol: 'WPEA.PA', exchange: 'Paris' } })
    const quotes = await db.priceQuotes.toArray()
    expect(quotes.map(q => [q.date, q.close])).toEqual([['2026-10-16', 721.5], ['2026-11-20', 690], ['2026-11-23', 694.9]]) // le 15/10 est avant le premier achat
    expect(relay.calls.at(-1)).toBe('/api/quotes/chart?symbol=WPEA.PA&range=3mo')

    // Moins d'une heure plus tard : aucun nouvel appel.
    const count = relay.calls.length
    await refreshQuotes(db, [{ key: ISIN, firstDate: '2026-10-16' }], { fetchJson: relay.fetchJson, now: new Date('2026-11-24T10:30:00Z') })
    expect(relay.calls.length).toBe(count)

    // Plus tard : ne redemande que depuis le dernier cours connu.
    await refreshQuotes(db, [{ key: ISIN, firstDate: '2026-10-16' }], { fetchJson: relay.fetchJson, now: new Date('2026-11-25T10:00:00Z') })
    expect(relay.calls.at(-1)).toBe('/api/quotes/chart?symbol=WPEA.PA&range=5d')

    // Achat plus ancien importé après coup : l'historique repart du premier achat.
    await refreshQuotes(db, [{ key: ISIN, firstDate: '2026-03-02' }], { fetchJson: relay.fetchJson, now: new Date('2026-11-26T10:00:00Z') })
    expect(relay.calls.at(-1)).toBe('/api/quotes/chart?symbol=WPEA.PA&range=1y')
  })

  it('signale un titre sans cotation en EUR, sans bloquer les autres', async () => {
    const fetchJson: FetchJson = async url => (url.startsWith('/api/quotes/search') ? { listings: [] } : {})
    const result = await refreshQuotes(db, [{ key: 'XS0000000001', firstDate: '2026-10-16' }], { fetchJson })
    expect(result).toEqual({ updated: [], failed: ['XS0000000001'] })
    expect((await getSetting<Record<string, { symbol: null }>>(db, SettingKey.QuoteSources))?.XS0000000001?.symbol).toBeNull()
  })

  it('préfère le cours saisi à la main s\'il est plus récent', async () => {
    const quotes = [{ key: 'WPEA.PA|2026-11-20', symbol: 'WPEA.PA', date: '2026-11-20', close: 690 }, { key: 'WPEA.PA|2026-11-23', symbol: 'WPEA.PA', date: '2026-11-23', close: 694.9 }]
    const sources = { [ISIN]: { symbol: 'WPEA.PA', checkedAt: '' } }
    expect(latestPrices(quotes, sources).get(ISIN)).toEqual({ price: 694.9, date: '2026-11-23', source: 'market' })
    expect(latestPrices(quotes, sources, { [ISIN]: { price: 700, date: '2026-11-24' } }).get(ISIN)).toMatchObject({ price: 700, source: 'manual' })
    expect(latestPrices(quotes, sources, { [ISIN]: { price: 700, date: '2026-11-01' } }).get(ISIN)).toMatchObject({ source: 'market' })
    expect(priceAt(quotes, '2026-11-21')).toBe(690)
    expect(priceAt(quotes, '2026-11-01')).toBeUndefined()

    await setManualPrice(db, ISIN, { price: 700, date: '2026-11-24' })
    expect(await getSetting(db, SettingKey.ManualPrices)).toEqual({ [ISIN]: { price: 700, date: '2026-11-24' } })
    await setManualPrice(db, ISIN, undefined)
    expect(await getSetting(db, SettingKey.ManualPrices)).toEqual({})
  })
})
