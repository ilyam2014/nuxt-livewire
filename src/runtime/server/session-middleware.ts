import { defineHandler } from 'nuxt/server'
import { requestContextKey, type LivewireContext } from './request-context.js'
import { openSession, persistSession } from './session.js'
import { useSnapshotStorage } from './storage.js'

export default defineHandler(event => {
  // Internal island renders inherit the outer request's resolver and cookie.
  if (Reflect.has(event.context, requestContextKey)) return
  let pending: ReturnType<typeof openSession> | undefined
  const livewire: LivewireContext = {
    resolveSession: () => pending ??= openSession(event),
    persistSession,
    createSnapshot: (id, instance) => useSnapshotStorage().create(id, instance),
  }
  Reflect.set(event.context, requestContextKey, livewire)
})
