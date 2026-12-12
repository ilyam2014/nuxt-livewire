import { ref } from 'vue'
import { currentStateScope } from '../state-scope.js'

export function state<T>(initialValue: T) {
  const scope = currentStateScope()
  const restored = scope?.initial[scope.readers.length] as T | undefined
  const value = ref(restored === undefined ? initialValue : restored)

  scope?.writers.push(next => { value.value = next as T })
  scope?.readers.push(() => value.value)
  return value
}
