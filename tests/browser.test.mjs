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
