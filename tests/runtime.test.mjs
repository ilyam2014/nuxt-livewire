import assert from 'node:assert/strict'
import test from 'node:test'
import { serverEventPlugin } from '../src/server-event-transform.ts'
import { createLifecycle } from '../src/runtime/server/lifecycle.ts'
import { bindAutomaticActions } from '../src/runtime/automatic-actions.client.ts'

function compile(script, template) {
  const plugin = serverEventPlugin(new Map(), () => new Map(), new Map(), () => false)
  return plugin.transform(`<script setup>${script}</script><template>${template}</template>`, 'Example.server.vue')?.code
}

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
