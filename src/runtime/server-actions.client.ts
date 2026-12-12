import { defineNuxtPlugin, useRouter, useRuntimeConfig } from 'nuxt/app'
import { computed, createStaticVNode, defineComponent, h, hydrate, isRef, patchProp, reactive, readonly, render as renderVue, shallowReactive, shallowReadonly, shallowRef, Suspense, toDisplayString, unref, watchEffect } from 'vue'
import clientModules from '#server-action-clients'
import { readActionResponse, type StreamChunk } from './action-stream.js'
import { linkModels, modelSelector } from './component-model.client.js'
import { componentRefs } from './component-refs.js'
import { idleRequest, type ValidationErrors } from './action-state.js'
import { bindAutomaticActions } from './automatic-actions.client.js'
import type { ActionEffects, Download } from './server/effects.js'
import type { ComponentEvent } from './server/lifecycle.js'
import { applyOffline, confirmEvent } from './directives.client.js'
import { snapshotEventArguments } from './event-arguments.client.js'
import { updateFormModel } from './form-model.client.js'
import { collectLiveChanges, preserveLocalEdits, snapshotValue, type ModelPath } from './live-model.client.js'
import { updateQueryParameters, type QueryBinding } from './query-state.js'
import { childSelector, findIsland, findListEnd, islandName, listSelector, manageChild, patchServerDom } from './server-dom.client.js'
import { mountServerList } from './server-list.client.js'
import { trackServerWrites } from './server-state.client.js'
import { bindUpload } from './upload.client.js'
import { encodeAction } from './encode-action.js'
import type { ClientCall, DraftChange, RefCall } from './server/snapshots.js'

const rootSelector = '[data-server-state]'
const eventSelector = '[data-server-events]'
const defaultLiveDelay = 150
type State = Record<string, unknown>
type Client = ReturnType<(typeof clientModules)[string]>
type PendingLiveUpdate = { key: string, path: ModelPath, timer: number }

function renderChunk(root: HTMLElement, { name, content, replace }: StreamChunk) {
  function write(target: HTMLElement) {
    if (target.dataset.livewireStream !== name || target.closest(rootSelector) !== root) return
    if (replace || target.hasAttribute('data-livewire-stream-replace')) target.textContent = content
    else if (target.lastChild instanceof Text) target.lastChild.appendData(content)
    else target.append(content)
  }
  write(root)
  for (const target of root.querySelectorAll<HTMLElement>('[data-livewire-stream]')) write(target)
}

function saveDownload({ name, type, base64 }: Download) {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}

function snapshotState(state: State) {
  return new Map(Object.entries(state).map(([key, value]) => [key, JSON.stringify(value)]))
}

function renderStateText(root: HTMLElement, state: State, region = root) {
  for (const element of region.querySelectorAll<HTMLElement>('[data-client-text]')) {
    if (element.closest(rootSelector) !== root) continue

    let value: unknown = state
    for (const key of element.dataset.clientText!.split('.')) {
      value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as State)[key] : undefined
    }
    const text = toDisplayString(value)
    if (element.textContent !== text) element.textContent = text
  }
}

function createInstance(root: HTMLElement, id: string, onWrite: (path: ModelPath) => void) {
  const initialState = JSON.parse(root.dataset.clientState ?? '{}') as State
  const baseline = shallowRef(snapshotState(initialState))
  const state = reactive(Object.assign(Object.create(null) as State, initialState))
  const locked = new Set<string>(JSON.parse(root.dataset.serverLocked ?? '[]'))
  // Only the response reconciler writes locked values. Protect nested objects too.
  const isLocked = (key: PropertyKey) => typeof key === 'string' && locked.has(key)
  const draft = locked.size ? new Proxy(state, {
    get(target, key) {
      const value = Reflect.get(target, key)
      return isLocked(key) && value && typeof value === 'object' ? readonly(value) : value
    },
    set: (target, key, value) => isLocked(key) || Reflect.set(target, key, value),
    deleteProperty: (target, key) => isLocked(key) || Reflect.deleteProperty(target, key),
  }) : state
  const serverState = trackServerWrites(draft, path => {
    if (!locked.has(path[0])) onWrite(path)
  })
  const element = shallowRef(new WeakRef(root))
  const errors = shallowRef(JSON.parse(root.dataset.serverErrors ?? '{}') as ValidationErrors)
  const files = shallowReactive(new Map<string, File[]>())
  const request = reactive({
    pending: idleRequest.pending,
    action: idleRequest.action,
    error: idleRequest.error,
    dirty: computed(() => files.size > 0 || [...baseline.value].some(([key, value]) => JSON.stringify(state[key]) !== value)),
  })

  watchEffect(() => {
    const target = element.value.deref()
    if (target?.isConnected) renderStateText(target, state)
  })

  return {
    refs: undefined as ReturnType<typeof componentRefs>,
    parallel: new Set<string>(JSON.parse(root.dataset.serverParallel ?? '[]')),
    active: new Map<symbol, string | null>(),
    revision: 0, htmlRevision: 0,
    islandBindings: new Map<string, { actions: State, serverState: State }>(),
    id, state, draft, locked, serverState, baseline, element, client: undefined as Client | undefined, pending: Promise.resolve(),
    request, requestView: shallowReadonly(request), errors, files,
    query: JSON.parse(root.dataset.serverQuery ?? '{}') as Record<string, QueryBinding>,
    liveUpdates: new Map<string, PendingLiveUpdate>(),
  }
}

type Instance = ReturnType<typeof createInstance>

function clearLiveUpdates(instance: Instance) {
  for (const update of instance.liveUpdates.values()) window.clearTimeout(update.timer)
  instance.liveUpdates.clear()
}

function eventContext(scope: State, instance: Instance, bindings: State, island?: { actions: State, serverState: State }) {
  const { state, requestView, errors } = instance
  const serverState = island?.serverState ?? instance.serverState
  return new Proxy<State>(Object.create(null), {
    get(_target, key) {
      if (typeof key !== 'string') return
      if (key === '$refs') return instance.refs
      if (key === '$state') return instance.draft
      if (key === '$request') return requestView
      if (key === '$errors') return errors.value
      if (Object.hasOwn(scope, key)) return scope[key]
      if (Object.hasOwn(state, key)) return serverState[key]
      if (island && Object.hasOwn(island.actions, key)) return island.actions[key]
      if (Object.hasOwn(bindings, key)) return unref(bindings[key])
    },
    set(_target, key, value: unknown) {
      if (typeof key !== 'string') return false
      if (Object.hasOwn(scope, key)) return Reflect.set(scope, key, value)
      if (Object.hasOwn(state, key)) return Reflect.set(serverState, key, value)
      if (!Object.hasOwn(bindings, key)) return false

      const binding = bindings[key]
      if (isRef(binding)) {
        binding.value = value
        return true
      }
      return Reflect.set(bindings, key, value)
    },
  })
}

export default defineNuxtPlugin((app) => {
  // Nuxt can reuse prefetched island HTML on navigation, including a previous
  // session value. Reload only the islands that depend on the session.
  function invalidateSessionIslands() {
    for (const [key, data] of Object.entries(app.payload.data)) {
      if (typeof data?.html === 'string' && data.html.includes('data-server-session="true"')) delete app.payload.data[key]
    }
  }
  const router = useRouter()
  router.beforeEach(invalidateSessionIslands)
  const endpoint = `${useRuntimeConfig().app.baseURL.replace(/\/$/, '')}/api/_server-action`
  const offline = shallowRef(!navigator.onLine)
  window.addEventListener('offline', () => { offline.value = true })
  window.addEventListener('online', () => { offline.value = false })
  const instances = new WeakMap<HTMLElement, Instance>()
  const instancesById = new Map<string, Instance>()
  type BindingData = { index: string, scope: string }
  const listeners = new WeakMap<Element, { instance: Instance, upload: string | null, update(data: BindingData, refresh: boolean): void, stop(): void }>()
  const lists = new WeakMap<HTMLElement, { instance: Instance, data: BindingData, view: ReturnType<typeof mountServerList> }>()
  const children = new WeakMap<HTMLElement, { instance: Instance, index: string, scope: string, update(scope: string): void, stop(): void }>()

  function getInstance(root: HTMLElement, id: string) {
    const mounted = instances.get(root)
    if (mounted?.id === id) return mounted

    for (const [otherId, instance] of instancesById) {
      if (otherId !== id && !instance.element.value.deref()?.isConnected) {
        clearLiveUpdates(instance)
        instance.files.clear()
        instancesById.delete(otherId)
      }
    }

    const previous = instancesById.get(id)
    const instance: Instance = previous && !previous.element.value.deref()?.isConnected
      ? previous
      : createInstance(root, id, path => scheduleLive(instance, path, 0))
    instance.element.value = new WeakRef(root)
    instances.set(root, instance)
    instancesById.set(id, instance)

    instance.refs ??= componentRefs((ref, action, args) => callChild(instance, { ref, action, args }))
    const name = root.dataset.serverComponent
    const createClient = name && Object.hasOwn(clientModules, name) ? clientModules[name] : undefined
    if (!instance.client && createClient) {
      app.runWithContext(() => {
        instance.client = createClient(instance.draft, (action, args) => dispatch(instance, action, args), instance.serverState, instance.refs)
      })
    }
    return instance
  }

  function callChild(parent: Instance, { ref, action, args }: RefCall) {
    const root = parent.element.value.deref()
    if (!root?.isConnected) return
    const children = [...root.querySelectorAll<HTMLElement>('[data-server-state][data-server-ref]')]
      .filter(el => el.dataset.serverRef === ref && el.parentElement?.closest(rootSelector) === root)
    if (children.length !== 1) {
      console.warn(`Expected one child server component with ref "${ref}", found ${children.length}`)
      return
    }
    const child = children[0]!
    return dispatch(getInstance(child, child.dataset.serverState!), action, args)
  }

  function contextFor(element: Element, scope: State, instance: Instance, client: Client) {
    const island = islandName(element, instance.id)
    if (!island) return eventContext(scope, instance, client.bindings)
    let bindings = instance.islandBindings.get(island)
    if (!bindings) {
      const actions = Object.fromEntries(client.actions.map(name =>
        [name, (...args: unknown[]) => dispatch(instance, name, args, { island })]))
      const serverState = trackServerWrites(instance.draft, path => {
        if (!instance.locked.has(path[0])) scheduleLive(instance, path, 0, island)
      })
      bindings = { actions, serverState }
      instance.islandBindings.set(island, bindings)
    }
    return eventContext(scope, instance, client.bindings, bindings)
  }

  function scheduleLive(current: Instance, path: ModelPath, delay = defaultLiveDelay, island?: string) {
    const key = JSON.stringify(path.map(String))
    window.clearTimeout(current.liveUpdates.get(key)?.timer)
    const update: PendingLiveUpdate = {
      key,
      path,
      timer: window.setTimeout(() => dispatch(current, null, [], { update, island }), delay),
    }
    current.liveUpdates.set(key, update)
  }

  function deliver(events: ComponentEvent[], chain: string[]) {
    for (const { name, args } of events) {
      if (chain.includes(name)) continue
      const delivered = new Set<string>()
      for (const root of document.querySelectorAll<HTMLElement>('[data-server-state][data-server-listeners]')) {
        const id = root.dataset.serverState
        if (!id || delivered.has(id) || !JSON.parse(root.dataset.serverListeners!).includes(name)) continue
        delivered.add(id)
        dispatch(getInstance(root, id), `@event:${name}`, args, { background: true, chain: [...chain, name] })
      }
    }
  }

  function dispatch(current: Instance, action: string | null, args: unknown[],
    { update, background, island, chain = [] }: { update?: PendingLiveUpdate, background?: boolean, island?: string, chain?: string[] } = {}) {
    const parallel = !!action && current.parallel.has(action)
    if (parallel) background = true
    const token = Symbol()
    const submit = action !== null && !background
    if (submit) clearLiveUpdates(current)
    const eventArgs = snapshotEventArguments(args)
    const task = (parallel ? Promise.resolve() : current.pending).then(async () => {
      if (update) {
        if (current.liveUpdates.get(update.key) !== update) return
        current.liveUpdates.delete(update.key)
      }
      if (!current.element.value.deref()?.isConnected) return

      const previous = current.baseline.value
      const keys = [...previous.keys()]
      const changes = update ? collectLiveChanges(current.state, previous, [update.path])
        : background ? {} : Object.fromEntries(keys
            .filter(key => !current.locked.has(key) && JSON.stringify(current.state[key]) !== previous.get(key))
            .map(key => [key, current.state[key]]))
      if (action === null && Object.keys(changes).length === 0) return

      const submittedChanges = snapshotState(changes)
      const submittedFiles = submit ? new Map(current.files) : undefined
      current.active.set(token, action)
      current.request.pending = true
      current.request.action = action
      current.request.error = null

      const raw = await fetch(endpoint, {
        method: 'POST',
        ...encodeAction({ id: current.id, action, island, changes, args: eventArgs, background, parallel }, submittedFiles),
      })
      const response = await readActionResponse(raw, chunk => {
        const root = current.element.value.deref()
        if (root?.isConnected) renderChunk(root, chunk)
      })
      const ok = response.status >= 200 && response.status < 300
      if (response.status === 413 && submittedFiles?.size) {
        current.request.error = 'Select up to 10 files with a combined size of at most 10 MiB.'
        return
      }
      if (response.status === 403 && current.element.value.deref()?.hasAttribute('data-server-session')) {
        current.request.error = 'Session unavailable or update forbidden. Reload the page.'
        return
      }
      if (response.status === 409) {
        current.request.error = 'Concurrent update conflict. Please try again.'
        return
      }
      if (!ok && response.status !== 422) throw new Error(`Server action failed with HTTP ${response.status}`)

      const { html, island: fragment, revision, redirect, download, clientState, errors = {}, draftChanges, clientCalls = [], events = [], refCalls = [] } = response.data as ActionEffects & {
        html?: string, island?: string, revision: number, refCalls?: RefCall[], clientState: State, errors?: ValidationErrors, draftChanges?: DraftChange[], clientCalls?: ClientCall[],
        events?: ComponentEvent[],
      }
      const root = current.element.value.deref()
      if (!root?.isConnected) return

      let target: HTMLElement | undefined = root
      let next: HTMLElement | null | undefined
      if (html !== undefined && revision > current.htmlRevision) {
        const template = document.createElement('template')
        template.innerHTML = html
        if (fragment !== island) throw new Error('Server action returned a different island')
        if (fragment) {
          target = findIsland(root, current.id, fragment)
          next = findIsland(template.content, current.id, fragment)
          if (!target || !next) throw new Error('Missing server island target')
        } else {
          next = template.content.querySelector<HTMLElement>(rootSelector)
          if (!next || next.tagName !== root.tagName || next.dataset.serverState !== current.id) {
            throw new Error('Server action rendered an incompatible root element')
          }
        }
      }

      if (revision > current.revision) {
        current.revision = revision
        const baseline = snapshotState(clientState)
        const submitted = new Map([...current.baseline.value, ...submittedChanges])
        const drafts = new Map(draftChanges?.map(change => [change.key, change]))
        for (const key of new Set([...submitted.keys(), ...baseline.keys()])) {
          // A pre-update hook can reject a change before it reaches the server snapshot.
          if (response.status === 422 && Object.hasOwn(changes, key)) continue
          const draft = drafts.get(key)
          const value = draft ? preserveLocalEdits(clientState[key], snapshotValue(draft.before), snapshotValue(draft.after)) : clientState[key]
          if (JSON.stringify(current.state[key]) !== submitted.get(key)) {
            current.state[key] = preserveLocalEdits(value, snapshotValue(submitted.get(key)), current.state[key])
          } else if (baseline.has(key) || draft) {
            current.state[key] = value
          } else {
            delete current.state[key]
          }
        }
        current.baseline.value = baseline
        current.errors.value = errors
        if (Object.keys(current.query).length) {
          const url = new URL(window.location.href)
          const previousQuery = url.searchParams.toString()
          updateQueryParameters(url.searchParams, current.query, previous, clientState)
          if (previousQuery !== url.searchParams.toString()) history.replaceState(history.state, '', url)
        }
      }
      if (next && target) {
        if (!fragment) current.htmlRevision = revision
        patchServerDom(target, next, revision)
        renderStateText(root, current.state, target)
        scanBindings(target, true)
      }
      if (ok) {
        if (root.hasAttribute('data-server-session')) invalidateSessionIslands()
        for (const [key, group] of submittedFiles ?? []) {
          if (current.files.get(key) === group) current.files.delete(key)
        }
        deliver(events, chain)
        for (const call of refCalls) callChild(current, call)
      }
      for (const { index, args } of clientCalls) {
        const script = current.client?.scripts?.[index]
        if (!script) continue
        try {
          void Promise.resolve(app.runWithContext(() => script(...args))).catch(console.error)
        } catch (error) {
          console.error(error)
        }
      }
      if (ok && download) saveDownload(download)
      if (ok && redirect && revision === current.revision) {
        const { url, replace, external } = redirect
        if (external) {
          if (replace) window.location.replace(url)
          else window.location.assign(url)
        } else {
          await (replace ? router.replace(url) : router.push(url))
        }
      }
    }).catch((error: unknown) => {
      current.request.error = 'Request failed. Please try again.'
      console.error(error)
    }).finally(() => {
      current.active.delete(token)
      current.request.pending = current.active.size > 0
      current.request.action = [...current.active.values()].at(-1) ?? null
    })
    if (!parallel) current.pending = task
    return task
  }

  function bindEvents(element: Element, refresh = false) {
    const registration = listeners.get(element)
    const root = element.closest<HTMLElement>(rootSelector)
    const id = root?.dataset.serverState
    const index = element.getAttribute('data-server-events')
    if (!root || !id || index === null) {
      registration?.stop()
      return
    }

    const instance = getInstance(root, id)
    const client = instance.client
    if (!client) return

    const data = { index, scope: element.getAttribute('data-server-event-scope') ?? '{}' }
    const upload = element.getAttribute('data-server-upload')
    if (registration?.instance === instance && registration.upload === upload) {
      registration.update(data, refresh)
      return
    }
    registration?.stop()

    const binding = shallowRef(data)
    let automatic: ReturnType<typeof bindAutomaticActions> | undefined
    const stopUpload = upload && element instanceof HTMLInputElement
      ? bindUpload(element, upload, instance.files)
      : undefined
    let active: State = {}
    let model: ReturnType<typeof updateFormModel>
    const stopEffect = watchEffect(() => {
      const render = client.renders[Number(binding.value.index)]
      const scope = JSON.parse(binding.value.scope) as State
      const vnode = render?.(contextFor(element, scope, instance, client), [])
      model = updateFormModel(element, vnode, model, (path, delay) => scheduleLive(instance, path, delay, islandName(element, instance.id)))
      const props = vnode?.props ?? {}
      if (props['data-livewire-init'] || props['data-livewire-poll'] || props['data-livewire-intersect']) {
        automatic ??= bindAutomaticActions(element,
          (action, args) => dispatch(instance, action, args, { background: true, island: islandName(element, instance.id) }),
          () => instance.request.pending)
        automatic.update(binding.value.index, props)
      } else {
        automatic?.stop()
        automatic = undefined
      }
      const contextProps = String(props['data-server-context-props'] ?? '').split(' ')
      const next = Object.fromEntries(Object.entries(props).filter(([name, value]) =>
        contextProps.includes(name) || (name !== 'onUpdate:modelValue' && /^on[^a-z]/.test(name) && value != null)))
      if (props['data-livewire-confirm']) {
        for (const name of Object.keys(next)) {
          if (/^on[^a-z]/.test(name)) next[name] = confirmEvent(props['data-livewire-confirm'], next[name])
        }
      }
      for (const name of new Set([...Object.keys(active), ...Object.keys(next)])) {
        if (active[name] !== next[name]) patchProp(element, name, active[name], next[name])
      }
      active = next
      if (props['data-livewire-offline']) applyOffline(element, props['data-livewire-offline'], offline.value, active)
    })

    listeners.set(element, {
      instance,
      upload,
      update(next, refresh) {
        if (refresh || next.index !== binding.value.index || next.scope !== binding.value.scope) binding.value = next
      },
      stop() {
        stopEffect()
        automatic?.stop()
        stopUpload?.()
        model = updateFormModel(element, undefined, model)
        for (const name of Object.keys(active)) patchProp(element, name, active[name], null)
        listeners.delete(element)
      },
    })
  }

  function unmountList(start: HTMLElement) {
    lists.get(start)?.view.stop()
    lists.delete(start)
  }

  function bindList(start: HTMLElement) {
    const root = start.closest<HTMLElement>(rootSelector)
    const id = root?.dataset.serverState
    const index = start.getAttribute('data-server-loop')
    const end = findListEnd(start)
    if (!root || !id || index === null || !end) {
      unmountList(start)
      return
    }

    const instance = getInstance(root, id)
    const client = instance.client
    const render = client?.lists?.[Number(index)]
    if (!client || !render) return

    const data = { index, scope: start.getAttribute('data-server-loop-scope') ?? '{}' }
    const mounted = lists.get(start)
    if (mounted?.instance === instance && mounted.data.index === data.index && mounted.data.scope === data.scope) return

    const scope = JSON.parse(data.scope) as State
    const context = contextFor(start, scope, instance, client)
    const cache: unknown[] = []
    const view = () => render(context, cache)
    if (mounted?.instance === instance && mounted.data.index === data.index) {
      mounted.data = data
      mounted.view.update(view)
    } else {
      unmountList(start)
      lists.set(start, { instance, data, view: mountServerList(start, end, view, app.vueApp._context) })
    }
  }

  function bindChild(host: HTMLElement) {
    const root = host.closest<HTMLElement>(rootSelector)
    const id = root?.dataset.serverState
    const index = host.dataset.serverChild
    if (!root || !id || index === undefined) {
      children.get(host)?.stop()
      return
    }

    const instance = getInstance(root, id)
    const client = instance.client
    const render = client?.children?.[Number(index)]
    if (!client || !render) return

    const scope = host.dataset.serverChildScope ?? '{}'
    const mounted = children.get(host)
    if (mounted?.instance === instance && mounted.index === index) {
      if (mounted.scope !== scope) mounted.update(scope)
      return
    }
    mounted?.stop()

    const context = shallowRef(contextFor(host, JSON.parse(scope) as State, instance, client))
    const cache: unknown[] = []
    const view = defineComponent({ setup: () => () => render(context.value, cache, undefined, context.value) })
    const clientOnly = host.hasAttribute('data-server-child-only')
    const fallback = clientOnly && host.childNodes.length ? createStaticVNode(host.innerHTML, host.childNodes.length) : undefined
    // Suspense has no component instance to propagate appContext to its children.
    const vnode = h(defineComponent({
      setup: () => () => h(Suspense, null, { default: () => h(view), fallback: () => fallback }),
    }))
    vnode.appContext = app.vueApp._context

    const unmanage = manageChild(host)
    const registration = {
      instance, index, scope,
      update(next: string) {
        registration.scope = next
        context.value = contextFor(host, JSON.parse(next) as State, instance, client)
      },
      stop() {
        children.delete(host)
        unmanage()
        renderVue(null, host)
      },
    }
    children.set(host, registration)

    if (!clientOnly && host.hasChildNodes()) hydrate(vnode as Parameters<typeof hydrate>[0], host)
    else {
      host.replaceChildren()
      renderVue(vnode, host)
    }
  }

  const models = new WeakMap<HTMLElement, { parent: Instance, child: Instance, stop(): void }>()
  function bindModel(root: HTMLElement) {
    const owner = root.parentElement?.closest<HTMLElement>(rootSelector)
    if (!owner?.dataset.serverState || !root.dataset.serverState) return
    const parent = getInstance(owner, owner.dataset.serverState)
    const child = getInstance(root, root.dataset.serverState)
    const mounted = models.get(root)
    if (mounted?.parent === parent && mounted.child === child) return
    mounted?.stop()
    const dispose = linkModels(root, parent, child, path => scheduleLive(parent, path, defaultLiveDelay, islandName(root, parent.id)))
    models.set(root, { parent, child, stop() {
      dispose()
      models.delete(root)
    } })
  }

  function scanBindings(parent: Document | Element, refresh = false) {
    if (parent instanceof HTMLElement && parent.matches(listSelector)) bindList(parent)
    for (const list of parent.querySelectorAll<HTMLElement>(listSelector)) bindList(list)

    if (parent instanceof HTMLElement && parent.matches(childSelector)) bindChild(parent)
    for (const child of parent.querySelectorAll<HTMLElement>(childSelector)) bindChild(child)

    if (parent instanceof HTMLElement && parent.matches(modelSelector)) bindModel(parent)
    for (const root of parent.querySelectorAll<HTMLElement>(modelSelector)) bindModel(root)

    if (parent instanceof Element && parent.matches(eventSelector)) bindEvents(parent, refresh)
    for (const element of parent.querySelectorAll(eventSelector)) bindEvents(element, refresh)
  }

  app.hook('app:mounted', () => {
    scanBindings(document)
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          if (record.attributeName?.startsWith('data-server-loop') && record.target instanceof HTMLElement) bindList(record.target)
          else if (record.attributeName?.startsWith('data-server-child') && record.target instanceof HTMLElement) bindChild(record.target)
          else bindEvents(record.target)
          continue
        }
        for (const node of record.removedNodes) {
          if (!(node instanceof Element) || node.isConnected) continue
          if (node instanceof HTMLElement) models.get(node)?.stop()
          for (const child of node.querySelectorAll<HTMLElement>(modelSelector)) models.get(child)?.stop()
          listeners.get(node)?.stop()
          for (const child of node.querySelectorAll(eventSelector)) listeners.get(child)?.stop()
          if (node instanceof HTMLElement && lists.has(node)) unmountList(node)
          for (const list of node.querySelectorAll<HTMLElement>(listSelector)) unmountList(list)
          if (node instanceof HTMLElement) children.get(node)?.stop()
          for (const child of node.querySelectorAll<HTMLElement>(childSelector)) children.get(child)?.stop()
        }
        for (const node of record.addedNodes) {
          if (node instanceof Element && node.isConnected) scanBindings(node)
        }
      }
    })
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-server-events', 'data-server-event-scope', 'data-server-upload', 'data-server-loop', 'data-server-loop-scope', 'data-server-child', 'data-server-child-scope'],
    })
  })
})
