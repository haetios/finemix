import { describe, expect, it } from 'vitest'
import type { Account, Category, Connection } from '~/types/finance'
import type { LimitUsage } from '~/utils/limits'
import { buildNotifications, type NotificationInput } from '~/utils/notifications'

const NOW = new Date('2026-11-24T10:00:00Z')
const base: NotificationInput = { today: '2026-11-24', now: NOW, limits: [], connections: [], syncMode: 'sync', hasData: true, accounts: [] }
const category = { id: 'c1', name: 'Alimentation' } as Category
const connection = (validUntil: string, extra: Partial<Connection> = {}) =>
  ({ id: 'k1', aspspName: 'LCL', validUntil, status: 'active', ...extra }) as Connection
const livret = { id: 'l', name: 'LCL — Livret A', includeInBudget: false, balanceMode: 'transfers' } as Account

describe('notifications', () => {
  it('aucune alerte quand tout va bien', () => {
    expect(buildNotifications(base)).toEqual([])
  })

  it('plafonds : à 80 % puis dépassé, clé propre au mois et au niveau, sans montant', () => {
    const usage = (level: LimitUsage['level'], ratio: number) => ({ category, limit: 30000, spent: 30000 * ratio, ratio, level }) as LimitUsage
    const [warning] = buildNotifications({ ...base, limits: [usage('warning', 0.85)] })
    expect(warning).toMatchObject({ key: 'limit:c1:2026-11:warning', level: 'warning', description: '85 % du plafond mensuel utilisé.' })
    const [over] = buildNotifications({ ...base, limits: [usage('over', 1.2)] })
    expect(over!.key).toBe('limit:c1:2026-11:over')
    expect(over!.title).toBe('Plafond dépassé : Alimentation')
    expect(buildNotifications({ ...base, limits: [usage('over', 1)] })[0]!.title).toBe('Plafond atteint : Alimentation')
    expect(buildNotifications({ ...base, limits: [usage('ok', 0.5)] })).toEqual([])
    expect(warning!.description).not.toMatch(/€/)
  })

  it('consentements : bientôt expiré (≤ 7 j) puis expiré', () => {
    expect(buildNotifications({ ...base, connections: [connection('2026-12-31T00:00:00Z')] })).toEqual([])
    expect(buildNotifications({ ...base, connections: [connection('2026-11-28T12:00:00Z')] })[0]).toMatchObject({ level: 'warning', description: 'Expire dans 4 jours.' })
    expect(buildNotifications({ ...base, connections: [connection('2026-11-20T00:00:00Z')] })[0]).toMatchObject({ level: 'error', title: 'Consentement expiré : LCL' })
    expect(buildNotifications({ ...base, connections: [connection('2026-11-24T20:00:00Z')] })[0]).toMatchObject({ level: 'warning', description: 'Expire aujourd\'hui.' })
  })

  it('erreurs de synchronisation (banque, appareils) en tête de liste', () => {
    const list = buildNotifications({
      ...base,
      connections: [connection('2026-11-28T12:00:00Z', { status: 'error', lastError: 'Accès refusé', lastErrorAt: '2026-11-24T09:00:00Z' })],
      cloudError: 'Réseau indisponible'
    })
    expect(list.map(n => n.level)).toEqual(['error', 'error', 'warning'])
    // Même message, nouvelle occurrence : nouvelle clé (une alerte masquée revient).
    const key = (at: string) => buildNotifications({ ...base, cloudError: 'Réseau indisponible', cloudErrorAt: at })[0]!.key
    expect(key('2026-11-24T09:00:00Z')).not.toBe(key('2026-11-24T10:00:00Z'))
  })

  it('sauvegarde : seulement en mode local, absente ou de plus de 30 jours', () => {
    expect(buildNotifications({ ...base, syncMode: 'local' })[0]!.title).toBe('Aucune sauvegarde')
    // Mot de passe provisoire (mode Synchronisé seulement).
    expect(buildNotifications({ ...base, passwordToChoose: true }).map(n => n.key)).toEqual(['password:2026-11'])
    expect(buildNotifications({ ...base, syncMode: 'local', hasData: false, passwordToChoose: true })).toEqual([])
    expect(buildNotifications({ ...base, syncMode: 'local', lastBackupAt: '2026-10-01T00:00:00Z' })[0]!.key).toBe('backup:2026-11')
    expect(buildNotifications({ ...base, syncMode: 'local', lastBackupAt: '2026-11-10T00:00:00Z' })).toEqual([])
    // Frontière : 30 jours pile, pas encore de rappel ; 31 jours, rappel.
    expect(buildNotifications({ ...base, syncMode: 'local', lastBackupAt: '2026-10-25T10:00:00Z' })).toEqual([])
    expect(buildNotifications({ ...base, syncMode: 'local', lastBackupAt: '2026-10-24T09:00:00Z' })).toHaveLength(1)
    expect(buildNotifications({ ...base, syncMode: 'local', hasData: false })).toEqual([])
  })

  it('rappel des intérêts des livrets en janvier seulement', () => {
    expect(buildNotifications({ ...base, accounts: [livret] })).toEqual([])
    const [reminder] = buildNotifications({ ...base, today: '2027-01-05', now: new Date('2027-01-05T10:00:00Z'), accounts: [livret] })
    expect(reminder).toMatchObject({ key: 'interest-reminder:2027', level: 'info' })
    expect(reminder!.description).toContain('LCL — Livret A')
  })
})
