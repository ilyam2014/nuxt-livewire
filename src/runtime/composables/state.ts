import { ref } from 'vue'
import { currentStateScope } from '../state-scope.js'

export interface StateOptions {
  locked?: boolean
}

export const lockedFields = new WeakSet<object>()

export function state<T>(initialValue: T, options: StateOptions = {}) {
  const scope = currentStateScope()
  const restored = scope?.initial[scope.readers.length] as T | undefined
  const value = ref(restored === undefined ? initialValue : restored)

  if (options.locked) lockedFields.add(value)
  scope?.writers.push(next => { value.value = next as T })
  scope?.readers.push(() => value.value)
  return value
}

export function lockedState<T>(initialValue: T) {
  return state(initialValue, { locked: true })
}

export function sessionState<T>(key: string, initialValue: T, options: StateOptions = {}) {
  const scope = currentStateScope()
  const session = scope?.session
  if (!session) throw new Error('Declare sessionState() at the top level of a server component')
  if (typeof key !== 'string' || !key.trim() || key.length > 256) throw new Error('Invalid sessionState key')
  if (session.fields.has(key)) throw new Error(`Duplicate sessionState key "${key}"`)

  const index = scope.readers.length
  const stored = Object.hasOwn(session.values, key) ? session.values[key] : undefined
  const value = state<T>(stored === undefined ? initialValue : JSON.parse(stored), options)
  const before = JSON.stringify(value.value)
  if (before === undefined) throw new Error('sessionState requires a JSON value')
  session.fields.set(key, { index, before })
  return value
}
