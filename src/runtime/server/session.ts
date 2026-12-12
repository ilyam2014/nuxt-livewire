import { createError, getCookie, getRequestProtocol, setCookie, type RequestEvent } from 'nuxt/server'
import { useSessionStorage } from './storage.js'
import type { SessionValues } from './snapshot-storage.js'

const cookieName = 'nuxt-livewire-session'

interface Session {
  id: string
  values: SessionValues
}

export async function openSession(event: RequestEvent): Promise<Session> {
  const store = useSessionStorage()
  event.res.headers.set('cache-control', 'private, no-store')
  const existing = getCookie(event, cookieName)
  if (existing && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(existing)) {
    const values = await store.patch(existing)
    if (values === 'busy') throw createError({ status: 409 })
    if (values) return { id: existing, values }
  }
  // An unknown or expired cookie must never choose the key of a new session.
  const id = crypto.randomUUID()
  await store.create(id)
  setCookie(event, cookieName, id, {
    httpOnly: true, sameSite: 'lax', path: '/', secure: getRequestProtocol(event) === 'https',
  })
  return { id, values: {} }
}

export async function persistSession(id: string, changes: SessionValues) {
  if (!Object.keys(changes).length) return
  const result = await useSessionStorage().patch(id, changes)
  if (!result || result === 'busy') throw createError({ status: 409 })
}
