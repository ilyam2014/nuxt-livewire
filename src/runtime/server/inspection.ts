// Only an in-process Nitro request can provide this callback. It is never part of the wire format.
export const inspectKey = Symbol.for('nuxt-livewire.inspect')

export interface Inspection {
  name: string
  id: string
  state: Record<string, unknown>
  clientKeys: string[]
  parallel: string[]
}

export function getInspector(context: object): ((snapshot: Inspection) => void) | undefined {
  const inspect = Reflect.get(context, inspectKey)
  if (typeof inspect === 'function') return inspect
}
