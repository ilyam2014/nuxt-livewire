import assert from 'node:assert/strict'
import test from 'node:test'
import { createStorage } from 'unstorage'
import memory from 'unstorage/drivers/memory'
import redis from 'unstorage/drivers/redis'
import {
  memorySnapshotStorage, nitroSnapshotStorage, sessionStorage, snapshotDefaults, validateSnapshotOptions,
} from '../src/runtime/server/snapshot-storage.ts'

const initial = {
  route: '/__nuxt_island/Counter_test.json',
  snapshot: { values: '[1]', actions: ['increment'], clientKeys: [], liveKeys: [] },
}

async function increment({ snapshot }) {
  const [count] = JSON.parse(snapshot.values)
  return { snapshot: { ...snapshot, values: JSON.stringify([count + 1]) } }
}

function mounted(driver) {
  const kv = createStorage()
  kv.mount('livewire', driver)
  return kv
}

for (const name of ['memory', 'nitro']) {
  const create = t => {
    if (name === 'memory') return memorySnapshotStorage(snapshotDefaults)
    const kv = mounted(memory())
    t.after(() => kv.dispose())
    return nitroSnapshotStorage(kv, snapshotDefaults)
  }

  test(`${name}: sessions merge changes under a lock and have a separate sliding expiration`, async t => {
    const kv = name === 'nitro' ? mounted(memory()) : undefined
    if (kv) t.after(() => kv.dispose())
    let time = Date.now()
    t.mock.method(Date, 'now', () => time)
    const sessions = sessionStorage({ ...snapshotDefaults, ttl: 1, sessionTtl: 10 }, kv)
    await sessions.create('a')
    await Promise.all([sessions.patch('a', { first: '1' }), sessions.patch('a', { second: '2' })])
    time += 9000
    assert.deepEqual(await sessions.patch('a'), { first: '1', second: '2' })
    time += 9000
    assert.deepEqual(await sessions.patch('a', { first: '3' }), { first: '3', second: '2' })
    time += 10000
    assert.equal(await sessions.patch('a', { first: '4' }), undefined)
  })

  test(`${name}: successful updates refresh TTL and expired data is never applied`, async t => {
    let time = Date.now()
    t.mock.method(Date, 'now', () => time)
    const store = create(t)
    await store.create('a', initial)
    time += 29 * 60_000
    assert.equal((await store.update('a', increment)).snapshot.values, '[2]')
    time += 29 * 60_000
    assert.equal((await store.update('a', increment)).snapshot.values, '[3]')
    time += 30 * 60_000
    assert.equal(await store.update('a', assert.fail), undefined)
    assert.equal(await store.update('missing', assert.fail), undefined)
  })

  test(`${name}: overlapping requests conflict, failed actions release the lock without saving`, async t => {
    const store = create(t)
    await store.create('a', initial)
    await store.create('b', initial)
    await assert.rejects(store.update('a', async () => {
      assert.equal(await store.update('a', assert.fail), 'busy')
      assert.equal((await store.update('b', increment)).snapshot.values, '[2]')
      throw new Error('failed action')
    }), /failed action/)
    assert.equal((await store.update('a', increment)).snapshot.values, '[2]')
  })
}

test('memory evicts least recently saved entries and skips active actions', async () => {
  const store = memorySnapshotStorage({ ...snapshotDefaults, maxEntries: 2 })
  await store.create('a', initial)
  await store.create('b', initial)
  await store.update('a', async current => {
    await store.create('c', initial)
    assert.equal(await store.update('b', assert.fail), undefined)
    return increment(current)
  })
  await store.create('d', initial)
  assert.equal(await store.update('c', assert.fail), undefined)
  assert.equal((await store.update('a', increment)).snapshot.values, '[3]')
})

test('invalid settings and missing mounts fail instead of silently using local storage', () => {
  for (const invalid of [{ ttl: 0 }, { sessionTtl: 0 }, { lockTtl: -1 }, { maxEntries: 1.5 }, { storage: 'unknown' }, { mount: '../other' }]) {
    assert.throws(() => validateSnapshotOptions({ ...snapshotDefaults, ...invalid }), /livewire\./)
  }
  assert.throws(() => nitroSnapshotStorage(createStorage(), snapshotDefaults), /Missing Nitro KV mount/)
})

if (process.env.LIVEWIRE_TEST_REDIS_URL) {
  test('Redis shares state, enforces TTL and rejects stale writes across workers', async t => {
    const base = 'test:' + crypto.randomUUID()
    const id = crypto.randomUUID()
    const key = base + ':nuxt-livewire:v1:{' + id + '}'
    const lock = key + ':lock'
    const options = { base, url: process.env.LIVEWIRE_TEST_REDIS_URL, retryStrategy: () => null }
    const first = mounted(redis(options))
    const second = mounted(redis(options))
    const client = await first.getMount('livewire').driver.getInstance()
    t.after(async () => {
      try { await client.del(key, lock) }
      finally { await Promise.all([first.dispose(), second.dispose()]) }
    })
    const sessions = sessionStorage(snapshotDefaults, first)
    const otherSessions = sessionStorage(snapshotDefaults, second)
    await sessions.create(id)
    await Promise.all([sessions.patch(id, { a: '1' }), otherSessions.patch(id, { b: '2' })])
    assert.deepEqual(await sessions.patch(id), { a: '1', b: '2' })
    await client.del(base + ':nuxt-livewire:session:v1:{' + id + '}')
    const a = nitroSnapshotStorage(first, snapshotDefaults)
    const b = nitroSnapshotStorage(second, snapshotDefaults)
    await a.create(id, initial)
    assert.ok(await client.ttl(key) > 0)
    await assert.rejects(b.update(id, async () => { throw new Error('rollback') }), /rollback/)
    assert.equal(await client.exists(lock), 0)
    const stale = await a.update(id, async current => {
      assert.equal(await b.update(id, assert.fail), 'busy')
      // Simulate lease expiry while the first action is still running.
      await client.del(lock)
      assert.equal((await b.update(id, increment)).snapshot.values, '[2]')
      await client.set(lock, 'new-owner', 'EX', 10)
      return { snapshot: current.snapshot }
    })
    assert.equal(stale, 'busy')
    assert.equal(await client.get(lock), 'new-owner')
    assert.equal(JSON.parse(await client.get(key)).snapshot.values, '[2]')
    assert.ok(await client.ttl(key) > 0)
  })
}
