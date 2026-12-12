import { getCurrentInstance, type ComponentInternalInstance } from 'vue'

export interface StateScope {
  initial: unknown[]
  session?: {
    id: string
    values: Record<string, string>
    fields: Map<string, { index: number, before: string }>
  }
  writers: Array<(value: unknown) => void>
  readers: Array<() => unknown>
  query: URLSearchParams
}

export const stateScopes = new WeakMap<ComponentInternalInstance, StateScope>()

export function currentStateScope() {
  const instance = getCurrentInstance()
  return instance && stateScopes.get(instance)
}
