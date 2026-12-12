import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5'
import { readActionResponse, type StreamChunk } from './runtime/action-stream.js'
import { encodeAction } from './runtime/encode-action.js'
import { inspectKey, type Inspection } from './runtime/server/inspection.js'
import type { ActionEffects } from './runtime/server/effects.js'
import type { ComponentEvent } from './runtime/server/lifecycle.js'
import type { ValidationErrors } from './runtime/action-state.js'

export interface MountOptions {
  /** Nuxt project directory containing the standard Nitro build. */
  rootDir?: string
  props?: Record<string, unknown>
  /** Route seen by the component, including query parameters. */
  url?: string
  baseURL?: string
  headers?: HeadersInit
  /** Pass the same jar to multiple mounts to simulate a browser session. */
  cookies?: Map<string, string>
}

interface Result extends ActionEffects {
  island?: string
  streams: StreamChunk[]
  html: string
  revision: number
  rendered: boolean
  status: number
  inspection?: Inspection
  errors: ValidationErrors
  events: ComponentEvent[]
}

type Send = (path: string, init?: RequestInit, operation?: string) => Promise<Result>

async function loadApp(rootDir: string) {
  const output = resolve(rootDir, '.output')
  const metadata = await readFile(resolve(output, 'nitro.json'), 'utf8').catch(error => {
    throw new Error(`Build the test app with "nuxt build --target standard" in ${rootDir} first.`, { cause: error })
  })
  const { preset, serverEntry } = JSON.parse(metadata)
  // Importing the node-server entry would start a network listener.
  if (preset !== 'standard') throw new Error(`Expected a standard build, got "${preset}". Run "nuxt build --target standard" in ${rootDir}.`)
  const { default: app } = await import(pathToFileURL(resolve(output, serverEntry)).href)

  // nuxt/app itself requires Nuxt's virtual #build imports. Load its standalone hash helper.
  const require = createRequire(resolve(rootDir, 'package.json'))
  const helper = new URL('./island-hash.js', pathToFileURL(require.resolve('nuxt/app')))
  const { getIslandHash, serializeIslandProps } = await import(helper.href)
  return { app, getIslandHash, serializeIslandProps }
}

/** Mount a Nuxt server island and send subsequent requests through Nitro in this process. */
export async function mountServerComponent(name: string, options: MountOptions = {}) {
  const { app, getIslandHash, serializeIslandProps } = await loadApp(resolve(options.rootDir ?? '.'))
  const base = (options.baseURL ?? '/').replace(/\/$/, '')
  const cookies = options.cookies ?? new Map<string, string>()
  const send: Send = async (path, init, operation = 'mount') => {
    const headers = new Headers(options.headers)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    if (cookies.size) {
      const pairs = [...cookies].map(([key, value]) => `${key}=${value}`)
      headers.set('cookie', [...pairs, headers.get('cookie')].filter(Boolean).join('; '))
    }
    let inspection: Inspection | undefined
    const request = new Request(`http://localhost${base}${path}`, { ...init, headers })
    const response: Response = await app.fetch(Object.assign(request, {
      context: {
        [inspectKey](snapshot: Inspection) {
          // Nested islands inherit Nitro context. The mounted island completes setup first.
          if (inspection || snapshot.name !== name) return
          // Vue refs can contain proxies. Match the JSON semantics of server snapshots.
          inspection = JSON.parse(JSON.stringify(snapshot)) as Inspection
        },
      },
    }))
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';', 1)[0]!
      const split = pair.indexOf('=')
      if (split > 0) cookies.set(pair.slice(0, split), pair.slice(split + 1))
    }
    const streams: StreamChunk[] = []
    const { status, data } = await readActionResponse(response, chunk => streams.push(chunk))
    if (status !== 200 && status !== 422) throw new Error(`${name}.${operation} failed with HTTP ${status}`)
    const { html, island, redirect, download, revision = 0, errors = {}, events = [] } = data as Result
    if (!init) assert.equal(typeof html, 'string', `Missing HTML for ${name}`)
    return { island, streams, redirect, download, html: html ?? '', revision, rendered: typeof html === 'string', status, inspection, errors, events }
  }
  const props = serializeIslandProps(options.props)
  const context: Record<string, string> = options.url ? { url: options.url } : {}
  const hash = getIslandHash({ name, props, context })
  const query = new URLSearchParams({ ...context, props })
  const result = await send(`/__nuxt_island/${name}_${hash}.json?${query}`)
  return new ServerComponentTest(name, result, send)
}

function textContent(node: DefaultTreeAdapterMap['node']): string {
  if ('value' in node) return node.value
  if (!('childNodes' in node) || ['script', 'style', 'template'].includes(node.nodeName)) return ''
  return node.childNodes.map(textContent).join(' ')
}

function readPath(root: unknown, path: string): unknown {
  let value = root
  for (const key of path.split('.')) {
    assert.ok(value !== null && typeof value === 'object' && Object.hasOwn(value, key), `Unknown state path "${path}"`)
    value = Reflect.get(value, key)
  }
  return value
}

export class ServerComponentTest {
  private readonly name: string
  private readonly send: Send
  private result: Result
  private htmlRevision = 0
  private readonly draft = new Map<string, unknown>()
  private readonly files = new Map<string, File[]>()

  constructor(name: string, result: Result, send: Send) {
    this.name = name
    this.send = send
    this.result = result
  }

  get html() { return this.result.html }
  get status() { return this.result.status }
  get errors() { return this.result.errors }
  get redirect() { return this.result.redirect }
  get download() {
    const file = this.result.download
    if (file) return { name: file.name, type: file.type, bytes: Buffer.from(file.base64, 'base64') }
  }
  get island() { return this.result.island }
  get streams() { return this.result.streams }
  get events() { return this.result.events }
  get text() { return textContent(parseFragment(this.html)).replace(/\s+/g, ' ').trim() }

  private get snapshot() {
    assert.ok(this.result.inspection, `${this.name} has no livewire state. Only HTML assertions are available.`)
    return this.result.inspection
  }

  get(path: string) {
    return structuredClone(readPath(this.snapshot.state, path))
  }

  /** Stage an edit for the next call(), like a deferred v-model. */
  set(path: string, value: unknown) {
    const [key = ''] = path.split('.')
    assert.ok(this.snapshot.clientKeys.includes(key), `"${key}" is not writable by the client in ${this.name}`)
    this.draft.set(path, structuredClone(value))
    return this
  }

  attach(name: string, ...files: File[]) {
    this.files.set(name, files)
    return this
  }

  private changes(edits: Map<string, unknown>) {
    const changes: Record<string, unknown> = Object.create(null)
    for (const [path, value] of edits) {
      const [key = '', ...parts] = path.split('.')
      if (!parts.length) {
        changes[key] = value
        continue
      }
      if (!Object.hasOwn(changes, key)) changes[key] = this.get(key)
      const last = parts.pop()!
      const parent = parts.length ? readPath(changes[key], parts.join('.')) : changes[key]
      assert.ok(parent && typeof parent === 'object' && Object.hasOwn(parent, last), `Unknown state path "${path}"`)
      Reflect.set(parent, last, value)
    }
    return Object.fromEntries(Object.entries(changes).filter(([key, value]) => !isDeepStrictEqual(value, this.snapshot.state[key])))
  }

  private async request(action: string | null, args: unknown[], options: { livePath?: string, background?: boolean, island?: string } = {}) {
    const { livePath } = options
    const parallel = !!action && this.snapshot.parallel.includes(action)
    const background = parallel || !!options.background
    const edits = new Map<string, unknown>()
    if (!background) {
      for (const [path, value] of this.draft) {
        if (livePath === undefined || path === livePath) edits.set(path, value)
      }
    }
    const changes = this.changes(edits)
    if (action === null && !Object.keys(changes).length) {
      if (livePath) this.draft.delete(livePath)
      return this
    }
    const payload = { id: this.snapshot.id, action, args, changes, background, parallel, island: options.island }
    const files = action !== null && !background ? new Map(this.files) : undefined
    const result = await this.send('/api/_server-action', { method: 'POST', ...encodeAction(payload, files) }, action ?? 'sync')
    if (result.rendered && result.revision > this.htmlRevision) {
      this.htmlRevision = result.revision
      this.result.html = result.html
    }
    if (result.revision >= this.result.revision) this.result = { ...result, html: this.html }
    if (result.status !== 422) {
      // Only clear what was submitted. A test may simulate typing during a request.
      for (const [path, value] of edits) {
        if (Object.is(this.draft.get(path), value)) this.draft.delete(path)
      }
      for (const [name, group] of files ?? []) {
        if (this.files.get(name) === group) this.files.delete(name)
      }
    }
    return this
  }

  call(action: string, ...args: unknown[]) {
    return this.request(action, args)
  }

  /** Call an action in a named template island and inspect only its returned fragment. */
  callInIsland(island: string, action: string, ...args: unknown[]) {
    return this.request(action, args, { island })
  }

  assertIsland(island: string) {
    assert.equal(this.result.island, island, `Expected ${this.name} to render island "${island}"`)
    return this
  }

  /** Send just this live field. Other edits and attachments stay staged. */
  sync(path: string, value: unknown) {
    this.set(path, value)
    return this.request(null, [], { livePath: path })
  }

  /** Deliver an incoming event to this component's registered listeners. */
  dispatch(name: string, ...args: unknown[]) {
    return this.request(`@event:${name}`, args, { background: true })
  }

  assertStreamed(name: string, chunks?: string[]) {
    const actual = this.streams.filter(chunk => chunk.name === name).map(chunk => chunk.content)
    assert.ok(actual.length, `Expected ${this.name} to stream to "${name}"`)
    if (chunks !== undefined) assert.deepEqual(actual, chunks)
    return this
  }

  assertRedirect(url?: string) {
    assert.ok(this.redirect, `Expected ${this.name} to redirect`)
    if (url !== undefined) assert.equal(this.redirect.url, url)
    return this
  }

  assertFileDownloaded(name: string, content?: string | Uint8Array, type?: string) {
    const file = this.download
    assert.ok(file, `Expected ${this.name} to download a file`)
    assert.equal(file.name, name)
    if (type !== undefined) assert.equal(file.type, type)
    if (content !== undefined) assert.deepEqual(file.bytes, Buffer.from(content))
    return this
  }

  assertRenderless() {
    assert.equal(this.result.rendered, false, `Expected no HTML from ${this.name}`)
    return this
  }

  assertState(path: string, expected: unknown) {
    assert.deepStrictEqual(this.get(path), expected, `${this.name} state "${path}"`)
    return this
  }

  assertSee(text: string) {
    assert.ok(this.text.includes(text), `Expected ${this.name} to contain "${text}". Received: ${this.text}`)
    return this
  }

  assertDontSee(text: string) {
    assert.ok(!this.text.includes(text), `Unexpected text in ${this.name}: "${text}"`)
    return this
  }

  assertStatus(status: number) {
    assert.equal(this.status, status)
    return this
  }

  assertHasErrors(...fields: string[]) {
    assert.ok(Object.keys(this.errors).length, `Expected validation errors in ${this.name}`)
    for (const field of fields) {
      assert.ok(Object.hasOwn(this.errors, field) && this.errors[field]?.length, `Missing validation error for "${field}"`)
    }
    return this
  }

  assertHasNoErrors() {
    assert.deepStrictEqual(this.errors, {})
    return this
  }

  assertDispatched(name: string, ...args: unknown[]) {
    assert.ok(this.events.some(event => event.name === name && (!args.length || isDeepStrictEqual(event.args, args))),
      `Expected ${this.name} to dispatch "${name}". Received: ${JSON.stringify(this.events)}`)
    return this
  }

  assertNotDispatched(name: string) {
    assert.ok(!this.events.some(event => event.name === name), `Unexpected event "${name}" in ${this.name}`)
    return this
  }
}
