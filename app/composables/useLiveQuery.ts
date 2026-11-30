import { liveQuery, type Subscription } from 'dexie'
import type { WatchSource } from 'vue'

/**
 * Requête Dexie réactive : le résultat se met à jour automatiquement à chaque
 * modification des tables lues par `querier`.
 *
 * @param querier fonction de lecture (async) sur la base
 * @param deps sources réactives dont dépend la requête (ex. filtres) : la
 *   requête est relancée quand elles changent
 */
export function useLiveQuery<T>(querier: () => T | Promise<T>, deps: WatchSource[] = []) {
  const data = shallowRef<T>()
  const error = shallowRef<unknown>()
  const pending = ref(true)

  let subscription: Subscription | undefined

  function subscribe() {
    subscription?.unsubscribe()
    pending.value = true
    subscription = liveQuery(querier).subscribe({
      next: (value) => {
        data.value = value
        error.value = undefined
        pending.value = false
      },
      error: (err) => {
        error.value = err
        pending.value = false
      }
    })
  }

  watch(deps, subscribe, { immediate: true })

  if (getCurrentScope()) {
    onScopeDispose(() => subscription?.unsubscribe())
  }

  return { data, error, pending }
}
