import type { Storage } from 'unstorage'
import type { Snapshot } from './snapshots.js'

export interface SnapshotOptions {
  storage: 'memory' | 'nitro'
  mount: string
  ttl: number
  maxEntries: number
  lockTtl: number
  sessionTtl: number
}

export const snapshotDefaults: SnapshotOptions = {
  storage: 'memory', mount: 'livewire', ttl: 1800, maxEntries: 1024, lockTtl: 60, sessionTtl: 7200,
}

export function validateSnapshotOptions(options: SnapshotOptions) {
  if (!['memory', 'nitro'].includes(options.storage)) throw new Error('livewire.storage must be memory or nitro')
  if (!/^[\w-]+$/.test(options.mount)) throw new Error('livewire.mount must be a named Nitro KV mount')
  for (const key of ['ttl', 'maxEntries', 'lockTtl', 'sessionTtl'] as const) {
    if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw new Error(`livewire.${key} must be a positive integer`)
  }
}

interface Instance {
  route: string
  snapshot: Snapshot
}

type Stored<T> = T & { expiresAt: number }
export type SessionValues = Record<string, string>
interface SessionRecord { values: SessionValues }

export interface SessionStorage {
  create(id: string): Promise<void>
  /** Refresh an existing session, applying only the changed fields under the lock. */
  patch(id: string, changes?: SessionValues): Promise<SessionValues | 'busy' | undefined>
}

export interface SnapshotStorage {
  create(id: string, instance: Instance): Promise<void>
  /** Parallel handlers read first and explicitly acquire the latest snapshot before rendering. */
  update<T extends { snapshot: Snapshot }>(id: string, action: (current: Instance,
    acquire: () => Promise<Snapshot | undefined>) => Promise<T>, parallel?: boolean): Promise<T | 'busy' | undefined>
}

interface Lock<T> {
  commit(value: Stored<T>): Promise<boolean>
  release(): Promise<void>
}

interface Backend<T> {
  read(id: string): Promise<Stored<T> | null>
  write(id: string, value: Stored<T>): Promise<void>
  remove(id: string): Promise<void>
  lock?(id: string): Promise<Lock<T> | undefined>
}

function records<T>(backend: Backend<T>, ttl: number, pending: Set<string>) {
  const withExpiry = (value: T) => ({ ...value, expiresAt: Date.now() + ttl * 1000 })
  return {
    create: (id: string, value: T) => backend.write(id, withExpiry(value)),
    async update<R>(id: string, action: (current: T, acquire: () => Promise<T | undefined>) => Promise<{ value: T, result: R }>,
      parallel = false, wait = parallel): Promise<R | 'busy' | undefined> {
      let held = false
      let lock: Lock<T> | undefined
      async function acquire() {
        if (held) throw new Error('Storage lock already acquired')
        const deadline = Date.now() + 5000
        do {
          if (!pending.has(id)) {
            pending.add(id)
            held = true
            if (!backend.lock || (lock = await backend.lock(id))) break
            pending.delete(id)
            held = false
          }
          if (!wait || Date.now() >= deadline) return
          await new Promise(resolve => setTimeout(resolve, 10))
        } while (true)
        const latest = await backend.read(id)
        if (latest && latest.expiresAt > Date.now()) return latest
        if (latest && !lock) await backend.remove(id)
      }
      try {
        const current = parallel ? await backend.read(id) : await acquire()
        if (!parallel && !held) return 'busy'
        if (!current || current.expiresAt <= Date.now()) return
        const { value, result } = await action(current, acquire)
        if (!held) return 'busy'
        const next = withExpiry(value)
        if (lock) {
          if (!await lock.commit(next)) return 'busy'
        } else {
          await backend.write(id, next)
        }
        return result
      } finally {
        if (held) pending.delete(id)
        await lock?.release()
      }
    },
  }
}

function memoryBackend<T>(maxEntries: number, pending: Set<string>): Backend<T> {
  const entries = new Map<string, Stored<T>>()
  return {
    async read(id) { return entries.get(id) ?? null },
    async remove(id) { entries.delete(id) },
    async write(id, value) {
      entries.delete(id)
      entries.set(id, value)
      const now = Date.now()
      for (const [key, entry] of entries) {
        if (entries.size <= maxEntries && entry.expiresAt > now) break
        if (!pending.has(key)) entries.delete(key)
      }
    },
  }
}

// Use the Redis client already owned by the Nitro mount. Both keys use the same cluster slot.
interface RedisClient {
  set(key: string, value: string, ex: 'EX', ttl: number, nx: 'NX'): Promise<string | null>
  eval(script: string, count: number, ...args: string[]): Promise<unknown>
}

async function redisLock<T>(client: RedisClient, key: string, options: SnapshotOptions): Promise<Lock<T> | undefined> {
  const lockKey = `${key}:lock`
  const token = crypto.randomUUID()
  if (!await client.set(lockKey, token, 'EX', options.lockTtl, 'NX')) return
  let committed = false
  return {
    async commit(value) {
      // A late worker must never overwrite a newer snapshot after losing its lease.
      committed = await client.eval(`
        if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
        redis.call('set', KEYS[2], ARGV[2], 'EX', ARGV[3])
        redis.call('del', KEYS[1])
        return 1
      `, 2, lockKey, key, token, JSON.stringify(value), String(options.ttl)) === 1
      return committed
    },
    async release() {
      if (!committed) await client.eval(`
        if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
        return 0
      `, 1, lockKey, token)
    },
  }
}

function nitroBackend<T>(kv: Storage, options: SnapshotOptions, namespace: string): Backend<T> {
  const { mount, ttl } = options
  const { driver, base } = kv.getMount(mount)
  if (base !== `${mount}:`) throw new Error(`Missing Nitro KV mount "${mount}" for nuxt-livewire`)
  const relative = (id: string) => `nuxt-livewire:${namespace}v1:{${id}}`
  const key = (id: string) => base + relative(id)
  const backend: Backend<T> = {
    read: id => kv.getItem<Stored<T>>(key(id)),
    write: (id, value) => kv.setItem(key(id), value, { ttl }),
    remove: id => kv.removeItem(key(id)),
  }
  if (driver.name === 'redis') {
    const getClient = driver.getInstance
    if (!getClient) throw new Error('Redis snapshot locking requires a Nitro Redis driver with getInstance()')
    // Match unstorage's redis driver: the mount name is removed before the driver applies base.
    const prefix = String(driver.options?.base ?? '').replace(/:$/, '').replace(/[/\\]/g, ':').replace(/^:|:$/g, '')
    backend.lock = async id => redisLock(await getClient(), [prefix, relative(id)].filter(Boolean).join(':'), options)
  }
  return backend
}

function createRecords<T>(options: SnapshotOptions, kv?: Storage, prefix = '') {
  const pending = new Set<string>()
  const backend = kv ? nitroBackend<T>(kv, options, prefix) : memoryBackend<T>(options.maxEntries, pending)
  return records(backend, options.ttl, pending)
}

function snapshots(options: SnapshotOptions, kv?: Storage): SnapshotStorage {
  const store = createRecords<Instance>(options, kv)
  return {
    create: store.create,
    update: (id, action, parallel) => store.update(id, async (current, acquire) => {
      const result = await action(current, async () => (await acquire())?.snapshot)
      return { result, value: { route: current.route, snapshot: result.snapshot } }
    }, parallel),
  }
}

export function memorySnapshotStorage(options: SnapshotOptions) {
  return snapshots(options)
}

export function nitroSnapshotStorage(kv: Storage, options: SnapshotOptions) {
  return snapshots(options, kv)
}

export function sessionStorage(options: SnapshotOptions, kv?: Storage): SessionStorage {
  const store = createRecords<SessionRecord>({ ...options, ttl: options.sessionTtl }, kv, 'session:')
  return {
    create: id => store.create(id, { values: {} }),
    patch: (id, changes) => store.update(id, async current => {
      const values = { ...current.values, ...changes }
      return { value: { values }, result: values }
    }, false, true),
  }
}
