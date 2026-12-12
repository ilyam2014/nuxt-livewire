type ChangeHook = (key: string, value: unknown, previous: unknown) => unknown
type Listener = (...args: unknown[]) => unknown

export interface ComponentEvent {
  name: string
  args: unknown[]
}

function hooks<Args extends unknown[]>() {
  const callbacks: Array<(...args: Args) => unknown> = []
  return {
    add(callback: (...args: Args) => unknown) {
      callbacks.push(callback)
    },
    async run(...args: Args) {
      for (const callback of callbacks) await callback(...args)
    },
  }
}

export function createLifecycle() {
  const init = hooks<[]>()
  const hydrate = hooks<[]>()
  const updating = hooks<Parameters<ChangeHook>>()
  const updated = hooks<Parameters<ChangeHook>>()
  const rendering = hooks<[]>()
  const listeners = new Map<string, ReturnType<typeof hooks<unknown[]>>>()
  const events: ComponentEvent[] = []

  const api = {
    onInit: init.add,
    onHydrate: hydrate.add,
    onStateUpdating: updating.add,
    onStateUpdated: updated.add,
    onRendering: rendering.add,
    on<Args extends unknown[]>(name: string, callback: (...args: Args) => unknown) {
      if (!name) throw new Error('on() requires an event name')
      const group = listeners.get(name) ?? hooks<unknown[]>()
      group.add(callback as Listener)
      listeners.set(name, group)
    },
    dispatch(name: string, ...args: unknown[]) {
      if (!name) throw new Error('dispatch() requires an event name')
      events.push({ name, args: JSON.parse(JSON.stringify(args)) as unknown[] })
    },
  }

  return { api, init, hydrate, updating, updated, rendering, listeners, events }
}
