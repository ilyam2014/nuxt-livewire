import { createError, getCookie, getRequestProtocol, setCookie, type RequestEvent } from 'nuxt/server'
import { useSessionStorage } from './storage.js'
import type { SessionValues } from './snapshot-storage.js'

export const sessionResolver = Symbol.for('nuxt-livewire.resolve-session')
export const cookieName = 'nuxt-livewire-session'

interface Session {
  id: string
  values: SessionValues
}

// Nuxt copies request context into internal SSR island fetches. Keep the cookie
// on the outer response and share one session across all islands in that render.
export function provideSession(event: RequestEvent) {
  if (Reflect.has(event.context, sessionResolver)) return
  let pending: Promise<Session> | undefined
  Reflect.set(event.context, sessionResolver, () => pending ??= openSession(event))
}

async function openSession(event: RequestEvent): Promise<Session> {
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

export function resolveSession(context: object): Promise<Session> {
  const resolve = Reflect.get(context, sessionResolver)
  if (typeof resolve !== 'function') throw new Error('Missing nuxt-livewire session middleware')
  return resolve()
}

export async function persistSession(id: string, changes: SessionValues) {
  if (!Object.keys(changes).length) return
  const result = await useSessionStorage().patch(id, changes)
  if (!result || result === 'busy') throw createError({ status: 409 })
}
