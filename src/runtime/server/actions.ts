import { createError, useNuxtApp, useRequestEvent } from 'nuxt/app'
import { getCurrentInstance } from 'vue'
import { idleRequest, type ValidationErrors } from '../action-state.js'
import { queryBindings } from '../composables/url-state.js'
import { matchesQueryType, type QueryBinding } from '../query-state.js'
import { stateScopes } from '../state-scope.js'
import { actionRenderKey, storeInstance, type ActionRender, type ClientCall, type DraftChange } from './snapshots.js'
import { FormValidationError, validate } from './validation.js'

type ClientState = Record<string, { value: unknown }>

export function useServerActions() {
  const app = useNuxtApp()
  const event = useRequestEvent(app)
  const instance = getCurrentInstance()
  const island = app.ssrContext?.islandContext
  const draft = Object.create(null) as Record<string, unknown>
  const errors = Object.create(null) as ValidationErrors
  let clientCalls: ClientCall[] | undefined
  function queueClientCall(index: number, ...args: unknown[]) {
    clientCalls?.push({ index, args: JSON.parse(JSON.stringify(args)) as unknown[] })
  }
  if (!event || !instance || !island || !event.url.pathname.startsWith('/__nuxt_island/')) {
    return {
      id: undefined, name: undefined, island: undefined, clientState: undefined, validationErrors: undefined, queryState: undefined,
      draft, errors, request: idleRequest, validate, queueClientCall,
      bind: <T>(_name: string, value: T) => value,
      bindUpload: <T>(_name: string, value: T) => value,
      async finish() {},
    }
  }

  const route = event.url.pathname + event.url.search
  const request = event.context[actionRenderKey] as ActionRender | undefined
  const resume = request?.route === route ? request : undefined
  Object.assign(errors, resume?.previous.errors)
  const id = resume?.id ?? crypto.randomUUID()
  const initial = resume ? JSON.parse(resume.previous.values) as unknown[] : []
  const scope = {
    initial,
    readers: [] as Array<() => unknown>,
    query: new URL(island.url ?? '/', 'http://localhost').searchParams,
  }
  stateScopes.set(instance, scope)
  const applied = new Set<string>()
  const uploadKeys = new Set<string>()
  const query = Object.create(null) as Record<string, QueryBinding>

  const component = {
    id,
    name: island.name,
    island: event.url.pathname,
    draft,
    errors,
    request: idleRequest,
    validate,
    get validationErrors() {
      if (Object.keys(errors).length) return JSON.stringify(errors)
    },
    get queryState() {
      if (Object.keys(query).length) return JSON.stringify(query)
    },
    queueClientCall,
    clientState: undefined as string | undefined,
    bind<T extends { value: unknown }>(name: string, value: T): T {
      const binding = queryBindings.get(value)
      if (binding) query[name] = binding
      if (resume && Object.hasOwn(resume.changes, name)) {
        const change = resume.changes[name]
        if (binding && !matchesQueryType(binding.initial, change)) throw createError({ status: 400 })
        value.value = change
        applied.add(name)
      }
      return value
    },
    bindUpload<T extends { value: File[] }>(name: string, value: T): T {
      uploadKeys.add(name)
      value.value = resume?.files?.get(name) ?? []
      return value
    },
    async finish(handlers: Record<string, (...args: unknown[]) => unknown>, clientState: ClientState, liveKeys: string[] = []) {
      const clientKeys = Object.keys(clientState)
      const readClientState = () => JSON.stringify(Object.fromEntries(Object.entries(clientState).map(([key, field]) => [key, field.value])))
      let draftChanges: DraftChange[] = []
      const calls: ClientCall[] = []
      let validationFailed = false
      if (resume) {
        const action = resume.action
        const handler = action !== null && Object.hasOwn(handlers, action) ? handlers[action] : undefined
        if (action !== null && !handler) throw createError({ status: 404 })
        for (const [key, value] of Object.entries(resume.changes)) {
          const field = Object.hasOwn(clientState, key) ? clientState[key] : undefined
          if (!field || (action === null && !liveKeys.includes(key))) throw createError({ status: 400 })
          if (!applied.has(key)) field.value = value
        }
        if (handler) {
          for (const key of Object.keys(errors)) delete errors[key]
          Object.assign(draft, JSON.parse(readClientState()))
          const before = new Map(clientKeys.map(key => [key, JSON.stringify(draft[key])]))
          clientCalls = calls
          try {
            await app.runWithContext(() => handler(...resume.args))
          } catch (error) {
            if (!(error instanceof FormValidationError)) throw error

            validationFailed = true
            Object.assign(errors, error.errors)
            calls.length = 0
          } finally {
            clientCalls = undefined
          }
          draftChanges = clientKeys.map(key => ({ key, before: before.get(key), after: JSON.stringify(draft[key]) }))
            .filter(change => change.before !== change.after)
        }
      }

      const renderedClientState = readClientState()
      for (const key of Object.keys(draft)) delete draft[key]
      Object.assign(draft, JSON.parse(renderedClientState))
      component.clientState = renderedClientState
      const snapshot = {
        values: JSON.stringify(scope.readers.map(read => read())),
        actions: Object.keys(handlers),
        clientKeys,
        liveKeys,
        uploadKeys: [...uploadKeys],
        errors,
      }

      event.res.headers.set('cache-control', 'no-store')
      if (resume) {
        resume.next = { snapshot, clientState: renderedClientState, draftChanges, clientCalls: calls, validationFailed }
      } else if (snapshot.actions.length || snapshot.liveKeys.length) {
        storeInstance(id, { route, snapshot, updatedAt: Date.now(), pending: false })
      }
    },
  }
  return component
}
