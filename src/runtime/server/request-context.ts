import type { SessionValues, SnapshotStorage } from './snapshot-storage.js'

// Vue SSR and Nitro share the request context. Keep all runtime imports from
// nuxt/server and nitro/* on the middleware side of this boundary.
export const requestContextKey = Symbol.for('nuxt-livewire.request-context')

export interface LivewireContext {
  resolveSession(): Promise<{ id: string, values: SessionValues }>
  persistSession(id: string, changes: SessionValues): Promise<void>
  createSnapshot: SnapshotStorage['create']
}

export function getLivewireContext(context: object): LivewireContext {
  const livewire = Reflect.get(context, requestContextKey)
  if (!livewire) throw new Error('Missing nuxt-livewire middleware')
  return livewire
}
