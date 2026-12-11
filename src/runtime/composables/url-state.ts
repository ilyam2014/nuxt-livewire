import { currentStateScope } from '../state-scope.js'
import { readQueryValue, type QueryBinding, type QueryValue } from '../query-state.js'
import { state } from './state.js'

export const queryBindings = new WeakMap<object, QueryBinding>()

export function urlState<T extends QueryValue>(
  key: string,
  initial: T,
): ReturnType<typeof state<T extends string ? string : T extends number ? number : boolean>>
export function urlState(key: string, initial: QueryValue) {
  const scope = currentStateScope()
  const value = state(readQueryValue(scope?.query.get(key) ?? null, initial))
  queryBindings.set(value, { key, initial })
  return value
}
