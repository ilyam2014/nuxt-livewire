declare module '#server-action-clients' {
  import type { VNode } from 'vue'

  type State = Record<string, unknown>
  type Dispatch = (action: string, args: unknown[]) => Promise<void>
  type EventRender = (context: State, cache: unknown[]) => VNode
  type ChildRender = (context: State, cache: unknown[], props: undefined, setup: State) => VNode
  const clientModules: Record<string, (state: State, dispatch: Dispatch, serverState: State, refs: State) => {
    actions: string[]
    bindings: State
    renders: EventRender[]
    lists: EventRender[]
    children: ChildRender[]
    scripts: Array<(...args: unknown[]) => unknown>
  }>
  export default clientModules
}

declare module '#server-session-islands' {
  const names: Set<string>
  export default names
}
