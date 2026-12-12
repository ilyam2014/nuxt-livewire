import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mountServerComponent } from 'nuxt-livewire/testing'

process.env.NUXT_PLAYGROUND_DATABASE_PATH = ':memory:'

if (process.env.LIVEWIRE_TEST_REDIS_URL) {
  after(async () => {
    const { useNitroHooks } = await import('../playground/.output/server/index.mjs')
    await useNitroHooks().callHook('close')
  })
}

function mount(name, options) {
  return mountServerComponent(name, { rootDir: 'playground', ...options })
}

test('independent instances keep private state between actions without exposing it for writes', async () => {
  const [first, second] = await Promise.all([mount('ModuleDemo'), mount('ModuleDemo')])
  first.assertState('count', 1).assertSee('Server count: 1')
  assert.throws(() => first.set('count', 12), /not writable/)
  await Promise.all([first.call('increment'), second.call('increment')])
  await first.call('increment')
  first.assertState('count', 3).assertSee('Server count: 3').assertDontSee('Server count: 1')
  second.assertState('count', 2)
  assert.throws(() => second.assertState('missing', undefined), /Unknown state path/)
})

test('props and server-rendered text support static islands, escaped HTML and Unicode', async () => {
  const summary = await mount('ModuleSummary', { props: { submittedEntry: '<тест> & 2', entryCount: 7 } })
  summary.assertSee('Entries seen by server: 7').assertSee('Submitted entry <тест> & 2')
  assert.match(summary.html, /&lt;тест&gt;/)
  assert.throws(() => summary.assertSee('data-island-uid'), /Expected ModuleSummary/)
})

test('live sync leaves other drafts pending until an explicit action', async () => {
  const demo = await mount('ModuleDemo')
  demo.set('entry', 'later').set('test.0.value', 'edited').assertState('entry', '')
  await demo.sync('liveNote', 'now')
  demo.assertState('liveNote', 'now').assertSee('Server note: now')
    .assertState('test.0.value', 'a').assertState('entry', '')
  await demo.call('increment')
  demo.assertState('test.0.value', 'edited').assertState('test.1.value', 'b')
    .assertState('entry', 'later').assertSee('Submitted entry later')
})

test('new edits made in flight survive the preceding response', async () => {
  const demo = await mount('ModuleDemo')
  const pending = demo.set('entry', 'submitted').call('increment')
  demo.set('entry', 'new draft')
  await pending
  demo.assertState('entry', 'submitted')
  await demo.call('increment')
  demo.assertState('entry', 'new draft')
})

test('validation failure keeps the last server value and a retry emits the normalized payload', async () => {
  const page = await mount('page_activity', { url: '/activity' })
  page.assertState('message', 'Hello').assertState('updates', 0)
  await page.set('message', '  ').call('publish')
  page.assertStatus(422).assertHasErrors('message').assertSee('Enter a message.')
    .assertState('message', 'Hello').assertNotDispatched('message-published')
  await page.set('message', '  Привет  ').call('publish')
  page.assertStatus(200).assertHasNoErrors().assertState('updates', 2)
    .assertState('previous', 'Hello').assertDispatched('message-published', 'Привет')
  await page.call('tick')
  page.assertState('ticks', 1).assertNotDispatched('message-published')
})

test('incoming events call registered listeners and unknown actions fail explicitly', async () => {
  const summary = await mount('ActivitySummary')
  await summary.dispatch('message-published', 'hello')
  summary.assertState('received', 1).assertState('last', 'hello').assertSee('Last message: hello')
  await assert.rejects(summary.dispatch('unknown'), /HTTP 404/)
  await assert.rejects(summary.call('unknown'), /HTTP 404/)
  await summary.dispatch('message-published', 'second')
  summary.assertState('received', 2)
})

test('URL state is initialized from the route and restored from the action snapshot', async () => {
  const page = await mount('page_data', { url: '/data?page=4&q=Alice' })
  page.assertState('page', 4).assertState('search', 'Alice')
  await page.set('search', 'Bob').call('filterUsers')
  page.assertState('search', 'Bob').assertState('page', 1)
  await page.call('previousPage')
  page.assertState('search', 'Bob').assertState('page', 1)
})

test('a nested form updates SQLite only after validation succeeds', async () => {
  const users = await mount('page_index', { url: '/' })
  users.assertSee('No users yet.')
  await users.call('addUser')
  await users.call('editUser', 1)
  users.assertState('editingUserId', 1)
  const original = users.get('editForm.name')
  await users.set('editForm.name', '  Ирина  ').set('editForm.email', 'invalid').call('saveUser')
  users.assertHasErrors('email').assertState('editingUserId', 1)
  const other = await mount('page_index', { url: '/' })
  other.assertSee(original).assertDontSee('Ирина')
  await users.set('editForm.email', 'irina@example.test').call('saveUser')
  users.assertHasNoErrors().assertState('editingUserId', null).assertSee('Ирина · irina@example.test')
  await other.call('editUser', 1)
  other.assertState('editForm', { name: 'Ирина', email: 'irina@example.test' })
  await users.call('removeUser', 1)
  users.assertSee('No users yet.')
})

test('multipart uploads run server validation and clear submitted files after success', async () => {
  const form = await mount('FileUploadExample')
  await form.call('submitFiles')
  form.assertStatus(422).assertHasErrors('attachments')
  await form.attach('attachments', new File(['abc'], 'a.txt'), new File(['test'], 'b.txt')).call('submitFiles')
  form.assertHasNoErrors().assertState('receipt.0.bytes', 3).assertState('receipt.1.name', 'b.txt')
    .assertSee('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  await form.call('submitFiles')
  form.assertHasErrors('attachments')
})

test('renderless actions persist state and events without running rendering hooks', async () => {
  const page = await mount('page_actions', { url: '/actions' })
  const before = page.html
  await page.call('track')
  page.assertRenderless().assertState('renders', 1).assertState('clicks', 1).assertDispatched('tracked', 1)
  assert.equal(page.html, before)
  await page.set('note', 'later').call('logView')
  page.assertRenderless().assertDispatched('viewed').assertState('note', '')
  await page.call('initialize', 2)
  page.assertSee('Clicks: 1').assertState('renders', 2).assertState('note', 'later')
})

test('parallel actions merge independent changes before rendering and reject competing writes', async () => {
  const page = await mount('page_actions', { url: '/actions' })
  await Promise.all([page.call('save'), page.call('preview')])
  page.assertState('saves', 1).assertState('previews', 1).assertSee('Saves: 1 · Previews: 1')
  const results = await Promise.allSettled([page.call('save'), page.call('save')])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(String(results.find(r => r.status === 'rejected')?.reason), /HTTP 409/)
  await page.call('initialize', 1)
  page.assertState('saves', 2)
})

test('delayed children only render their placeholders on the server', async () => {
  const page = await mount('page_loading', { url: '/loading' })
  for (const step of ['mount', 'refresh']) {
    if (step === 'refresh') await page.call(step)
    page.assertSee('Waiting for visibility').assertSee('Loading summary')
      .assertDontSee('Count:').assertDontSee('Deferred card 1').assertDontSee('Lazy card')
    assert.doesNotMatch(page.html, /data-server-component="LoadCard"/)
  }
})

test('locked fields remain readable and server actions can change them', async () => {
  const page = await mount('page_session', { url: '/session' })
  page.assertState('recordId', 41).assertState('account.role', 'reader')
  for (const key of ['recordId', 'account', 'account.role', 'saves']) {
    assert.throws(() => page.set(key, 123), /not writable/)
  }
  await page.call('save')
  page.assertState('recordId', 42).assertState('account.role', 'editor').assertState('saves', 1)
})

test('session fields survive remounts, live updates and renderless actions, with isolated cookie jars', async () => {
  const cookies = new Map()
  const page = await mount('page_session', { url: '/session', cookies })
  const id = cookies.get('nuxt-livewire-session')
  assert.ok(id)
  assert.ok(!page.html.includes(id))
  await page.set('note', 'private preference').call('save')
  await page.sync('compact', true)
  await page.call('increment')
  page.assertRenderless().assertState('saves', 2)
  const another = await mount('page_preferences', { url: '/preferences', cookies })
  another.assertSee('Note: private preference').assertState('saves', 2)
  const fresh = await mount('page_session', { url: '/session', cookies })
  fresh.assertState('saves', 2).assertState('compact', true).assertState('recordId', 41).assertState('localCount', 0)
  const other = await mount('page_preferences', { url: '/preferences' })
  other.assertState('note', '').assertState('saves', 0)
  await fresh.call('reset')
  const cleared = await mount('page_preferences', { url: '/preferences', cookies })
  cleared.assertState('saves', 0).assertState('note', '')
  cookies.clear()
  await assert.rejects(page.call('save'), /HTTP 403/)
})

test('unknown session cookies are replaced with a fresh server-generated identity', async () => {
  const unknown = crypto.randomUUID()
  const cookies = new Map([['nuxt-livewire-session', unknown]])
  const page = await mount('page_session', { url: '/session', cookies })
  assert.notEqual(cookies.get('nuxt-livewire-session'), unknown)
  await page.call('save')
  page.assertState('saves', 1)
})

test('validation failure leaves session values at the last successful save', async () => {
  const cookies = new Map()
  const page = await mount('page_session', { url: '/session', cookies })
  await page.set('note', 'original').call('save')
  await page.set('note', 'x'.repeat(81)).call('save')
  page.assertStatus(422).assertHasErrors('note').assertState('note', 'original')
  const other = await mount('page_preferences', { url: '/preferences', cookies })
  other.assertState('note', 'original').assertState('saves', 1)
  await page.set('note', 'corrected').call('save')
  const fresh = await mount('page_preferences', { url: '/preferences', cookies })
  fresh.assertState('note', 'corrected').assertState('saves', 2)
})

test('defineModel handles initial props, server writes and later actions on the same snapshot', async () => {
  const editor = await mount('LineEditor', { props: { modelValue: 4, title: 'Ruler' } })
  editor.assertState('quantity', 4).assertState('title', 'Ruler')
  await editor.set('title', 'Pencil').call('add')
  editor.assertState('quantity', 5).assertState('title', 'Pencil')
  await editor.call('add')
  editor.assertState('quantity', 6).assertState('title', 'Pencil').assertState('clicks', 2)
})

test('redirects and file downloads are scoped to one successful action', async () => {
  const page = await mount('page_model', { url: '/model' })
  await page.set('order.title', 'Тетрадь').call('exportOrder')
  page.assertFileDownloaded('order.json', '{"title":"Тетрадь","units":2}', 'application/json')
  await page.call('exportBytes')
  page.assertRenderless().assertFileDownloaded('sample.bin', new Uint8Array([0, 1, 128, 255]), 'application/octet-stream')
  await page.set('order.title', '  ').call('checkout')
  page.assertStatus(422).assertHasErrors('title')
  assert.equal(page.redirect, undefined)
  assert.equal(page.download, undefined)
  await page.set('order.title', 'Valid').call('checkout')
  page.assertRedirect('/actions?source=order')
  assert.equal(page.redirect.replace, true)
  await page.call('save')
  assert.equal(page.redirect, undefined)
  assert.throws(() => page.assertRedirect(), /redirect/)
  assert.throws(() => page.assertFileDownloaded('wrong'), /download/)
})

test('streamed actions report intermediate chunks, final state and validation in the testing API', async () => {
  const example = await mount('StreamExample', { props: { title: 'Preview' } })
  await example.set('message', 'Привет').call('generate')
  example.assertStreamed('answer', ['', 'You wrote: ', 'Привет', '\n', 'Received ✓'])
    .assertStreamed('progress', ['Starting', '1 / 4', '2 / 4', '3 / 4', '4 / 4'])
    .assertStatus(200).assertState('runs', 1).assertSee('Completed: 1')
  assert.deepEqual(example.streams[0], { name: 'answer', content: '', replace: true })
  assert.throws(() => example.assertStreamed('missing'), /Expected/)
  await example.call('clear')
  example.assertRenderless().assertStreamed('answer', ['']).assertStreamed('progress', ['Ready'])
  await example.set('message', '  ').call('generate')
  example.assertStatus(422).assertHasErrors('message').assertState('runs', 1).assertStreamed('progress', ['Starting'])
})

test('an island skips sibling evaluation and shares its snapshot with the full component', async () => {
  const page = await mount('page_islands', { url: '/islands' })
  page.assertSee('Dashboard').assertSee('Table evaluated in this render: yes').assertSee('Ada')
  await page.callInIsland('statistics', 'refreshStats')
  page.assertIsland('statistics').assertSee('Visits: 101').assertState('visits', 101)
    .assertSee('Table evaluated in this render: no').assertDontSee('Dashboard').assertDontSee('Ada')
  assert.throws(() => page.assertIsland('users'), /Expected/)
  await assert.rejects(page.callInIsland('missing', 'refreshStats'), /HTTP 400/)
  await page.set('query', 'gra').callInIsland('users', 'sortUsers')
  page.assertIsland('users').assertSee('Grace').assertDontSee('Ada').assertDontSee('Statistics')
  await page.call('refreshStats')
  assert.equal(page.island, undefined)
  page.assertSee('Dashboard').assertSee('Visits: 102').assertSee('Table evaluated in this render: yes')
    .assertSee('Grace').assertDontSee('Ada')
})
