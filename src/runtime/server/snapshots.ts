import type { ValidationErrors } from '../action-state.js'

export interface Snapshot {
  values: string
  actions: string[]
  clientKeys: string[]
  liveKeys: string[]
  uploadKeys?: string[]
  errors?: ValidationErrors
}

export interface DraftChange {
  key: string
  before?: string
  after?: string
}

export interface ClientCall {
  index: number
  args: unknown[]
}

export interface ActionRender {
  id: string
  action: string | null
  route: string
  previous: Snapshot
  changes: Record<string, unknown>
  args: unknown[]
  files?: Map<string, File[]>
  next?: { snapshot: Snapshot, clientState: string, draftChanges: DraftChange[], clientCalls: ClientCall[], validationFailed: boolean }
}

interface Instance {
  route: string
  snapshot: Snapshot
  updatedAt: number
  pending: boolean
}

export const actionRenderKey = 'nuxtLivewireActionRender'
const instanceKey = Symbol.for('nuxt-livewire.server-action-instances')
const server = globalThis as typeof globalThis & { [instanceKey]?: Map<string, Instance> }
export const instances = server[instanceKey] ??= new Map()
const instanceLifetime = 30 * 60 * 1000

export function storeInstance(id: string, instance: Instance) {
  instances.delete(id)
  instances.set(id, instance)

  for (const [key, value] of instances) {
    if (instances.size <= 1024 && !isExpired(value)) break
    if (!value.pending) instances.delete(key)
  }
}

export function isExpired(instance: Instance) {
  return Date.now() - instance.updatedAt > instanceLifetime
}
