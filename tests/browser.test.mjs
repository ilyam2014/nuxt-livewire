import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'

let server, browser, baseURL

before(async () => {
  server = spawn(process.execPath, ['playground/.output/server/index.mjs'], {
    env: { ...process.env, NITRO_HOST: '127.0.0.1', NITRO_PORT: '0', NUXT_PLAYGROUND_DATABASE_PATH: ':memory:' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  for await (const line of createInterface({ input: server.stdout })) {
    baseURL = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    if (baseURL) break
  }
  assert.ok(baseURL, 'Nitro did not start')
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL })
}, { timeout: 15000 })

after(async () => {
  server?.kill()
  await browser?.close()
})

async function open(t, path) {
  const page = await browser.newPage({ viewport: { width: 1150, height: 620 } })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const requests = []
  page.on('request', request => {
    if (request.url().endsWith('/api/_server-action')) requests.push(request.postDataJSON())
  })
  await page.clock.install()
  await page.goto(baseURL + path, { waitUntil: 'networkidle' })
  return { page, requests }
}

test('hooks run in order and a listener-only island receives one event per action', async t => {
  const { page, requests } = await open(t, '/activity')
  const input = page.getByLabel('Message')
  assert.equal(await input.inputValue(), 'Hello')
  const response = page.waitForResponse(r => r.url().endsWith('/api/_server-action'))
  for (const [index, value] of ['first', 'second'].entries()) {
    await input.fill('  ' + value + '  ')
    await page.getByRole('button', { name: 'Publish' }).click()
    await page.getByText('Messages received: ' + (index + 1)).waitFor()
    assert.equal(await input.inputValue(), value)
    assert.ok(await page.getByText('Previous message: ' + (index ? 'first' : 'Hello')).isVisible())
    assert.ok(await page.getByText('Last message: ' + value).isVisible())
    assert.ok(await page.getByText(new RegExp('Last render: .+ UTC · Updates: ' + (index + 1))).isVisible())
  }
  const listeners = requests.filter(r => r.action.startsWith('@event:'))
  const payload = await (await response).json()
  assert.deepEqual(payload.clientState, { message: 'first' })
  assert.ok(!Object.hasOwn(payload, 'inspection'))
  assert.deepEqual(listeners.map(r => r.args), [['first'], ['second']])
  const unknown = await page.request.post(baseURL + '/api/_server-action', {
    data: { ...listeners[0], action: '@event:unregistered' },
  })
  assert.equal(unknown.status(), 404)
})

test('a rejected update preserves the draft and validation error across a poll', async t => {
  const { page, requests } = await open(t, '/activity')
  const input = page.getByLabel('Message')
  await input.fill('   ')
  await page.getByRole('button', { name: 'Publish' }).click()
  await page.getByRole('alert').waitFor()
  await page.clock.fastForward(5000)
  await page.getByText('Polls: 1').waitFor()
  assert.equal(await input.inputValue(), '   ')
  assert.equal(await page.getByRole('alert').innerText(), 'Enter a message.')
  assert.deepEqual(requests.map(r => r.action), ['publish', 'tick'])
  await input.fill('corrected')
  await page.getByRole('button', { name: 'Publish' }).click()
  await page.getByText('Last message: corrected').waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
})

test('visible polling keeps drafts local and stops on SPA navigation', async t => {
  const { page, requests } = await open(t, '/activity')
  const input = page.getByLabel('Message')
  await input.fill('unsaved')
  for (const count of [1, 2]) {
    await page.clock.fastForward(5000)
    await page.getByText('Polls: ' + count).waitFor()
    assert.equal(await input.inputValue(), 'unsaved')
  }
  await page.getByRole('link', { name: 'Gallery' }).click()
  await page.locator('#gallery-grid').waitFor()
  await page.clock.fastForward(15000)
  assert.deepEqual(requests.filter(r => r.action === 'tick').map(r => r.changes), [{}, {}])
})

test('intersect loads a new batch each time the keyed sentinel enters view', async t => {
  const { page, requests } = await open(t, '/gallery')
  const photos = page.locator('#gallery-grid li')
  assert.equal(await photos.count(), 6)
  for (const count of [12, 18]) {
    await page.locator('.gallery-sentinel').scrollIntoViewIfNeeded()
    await photos.nth(count - 1).waitFor()
    assert.equal(await photos.count(), count)
  }
  assert.deepEqual(requests.map(r => r.action), ['loadMore', 'loadMore'])
})

test('init runs once per node, offline follows connectivity, ignore preserves the widget', async t => {
  const { page, requests } = await open(t, '/actions')
  await page.getByText('Visits: 1 · Renders: 2').waitFor()
  const clear = page.getByRole('button', { name: 'Clear' })
  await page.context().setOffline(true)
  await page.getByText('Offline mode').waitFor()
  assert.equal(await clear.isDisabled(), true)
  assert.equal(await page.locator('label.muted').count(), 1)
  assert.equal(await page.getByText('Connected').isVisible(), false)
  await page.context().setOffline(false)
  await page.getByText('Connected').waitFor()
  assert.equal(await clear.isEnabled(), true)
  assert.equal(await page.locator('label.muted').count(), 0)
  await page.locator('#widget').evaluate(el => { el.innerHTML = '<input value="owned">' })
  await page.locator('#panel').evaluate(el => { el.title = 'owned' })
  await page.getByRole('button', { name: 'Preview' }).click()
  await page.getByText('Panel render: 3').waitFor()
  assert.equal(await page.locator('#panel').getAttribute('title'), 'owned')
  assert.equal(await page.locator('#widget input').inputValue(), 'owned')
  assert.deepEqual(requests.map(r => r.action), ['initialize', 'preview'])
})

test('confirm guards actions and refs target one child from templates, server and js callbacks', async t => {
  const { page, requests } = await open(t, '/actions')
  await page.getByText('Visits: 1').waitFor()
  const clear = page.getByRole('button', { name: 'Clear' })
  const track = page.getByRole('button', { name: 'Track' })
  const counters = page.locator('output')
  const note = page.getByLabel('Note')
  await note.fill('draft')
  page.once('dialog', dialog => dialog.dismiss())
  await clear.click()
  page.once('dialog', dialog => dialog.accept('wrong'))
  await track.click()
  assert.equal(await note.inputValue(), 'draft')
  assert.deepEqual(requests.map(r => r.action), ['initialize'])
  await page.getByRole('button', { name: 'Add two' }).click()
  await page.getByText('Count: 2').waitFor()
  page.once('dialog', dialog => dialog.accept('YES'))
  const response = page.waitForResponse(r => r.url().endsWith('/api/_server-action') && r.request().postDataJSON().action === 'track')
  await track.click()
  assert.equal(Object.hasOwn(await (await response).json(), 'html'), false)
  await page.getByText('Count: 3').waitFor()
  await page.getByText('Clicks: 0').waitFor()
  page.once('dialog', dialog => dialog.accept())
  await clear.click()
  await page.getByText('Count: 1').waitFor()
  await page.getByText('Clicks: 1').waitFor()
  assert.deepEqual(await counters.allTextContents(), ['Count: 3', 'Count: 1'])
  assert.equal(await note.inputValue(), '')
  assert.deepEqual(requests.map(r => r.action), ['initialize', 'add', 'track', 'add', 'clearNote', 'add'])
})

test('parallel requests overlap and keep pending until the slowest response', async t => {
  const { page, requests } = await open(t, '/actions')
  await page.getByText('Visits: 1').waitFor()
  await page.getByLabel('Note').fill('draft')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Preview' }).click()
  await page.getByText('Saves: 0 · Previews: 1').waitFor()
  assert.equal(await page.getByText('Pending').isVisible(), true)
  await page.getByText('Saves: 1 · Previews: 1').waitFor()
  assert.equal(await page.getByText('Pending').isVisible(), false)
  assert.equal(await page.getByLabel('Note').inputValue(), 'draft')
  assert.deepEqual(requests.slice(1).map(r => [r.action, r.parallel, r.changes]), [['save', true, {}], ['preview', true, {}]])
  const forged = await page.request.post(baseURL + '/api/_server-action', {
    data: { ...requests[0], parallel: true },
  })
  assert.equal(forged.status(), 400)
})

test('a late response cannot roll the DOM back to an earlier revision', { timeout: 15000 }, async t => {
  const { page } = await open(t, '/actions')
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/api/_server-action', async route => {
    if (route.request().postDataJSON().action !== 'preview') return route.continue()
    const response = await route.fetch()
    held.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  await page.getByRole('button', { name: 'Preview' }).click()
  await held.promise
  try {
    await page.getByRole('button', { name: 'Save' }).click()
    await page.getByText('Saves: 1 · Previews: 1').waitFor()
  } finally {
    release.resolve()
  }
  await page.getByText('Pending').waitFor({ state: 'hidden' })
  assert.equal(await page.getByText('Saves: 1 · Previews: 1').isVisible(), true)
})

test('defer waits for paint, lazy waits for visibility, and both preserve mounted children', async t => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 600 } })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const requests = []
  const release = Promise.withResolvers()
  await page.route('**/__nuxt_island/LoadCard_**', async route => {
    const props = JSON.parse(new URL(route.request().url()).searchParams.get('props'))
    requests.push(props.label)
    if (props.label === 'Deferred card 1') await release.promise
    await route.continue()
  })
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.goto(baseURL + '/loading', { waitUntil: 'networkidle' })
  const deferred = page.locator('[data-livewire-load="defer"]')
  const lazy = page.locator('[data-livewire-load="lazy"]')
  try {
    assert.equal(await deferred.getByText('Loading summary…').isVisible(), true)
    assert.deepEqual(requests, [])
    const request = page.waitForRequest('**/__nuxt_island/LoadCard_**')
    for (let frame = 0; frame < 20 && !requests.length; frame++) await page.clock.runFor(16)
    await request
    assert.equal(await deferred.getByText('Loading summary…').isVisible(), true)
  } finally {
    release.resolve()
    await page.clock.resume()
  }
  await deferred.getByText('Deferred card 1').waitFor()
  await deferred.getByRole('button').click()
  await deferred.getByText('Count: 1').waitFor()
  await page.getByText('Refresh parent').click()
  await page.getByText('Parent updates: 1').waitFor()
  assert.equal(await deferred.getByText('Count: 1').isVisible(), true)
  assert.deepEqual(requests, ['Deferred card 1'])
  await lazy.scrollIntoViewIfNeeded()
  await lazy.getByText('Lazy card').waitFor()
  await page.getByText('Increment from parent').click()
  await lazy.getByText('Count: 1').waitFor()
  await page.getByText('Change input').click()
  await deferred.getByText('Deferred card 2').waitFor()
  await lazy.getByText('Count: 1').scrollIntoViewIfNeeded()
  assert.equal(await deferred.getByText('Count: 0').isVisible(), true)
  await page.getByText('Change input').click()
  await deferred.getByText('Deferred card 1').waitFor()
  await deferred.getByRole('button').click()
  await deferred.getByText('Count: 1').waitFor()
  assert.deepEqual(requests, ['Deferred card 1', 'Lazy card', 'Deferred card 2', 'Deferred card 1'])
})

test('Vue pages load independent instances, support retry and fall back without IntersectionObserver', async t => {
  const page = await browser.newPage()
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  let attempts = 0
  await page.addInitScript(() => { delete window.IntersectionObserver })
  await page.route('**/__nuxt_island/LoadCard_**', route => {
    if (++attempts === 1) return route.fulfill({ status: 404, json: {} })
    return route.continue()
  })
  const response = await page.goto(baseURL + '/loading-vue')
  const html = await response.text()
  assert.match(html, /Preparing counter/)
  assert.doesNotMatch(html, /data-server-component="LoadCard"/)
  await page.getByRole('button', { name: 'Retry' }).click()
  const cards = page.locator('[data-server-component="LoadCard"]')
  await cards.nth(1).waitFor()
  assert.equal(attempts, 3)
  assert.notEqual(await cards.first().getAttribute('data-server-state'), await cards.last().getAttribute('data-server-state'))
  await cards.first().getByRole('button').click()
  await cards.first().getByText('Count: 1').waitFor()
  assert.equal(await cards.last().getByText('Count: 0').isVisible(), true)
})

test('removing lazy children disconnects observers, including on SPA navigation', async t => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 600 } })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  await page.addInitScript(() => {
    window.watching = new Set()
    window.IntersectionObserver = class extends IntersectionObserver {
      observe(element) {
        if (element.dataset.livewireLoad === 'lazy') window.watching.add(this)
        super.observe(element)
      }
      disconnect() {
        window.watching.delete(this)
        super.disconnect()
      }
    }
  })
  const requests = []
  page.on('request', request => {
    if (request.url().includes('/__nuxt_island/LoadCard_')) requests.push(request.url())
  })
  await page.goto(baseURL + '/loading')
  await page.getByText('Deferred card 1').waitFor()
  await page.waitForFunction(() => window.watching.size === 1)
  await page.getByText('Toggle lazy card').click()
  await page.waitForFunction(() => window.watching.size === 0)
  await page.getByText('Toggle lazy card').click()
  await page.waitForFunction(() => window.watching.size === 1)
  await page.getByRole('link', { name: 'Activity' }).click()
  await page.getByText('Server activity').waitFor()
  await page.waitForFunction(() => window.watching.size === 0)
  assert.equal(requests.length, 1)
})
