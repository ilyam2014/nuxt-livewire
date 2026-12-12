import type { ValidationErrors } from '../action-state.js'
import type { ComponentEvent } from './lifecycle.js'
import type { Inspection } from './inspection.js'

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
  inspect?: (snapshot: Inspection) => void
  id: string
  action: string | null
  background: boolean
  route: string
  previous: Snapshot
  changes: Record<string, unknown>
  args: unknown[]
  files?: Map<string, File[]>
  next?: { snapshot: Snapshot, clientState: string, draftChanges: DraftChange[], clientCalls: ClientCall[], events: ComponentEvent[], validationFailed: boolean }
}

export const actionRenderKey = 'nuxtLivewireActionRender'
