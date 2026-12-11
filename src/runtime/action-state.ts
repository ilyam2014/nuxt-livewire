export interface RequestState {
  pending: boolean
  action: string | null
  dirty: boolean
  error: string | null
}

export type ValidationErrors = Record<string, string[] | undefined>

export const idleRequest: Readonly<RequestState> = Object.freeze({
  pending: false,
  action: null,
  dirty: false,
  error: null,
})
