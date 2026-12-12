import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { serverEventPlugin } from '../src/server-event-transform.ts'
import { createLifecycle } from '../src/runtime/server/lifecycle.ts'
import { bindAutomaticActions } from '../src/runtime/automatic-actions.client.ts'

function compile(script, template) {
  const plugin = serverEventPlugin(new Map(), () => new Map(), new Map(), () => false)
  return plugin.transform(`<script setup>${script}</script><template>${template}</template>`, 'Example.server.vue')?.code
}

test('Vue SSR action imports stay independent of Nitro even through shared modules', () => {
  // Production tree shaking can hide imports that Nuxt rejects in development.
  const visited = new Set()
  function check(file) {
    if (visited.has(file.href)) return
    visited.add(file.href)
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    })
    for (const { fileName } of ts.preProcessFile(outputText).importedFiles) {
      assert.doesNotMatch(fileName, /^(nuxt\/server|nitro)(\/|$)/, `${file.pathname} imports ${fileName}`)
      if (fileName.startsWith('.')) check(new URL(fileName.replace(/\.js$/, '.ts'), file))
    }
  }
  check(new URL('../src/runtime/server/actions.ts', import.meta.url))
})

test('standalone hooks and subscriptions work without template events and respect local names', () => {
  assert.match(compile('onInit(() => {})', '<div />'), /const \{ onInit \}/)
  assert.match(compile("on('saved', () => {})", '<div />'), /const \{ on \}/)
  assert.equal(compile("import { on } from './other'; on('saved', () => {})", '<div />'), undefined)
})

test('directives register allowed actions and reject invalid handlers or modifiers', () => {
  const script = 'function load(id) {}'
  assert.match(compile(script, '<div v-poll.10s />'), /"@refresh":/)
  assert.match(compile(script, '<div v-intersect.once="load(42)" />'), /\["load"\]: load/)
  for (const directive of ['v-poll.0s', 'v-poll.5m', 'v-intersect.unknown', 'v-intersect.enter.leave']) {
    assert.throws(() => compile(script, `<div ${directive}="load" />`), /invalid/)
  }
  assert.throws(() => compile(script, '<div v-intersect="unknown" />'), /invalid/)
})

test('async callbacks run sequentially, with per-instance subscriptions and serialized payloads', async () => {
  const { api, init, listeners, events } = createLifecycle()
  const log = []
  api.onInit(async () => { await Promise.resolve(); log.push('init') })
  api.onInit(() => log.push('second'))
  await init.run()
  api.on('save', async value => { await Promise.resolve(); log.push(value) })
  api.on('save', () => log.push('after'))
  await listeners.get('save').run(42)
  assert.deepEqual(log, ['init', 'second', 42, 'after'])
  const payload = { count: 1 }
  api.dispatch('saved', payload)
  payload.count++
  assert.deepEqual(events, [{ name: 'saved', args: [{ count: 1 }] }])
  assert.equal(createLifecycle().listeners.size, 0)
})

test('observers survive patches, use current arguments and release timers on removal', t => {
  let observer, tick, disconnected = 0
  globalThis.IntersectionObserver = class {
    constructor(callback) { observer = visible => callback([{ isIntersecting: visible }], this) }
    observe() {}
    disconnect() { disconnected++ }
  }
  globalThis.document = { hidden: false }
  globalThis.window = {
    setInterval(callback, ms) { assert.equal(ms, 500); tick = callback; return 1 },
    clearInterval() { tick = undefined },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    delete globalThis.IntersectionObserver
  })
  const log = []
  const element = { isConnected: true }
  let busy = false
  const actions = bindAutomaticActions(element, (name, args) => log.push([name, ...args]), () => busy)
  function patch(id) {
    actions.update('0', {
      'data-livewire-intersect': { action: 'exit', leave: true, once: true, args: [id] },
      'data-livewire-poll': { action: 'tick', interval: 500, visible: true, args: [] },
    })
  }
  patch(1)
  observer(false)
  tick()
  observer(true)
  busy = true
  tick()
  busy = false
  document.hidden = true
  tick()
  document.hidden = false
  tick()
  patch(2)
  observer(false)
  patch(3)
  observer(true)
  observer(false)
  assert.deepEqual(log, [['tick'], ['exit', 2]])
  actions.stop()
  assert.equal(disconnected, 1)
  assert.equal(tick, undefined)
})

test('action options compile to metadata without shadowing a local action helper', () => {
  const result = compile('const record = action(async () => {}, { render: false, parallel: true })', '<div />')
  assert.match(result, /const record = async \(\) => \{\}/)
  assert.match(result, /"parallel":\["record"\],"renderless":\["record"\]/)
  assert.throws(() => compile('const a = action(() => {}, { parallel: foo })', '<div />'), /Invalid option/)
  assert.equal(compile('function action() {} const a = action()', '<div />'), undefined)
  assert.match(compile('function load() {}', '<div v-init="load(1)" />'), /\["load"\]: load/)
  for (const directive of ['v-init', 'v-init.once="load"', 'v-ignore.bad', 'v-offline.attr', 'v-confirm']) {
    assert.throws(() => compile('function load() {}', `<button ${directive} @click="load" />`), /invalid/)
  }
})

test('loading modes only transform registered server components and validate their fallback', () => {
  const plugin = serverEventPlugin(new Map([['Card', 'Card.server.vue']]), () => new Map(),
    new Map([['LivewireLoad', 'LivewireLoad.vue']]), () => false)
  const transform = (template, file = 'Parent.vue') => plugin.transform(`<template>${template}</template>`, file)?.code
  for (const file of ['Parent.vue', 'Parent.server.vue']) {
    for (const marker of ['lazy', 'defer', 'v-lazy', 'v-defer']) {
      const result = transform(`<Card ${marker}><template #fallback>Wait</template></Card>`, file)
      assert.match(result, /<LivewireLoad livewire-name="Card" livewire-mode="(lazy|defer)">/)
      assert.match(result, /<\/LivewireLoad>/)
    }
    assert.throws(() => transform('<Card lazy defer />', file), /choose one loading mode/)
    assert.throws(() => transform('<Card lazy><span>default</span></Card>', file), /#fallback/)
  }
  assert.equal(transform('<div><Other lazy /><img loading="lazy"></div>'), undefined)
})

test('redirect and download options reject unsupported URLs, file paths and excessive payloads', async () => {
  const { createActionEffects } = await import('../src/runtime/server/effects.ts')
  const { api, effects } = createActionEffects(() => {})
  for (const url of ['//example.org', '/\\example.org', '/\n/example.org', 'https://example.org', 'javascript:alert(1)']) {
    assert.throws(() => api.redirect(url), /application path/)
  }
  assert.throws(() => api.redirect('data:text/plain,abc', { external: true }))
  api.redirect('https://example.org/order', { external: true })
  assert.equal(effects.redirect.external, true)
  for (const filename of ['../item', 'one\\two', '', 'x\ny']) assert.throws(() => api.download(filename, 'x'), /file name/)
  assert.throws(() => api.download('file', 'content', 'text/plain\nOops'), /MIME/)
  assert.throws(() => api.download('file', new Uint8Array(10 * 1024 * 1024 + 1)), /10 MiB/)
  api.download('text.txt', 'Привет')
  assert.equal(Buffer.from(effects.download.base64, 'base64').toString(), 'Привет')
})

test('server model bindings require a state path and a supported modifier', () => {
  const plugin = serverEventPlugin(new Map([['Editor', 'Editor.server.vue']]), () => new Map(), new Map(), () => false)
  const transform = binding => plugin.transform(`<script setup>const form = state({ title: '' })</script>
    <template><div><Editor ${binding} /></div></template>`, 'Parent.server.vue')
  assert.match(transform('v-model:title.live="form.title"').code, /data-livewire-models/)
  assert.throws(() => transform('v-model="missing"'), /Bind a state/)
  assert.throws(() => transform('v-model.number="form.title"'), /Bind a state/)
})

test('only two-way bindings are excluded from island identity', async () => {
  const { stableIslandProps } = await import('../src/runtime/model-props.ts')
  const metadata = JSON.stringify([{ name: 'modelValue', path: ['units'] }])
  const props = { 'model-value': 3, title: 'Book', 'data-livewire-models': metadata }
  const models = { modelValue: 'quantity', title: 'title' }
  const original = stableIslandProps(props, models)
  assert.deepEqual(stableIslandProps({ ...props, 'model-value': 4 }, models), original)
  assert.notDeepEqual(stableIslandProps({ ...props, title: 'Pen' }, models), original)
  assert.deepEqual(stableIslandProps(props, {}), Object.entries(props))
})

test('v-stream uses static channel names on empty elements and respects local stream functions', () => {
  const script = "function send() { stream('answer', 'Hello') }"
  const code = compile(script, '<section><button @click="send"/><pre v-stream="answer"/><span v-stream.replace="step-1"/></section>')
  assert.match(code, /const \{ stream \} = __serverActions.api/)
  assert.match(code, /data-livewire-stream="answer"/)
  assert.match(code, /data-livewire-stream="step-1" data-livewire-stream-replace/)
  assert.doesNotMatch(compile('function stream() {}', '<button @click="stream" />'), /const \{ stream \}/)
  for (const template of ['<div v-stream/>', '<div v-stream="a + b"/>', '<div v-stream.bad="name"/>',
    '<Thing v-stream="name"/>', '<div v-stream="name"><b/></div>']) {
    assert.throws(() => compile(script, template), /invalid|native element/)
  }
})

test('stream frames survive split UTF-8 bytes and line breaks and require a terminal result', async () => {
  const { readActionResponse, streamMediaType } = await import('../src/runtime/action-stream.ts')
  const chunk = { name: 'answer', content: 'Привет 🌍\nnext', replace: false }
  const line = JSON.stringify({ type: 'chunk', chunk }) + '\n'
  const result = JSON.stringify({ type: 'result', status: 422, data: { errors: {} } }) + '\n'
  const response = text => new Response(new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  }), { headers: { 'content-type': streamMediaType } })
  const received = []
  const final = await readActionResponse(response(line + line + result), data => received.push(data))
  assert.deepEqual(received, [chunk, chunk])
  assert.equal(final.status, 422)
  assert.deepEqual(final.data, { errors: {} })
  await assert.rejects(readActionResponse(response(line), () => {}), /Incomplete/)
  await assert.rejects(readActionResponse(response(result + line), () => {}), /Unexpected/)
})

test('a late conflict terminates the stream without exposing the error, early failures retain HTTP handling', async () => {
  const { runStreamableAction } = await import('../src/runtime/server/stream.ts')
  const { readActionResponse } = await import('../src/runtime/action-stream.ts')
  const { createActionEffects } = await import('../src/runtime/server/effects.ts')
  const conflict = Object.assign(new Error('private error'), { status: 409 })
  await assert.rejects(runStreamableAction(async () => { throw conflict }), conflict)
  const response = await runStreamableAction(async send => {
    const { api } = createActionEffects(send)
    assert.throws(() => api.stream('bad channel', 'x'), /channel name/)
    api.stream('answer', 'partial')
    throw conflict
  })
  const chunks = []
  const final = await readActionResponse(response, chunk => chunks.push(chunk.content))
  assert.deepEqual(chunks, ['partial'])
  assert.deepEqual(final, { type: 'error', status: 409 })
})

test('disconnecting the stream does not interrupt the action or its cleanup', async () => {
  const { runStreamableAction } = await import('../src/runtime/server/stream.ts')
  const resume = Promise.withResolvers()
  const finished = Promise.withResolvers()
  const response = await runStreamableAction(async send => {
    const chunk = { name: 'answer', content: 'part', replace: false }
    send(chunk)
    await resume.promise
    try {
      send(chunk)
      finished.resolve()
    } catch (error) {
      finished.reject(error)
    }
    return { status: 200, cookies: [], data: {} }
  })
  await response.body.cancel()
  resume.resolve()
  await finished.promise
})

test('v-island generates independent branches with stable event IDs and rejects ambiguous targets', () => {
  const view = body => compile('function reload() {}', '<main>' + body + '</main>')
  const card = '<template v-island="stats"><button @click="reload">Stats</button></template>'
  const generated = view(card + `<template v-island="'users'">Users</template>`)
  assert.match(generated, /__serverActions.fragment === 'stats'/)
  assert.match(generated, /__serverActions.fragment === 'users'/)
  assert.equal(generated.match(/data-server-events="0"/g).length, 2)
  assert.equal(generated.match(/data-livewire-island="stats"/g).length, 2)
  assert.throws(() => view(card + card), /duplicate v-island/)
  for (const bad of ['<div v-island="name"/>', '<template v-island></template>',
    '<template v-island="getName()"></template>', '<template v-island.live="stats"></template>',
    '<template v-island="outer">' + card + '</template>', '<section v-if="ok">' + card + '</section>',
    '<section v-for="row in rows">' + card + '</section>']) {
    assert.throws(() => view(bad), /invalid .*v-island/)
  }
})
