import { isModelPath, type ModelPath } from './live-model.client.js'

export function trackServerWrites(state: Record<string, unknown>, onWrite: (path: ModelPath) => void) {
  const proxies = new WeakMap<object, Map<string, object>>()

  function wrap(value: unknown, path: string[]): unknown {
    if (value === null || typeof value !== 'object') return value
    const prototype = Object.getPrototypeOf(value)
    if (!Array.isArray(value) && prototype !== null && prototype !== Object.prototype) return value

    let byPath = proxies.get(value)
    if (!byPath) {
      byPath = new Map()
      proxies.set(value, byPath)
    }
    const cacheKey = JSON.stringify(path)
    const existing = byPath.get(cacheKey)
    if (existing) return existing

    function notify(key: PropertyKey) {
      if (typeof key !== 'string' || key.startsWith('__v_')) return
      const changed = Array.isArray(value) ? path : [...path, key]
      if (isModelPath(changed)) onWrite(changed)
    }

    const proxy = new Proxy(value, {
      get(target, key) {
        const field: unknown = Reflect.get(target, key, target)
        return typeof key === 'string' && !key.startsWith('__v_') ? wrap(field, [...path, key]) : field
      },
      set(target, key, next: unknown) {
        const before: unknown = Reflect.get(target, key, target)
        const written = Reflect.set(target, key, next, target)
        if (written && !Object.is(before, next)) notify(key)
        return written
      },
      deleteProperty(target, key) {
        const present = Object.hasOwn(target, key)
        const removed = Reflect.deleteProperty(target, key)
        if (removed && present) notify(key)
        return removed
      },
    })
    byPath.set(cacheKey, proxy)
    return proxy
  }

  return wrap(state, []) as Record<string, unknown>
}
