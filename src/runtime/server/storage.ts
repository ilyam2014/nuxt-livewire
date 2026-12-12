import { useKV } from 'nitro/kv'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { memorySnapshotStorage, nitroSnapshotStorage, sessionStorage, type SessionStorage, validateSnapshotOptions, type SnapshotOptions, type SnapshotStorage } from './snapshot-storage.js'

// Nuxt bundles the SSR renderer and the Nitro handler separately. They must share
// the same memory store and local in-flight request guard.
const storageKey = Symbol.for('nuxt-livewire.snapshot-storage')
const sessionKey = Symbol.for('nuxt-livewire.session-storage')
const server = globalThis as typeof globalThis & {
  [storageKey]?: WeakMap<SnapshotOptions, SnapshotStorage>
  [sessionKey]?: WeakMap<SnapshotOptions, SessionStorage>
}

export function useSessionStorage() {
  const options = useRuntimeConfig().livewire as SnapshotOptions
  const registry = server[sessionKey] ??= new WeakMap()
  let store = registry.get(options)
  if (!store) {
    validateSnapshotOptions(options)
    store = sessionStorage(options, options.storage === 'nitro' ? useKV() : undefined)
    registry.set(options, store)
  }
  return store
}

export function useSnapshotStorage(): SnapshotStorage {
  const options = useRuntimeConfig().livewire as SnapshotOptions
  const registry = server[storageKey] ??= new WeakMap()
  let store = registry.get(options)
  if (!store) {
    validateSnapshotOptions(options)
    store = options.storage === 'nitro' ? nitroSnapshotStorage(useKV(), options) : memorySnapshotStorage(options)
    registry.set(options, store)
  }
  return store
}
