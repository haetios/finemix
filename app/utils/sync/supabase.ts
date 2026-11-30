import type { SupabaseClient } from '@supabase/supabase-js'
import type { IsoDateTime } from '~/types/finance'
import type { VaultHeader } from '../vault'
import { SyncError, type RemoteRecord, type RemoteStore } from './engine'

/**
 * Accès Supabase (cf. supabase/migrations/001_sync.sql). Le client n'est créé
 * qu'en mode « Synchronisé » : en mode local, aucune requête ne part.
 */

let client: SupabaseClient | undefined

export interface SupabaseSettings {
  url: string
  key: string
}

/** Client Supabase (chargé à la demande, session conservée sur l'appareil). */
export async function getSupabase(settings: SupabaseSettings): Promise<SupabaseClient> {
  if (!settings.url || !settings.key) throw new SyncError('Synchronisation non configurée : variables SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY absentes du déploiement.')
  if (!client) {
    const { createClient } = await import('@supabase/supabase-js')
    client = createClient(settings.url, settings.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'finemix-auth' } })
  }
  return client
}

const PAGE = 1000

function fail(message: string, error: { message?: string } | null): never {
  throw new SyncError(`${message}${error?.message ? ` (${error.message})` : ''}`)
}

export function supabaseRemote(supabase: SupabaseClient): RemoteStore {
  return {
    /**
     * Pagination par clé (et non par décalage) : chaque page repart du dernier
     * `synced_at` reçu, les lignes déjà vues étant écartées. Une écriture
     * concurrente ne décale donc rien, et la boucle ne dépend pas du plafond
     * `max_rows` de PostgREST : elle s'arrête quand une page n'apporte rien de neuf.
     */
    async pull(since: IsoDateTime | null) {
      const rows = new Map<string, RemoteRecord>()
      let from = since
      for (;;) {
        let query = supabase.from('records').select('tbl, id, updated_at, deleted, iv, ciphertext, synced_at')
        if (from) query = query.gte('synced_at', from)
        const { data, error } = await query.order('synced_at').order('tbl').order('id').limit(PAGE)
        if (error) fail('Réception impossible', error)
        const page = data as RemoteRecord[]
        let fresh = 0
        for (const row of page) {
          const ref = `${row.tbl}|${row.id}|${row.synced_at}`
          if (rows.has(ref)) continue
          rows.set(ref, row)
          fresh++
        }
        const last = page.at(-1)?.synced_at
        if (fresh === 0 || !last || last === from) return [...rows.values()]
        from = last
      }
    },
    async push(records) {
      if (records.length === 0) return
      const { error } = await supabase.from('records').upsert(records, { onConflict: 'user_id,tbl,id' })
      if (error) fail('Envoi impossible', error)
    },
    async getVault() {
      const { data, error } = await supabase.from('sync_meta').select('vault').maybeSingle()
      if (error) fail('Lecture du compte impossible', error)
      return (data?.vault as VaultHeader | undefined) ?? null
    },
    async setVault(header) {
      const { error } = await supabase.from('sync_meta').upsert({ vault: header, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
      if (error) fail('Écriture du compte impossible', error)
    },
    async clear() {
      const { data: auth } = await supabase.auth.getUser()
      if (!auth.user) throw new SyncError('Session expirée : reconnectez-vous.')
      const records = await supabase.from('records').delete().eq('user_id', auth.user.id)
      if (records.error) fail('Suppression impossible', records.error)
      const meta = await supabase.from('sync_meta').delete().eq('user_id', auth.user.id)
      if (meta.error) fail('Suppression impossible', meta.error)
    }
  }
}
