import { getCurrentInstance, type ComponentInternalInstance } from 'vue'

interface StateScope {
  initial: unknown[]
  readers: Array<() => unknown>
  query: URLSearchParams
}

export const stateScopes = new WeakMap<ComponentInternalInstance, StateScope>()

export function currentStateScope() {
  const instance = getCurrentInstance()
  return instance && stateScopes.get(instance)
}
