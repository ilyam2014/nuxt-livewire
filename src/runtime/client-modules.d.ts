declare module '#server-action-clients' {
  import type { VNode } from 'vue'

  type State = Record<string, unknown>
  type Dispatch = (action: string, args: unknown[]) => Promise<void>
  type EventRender = (context: State, cache: unknown[]) => VNode
  const clientModules: Record<string, (state: State, dispatch: Dispatch, serverState: State) => { bindings: State, renders: EventRender[], lists: EventRender[] }>
  export default clientModules
}
