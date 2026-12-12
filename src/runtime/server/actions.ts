import { createError, useNuxtApp, useRequestEvent } from 'nuxt/app'
import { getCurrentInstance } from 'vue'
import { stableIslandProps } from '../model-props.js'
import { idleRequest, type ValidationErrors } from '../action-state.js'
import { lockedFields } from '../composables/state.js'
import { queryBindings } from '../composables/url-state.js'
import { matchesQueryType, type QueryBinding } from '../query-state.js'
import { stateScopes, type StateScope } from '../state-scope.js'
import { componentRefs } from '../component-refs.js'
import { rebaseState } from './parallel.js'
import { createActionEffects } from './effects.js'
import { createLifecycle } from './lifecycle.js'
import { getInspector } from './inspection.js'
import { actionRenderKey, type ActionRender, type ClientCall, type DraftChange, type RefCall } from './snapshots.js'
import { resolveSession, persistSession } from './session.js'
import { useSnapshotStorage } from './storage.js'
import { FormValidationError, validate } from './validation.js'

type ClientState = Record<string, { value: unknown }>

export function useServerActions(deferChanges = false, models: Record<string, string> = {}) {
  const lifecycle = createLifecycle()
  const app = useNuxtApp()
  const event = useRequestEvent(app)
  const instance = getCurrentInstance()
  const island = app.ssrContext?.islandContext
  const route = event ? event.url.pathname + event.url.search : ''
  const request = event?.context[actionRenderKey] as ActionRender | undefined
  const resume = request?.route === route ? request : undefined
  const draft = Object.create(null) as Record<string, unknown>
  const errors = Object.create(null) as ValidationErrors
  const refCalls: RefCall[] = []
  const refs = componentRefs((ref, action, args) => {
    if (clientCalls) refCalls.push({ ref, action, args: JSON.parse(JSON.stringify(args)) })
  })
  let clientCalls: ClientCall[] | undefined
  const { effects, api: effectApi } = createActionEffects(chunk => {
    if (!clientCalls || !resume) throw new Error('Call stream() from a server action')
    resume.send(chunk)
  })
  const api = { ...lifecycle.api, ...effectApi }
  function queueClientCall(index: number, ...args: unknown[]) {
    clientCalls?.push({ index, args: JSON.parse(JSON.stringify(args)) as unknown[] })
  }
  if (!event || !instance || !island || !event.url.pathname.startsWith('/__nuxt_island/')) {
    return {
      fragment: undefined, modelNames: undefined, bindModel() {},
      lockedNames: undefined, hasSession: undefined, writableKeys: [], async restoreSession() {},
      refs, skipRender: false, parallelNames: undefined,
      id: undefined, name: undefined, island: undefined, clientState: undefined, validationErrors: undefined, queryState: undefined,
      draft, errors, request: idleRequest, validate, queueClientCall, api, listenerNames: undefined, inspect: undefined,
      bind: <T>(_name: string, value: T) => value,
      bindUpload: <T>(_name: string, value: T) => value,
      async finish() {
        await lifecycle.init.run()
        await lifecycle.rendering.run()
      },
    }
  }

  Object.assign(errors, resume?.previous.errors)
  const id = resume?.id ?? crypto.randomUUID()
  const initial = resume ? JSON.parse(resume.previous.values) as unknown[] : []
  const scope: StateScope = {
    initial,
    writers: [] as Array<(value: unknown) => void>,
    readers: [] as Array<() => unknown>,
    query: new URL(island.url ?? '/', 'http://localhost').searchParams,
  }
  stateScopes.set(instance, scope)
  const locked = new Set<string>()
  const applied = new Set<string>()
  const uploadKeys = new Set<string>()
  const query = Object.create(null) as Record<string, QueryBinding>

  const component = {
    fragment: resume?.island,
    writableKeys: [] as string[],
    modelNames: Object.keys(models).length ? JSON.stringify(models) : undefined,
    bindModel(name: string, value: { value: unknown }) {
      const index = scope.readers.length
      if (index < initial.length) value.value = initial[index]
      scope.readers.push(() => value.value)
      scope.writers.push(next => { value.value = next })
      component.bind(name, value)
    },
    get lockedNames() { return locked.size ? JSON.stringify([...locked]) : undefined },
    get hasSession() { return scope.session ? 'true' : undefined },
    async restoreSession() {
      const session = await resolveSession(event.context)
      if (resume && session.id !== resume.previous.sessionId) throw createError({ status: 403 })
      scope.session = { ...session, fields: new Map() }
    },
    id, refs, skipRender: false, parallelNames: undefined as string | undefined,
    inspect: resume?.inspect ?? getInspector(event.context),
    api,
    get listenerNames() {
      if (lifecycle.listeners.size) return JSON.stringify([...lifecycle.listeners.keys()])
    },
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
      if (lockedFields.has(value)) {
        locked.add(name)
        if (resume && Object.hasOwn(resume.changes, name)) throw createError({ status: 403 })
        return value
      }
      const binding = queryBindings.get(value)
      if (binding) query[name] = binding
      if (resume && Object.hasOwn(resume.changes, name)) {
        const change = resume.changes[name]
        if (binding && !matchesQueryType(binding.initial, change)) throw createError({ status: 400 })
        if (!deferChanges) {
          value.value = change
          applied.add(name)
        }
      }
      return value
    },
    bindUpload<T extends { value: File[] }>(name: string, value: T): T {
      uploadKeys.add(name)
      value.value = resume?.files?.get(name) ?? []
      return value
    },
    async finish(handlers: Record<string, (...args: unknown[]) => unknown>, clientState: ClientState, liveKeys: string[] = [],
      modes: { parallel: string[], renderless: string[] } = { parallel: [], renderless: [] }, islands: string[] = []) {
      if (resume?.island && !islands.includes(resume.island)) throw createError({ status: 400 })
      // A model change updates the existing child, while a different non-model
      // prop still identifies a new island. Keep the actual fetch route private.
      if (component.modelNames && island.props?.['data-livewire-models']) {
        const input = stableIslandProps(island.props, models)
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
        component.island = island.name + ':' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      }
      if (modes.parallel.length) component.parallelNames = JSON.stringify(modes.parallel)
      let revision = resume?.previous.revision ?? 0
      const clientKeys = Object.keys(clientState).filter(key => !locked.has(key))
      component.writableKeys = clientKeys
      liveKeys = liveKeys.filter(key => !locked.has(key))
      const readClientState = () => JSON.stringify(Object.fromEntries(Object.entries(clientState).map(([key, field]) => [key, field.value])))
      let draftChanges: DraftChange[] = []
      const calls: ClientCall[] = []
      let validation: ValidationErrors | undefined
      for (const [name, group] of lifecycle.listeners) handlers[`@event:${name}`] = group.run
      if (resume) {
        const action = resume.action
        if (resume.acquire && (!action || !modes.parallel.includes(action))) throw createError({ status: 400 })
        const handler = action !== null && Object.hasOwn(handlers, action) ? handlers[action] : undefined
        if (action !== null && !handler) throw createError({ status: 404 })
        if (handler && !resume.background) {
          for (const key of Object.keys(errors)) delete errors[key]
        }
        clientCalls = calls
        try {
          await app.runWithContext(lifecycle.hydrate.run)
          for (const [key, value] of Object.entries(resume.changes)) {
            const field = Object.hasOwn(clientState, key) ? clientState[key] : undefined
            if (locked.has(key)) throw createError({ status: 403 })
            if (!field || (action === null && !liveKeys.includes(key))) throw createError({ status: 400 })
            if (applied.has(key)) continue
            const previous = field.value
            await app.runWithContext(() => lifecycle.updating.run(key, value, previous))
            field.value = value
            await app.runWithContext(() => lifecycle.updated.run(key, value, previous))
          }
          if (handler) {
            Object.assign(draft, JSON.parse(readClientState()))
            const before = new Map(clientKeys.map(key => [key, JSON.stringify(draft[key])]))
            await app.runWithContext(() => handler(...resume.args))
            draftChanges = clientKeys.map(key => ({ key, before: before.get(key), after: JSON.stringify(draft[key]) }))
              .filter(change => change.before !== change.after)
          }
        } catch (error) {
          if (!(error instanceof FormValidationError)) throw error
          validation = error.errors
          // Keep the invalid draft in the browser. A later successful request
          // must not inherit rejected session fields from the instance snapshot.
          if (scope.session) {
            for (const { index, before } of scope.session.fields.values()) {
              scope.writers[index]!(JSON.parse(before))
            }
          }
          Object.assign(errors, error.errors)
          calls.length = 0
          refCalls.length = 0
          lifecycle.events.length = 0
        } finally {
          clientCalls = undefined
        }
        if (resume.acquire) {
          const latest = await resume.acquire()
          if (!latest || !rebaseState(scope, resume.previous, latest)) {
            resume.conflict = true
            component.skipRender = true
            return
          }
          if (scope.session) {
            const committed = JSON.parse(latest.values)
            for (const field of scope.session.fields.values()) field.before = JSON.stringify(committed[field.index])
          }
          revision = latest.revision ?? 0
          for (const key of Object.keys(errors)) delete errors[key]
          Object.assign(errors, latest.errors, validation)
        }
        component.skipRender = !!action && modes.renderless.includes(action) && !validation
      } else {
        await app.runWithContext(lifecycle.init.run)
      }
      if (!component.skipRender) await app.runWithContext(lifecycle.rendering.run)

      const renderedClientState = readClientState()
      for (const key of Object.keys(draft)) delete draft[key]
      Object.assign(draft, JSON.parse(renderedClientState))
      component.clientState = renderedClientState
      const sessionChanges: Record<string, string> = Object.create(null)
      if (scope.session) {
        for (const [key, { index, before }] of scope.session.fields) {
          const value = JSON.stringify(scope.readers[index]!())
          if (value === undefined) throw new Error('sessionState requires a JSON value')
          if (value !== before) sessionChanges[key] = value
        }
      }
      const snapshot = {
        lockedKeys: [...locked],
        sessionId: scope.session?.id,
        revision: resume ? revision + 1 : 0,
        parallel: modes.parallel,
        values: JSON.stringify(scope.readers.map(read => read())),
        actions: Object.keys(handlers),
        islands: islands.length ? islands : undefined,
        clientKeys,
        liveKeys,
        uploadKeys: [...uploadKeys],
        errors,
      }

      event.res.headers.set('cache-control', 'no-store')
      if (resume) {
        resume.next = {
          effects: validation ? {} : effects, sessionChanges, skipRender: component.skipRender, refCalls, snapshot, clientState: renderedClientState, draftChanges,
          clientCalls: calls, events: lifecycle.events, validationFailed: !!validation,
        }
      } else {
        if (scope.session) await persistSession(scope.session.id, sessionChanges)
        if (snapshot.actions.length || snapshot.liveKeys.length) await useSnapshotStorage().create(id, { route, snapshot })
      }
    },
  }
  return component
}
