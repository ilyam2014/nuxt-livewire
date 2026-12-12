import type { StreamChunk } from '../action-stream.js'
import type { ValidationErrors } from '../action-state.js'
import type { ActionEffects } from './effects.js'
import type { ComponentEvent } from './lifecycle.js'
import type { Inspection } from './inspection.js'

export interface Snapshot {
  revision?: number
  sessionId?: string
  lockedKeys?: string[]
  parallel?: string[]
  values: string
  actions: string[]
  islands?: string[]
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

export interface RefCall {
  ref: string
  action: string
  args: unknown[]
}

export interface ActionRender {
  send: (chunk: StreamChunk) => void
  conflict?: boolean
  acquire?: () => Promise<Snapshot | undefined>
  inspect?: (snapshot: Inspection) => void
  id: string
  action: string | null
  island?: string
  background: boolean
  route: string
  previous: Snapshot
  changes: Record<string, unknown>
  args: unknown[]
  files?: Map<string, File[]>
  next?: {
    sessionChanges?: Record<string, string>
    effects: ActionEffects
    skipRender: boolean
    refCalls: RefCall[]
    snapshot: Snapshot
    clientState: string
    draftChanges: DraftChange[]
    clientCalls: ClientCall[]
    events: ComponentEvent[]
    validationFailed: boolean
  }
}

export const actionRenderKey = 'nuxtLivewireActionRender'
