import type { Storage } from 'unstorage'
import type { Snapshot } from './snapshots.js'

export interface SnapshotOptions {
  storage: 'memory' | 'nitro'
  mount: string
  ttl: number
  maxEntries: number
  lockTtl: number
}

export const snapshotDefaults: SnapshotOptions = {
  storage: 'memory', mount: 'livewire', ttl: 1800, maxEntries: 1024, lockTtl: 60,
}

export function validateSnapshotOptions(options: SnapshotOptions) {
  if (!['memory', 'nitro'].includes(options.storage)) throw new Error('livewire.storage must be memory or nitro')
  if (!/^[\w-]+$/.test(options.mount)) throw new Error('livewire.mount must be a named Nitro KV mount')
  for (const key of ['ttl', 'maxEntries', 'lockTtl'] as const) {
    if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw new Error(`livewire.${key} must be a positive integer`)
  }
}

interface Instance {
  route: string
  snapshot: Snapshot
}

interface StoredInstance extends Instance {
  expiresAt: number
}

export interface SnapshotStorage {
  create(id: string, instance: Instance): Promise<void>
  /** Parallel handlers read first and explicitly acquire the latest snapshot before rendering. */
  update<T extends { snapshot: Snapshot }>(id: string, action: (current: Instance,
    acquire: () => Promise<Snapshot | undefined>) => Promise<T>, parallel?: boolean): Promise<T | 'busy' | undefined>
}

interface Lock {
  commit(value: StoredInstance): Promise<boolean>
  release(): Promise<void>
}

interface Backend {
  read(id: string): Promise<StoredInstance | null>
  write(id: string, value: StoredInstance): Promise<void>
  remove(id: string): Promise<void>
  lock?(id: string): Promise<Lock | undefined>
}

function storage(backend: Backend, ttl: number, pending: Set<string>): SnapshotStorage {
  const withExpiry = (value: Instance) => ({ ...value, expiresAt: Date.now() + ttl * 1000 })
  return {
    create: (id, value) => backend.write(id, withExpiry(value)),
    async update(id, action, parallel = false) {
      let held = false
      let lock: Lock | undefined
      async function acquire() {
        if (held) throw new Error('Snapshot lock already acquired')
        const deadline = Date.now() + 5000
        do {
          if (!pending.has(id)) {
            pending.add(id)
            held = true
            if (!backend.lock || (lock = await backend.lock(id))) break
            pending.delete(id)
            held = false
          }
          if (!parallel || Date.now() >= deadline) return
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
        const result = await action(current, async () => (await acquire())?.snapshot)
        if (!held) return 'busy'
        const next = withExpiry({ route: current.route, snapshot: result.snapshot })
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

export function memorySnapshotStorage({ ttl, maxEntries }: SnapshotOptions): SnapshotStorage {
  const entries = new Map<string, StoredInstance>()
  const pending = new Set<string>()
  return storage({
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
  }, ttl, pending)
}

// Use the Redis client already owned by the Nitro mount. Both keys use the same cluster slot.
interface RedisClient {
  set(key: string, value: string, ex: 'EX', ttl: number, nx: 'NX'): Promise<string | null>
  eval(script: string, count: number, ...args: string[]): Promise<unknown>
}

async function redisLock(client: RedisClient, key: string, options: SnapshotOptions): Promise<Lock | undefined> {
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

export function nitroSnapshotStorage(kv: Storage, options: SnapshotOptions): SnapshotStorage {
  const { mount, ttl } = options
  const { driver, base } = kv.getMount(mount)
  if (base !== `${mount}:`) throw new Error(`Missing Nitro KV mount "${mount}" for nuxt-livewire`)
  const relative = (id: string) => `nuxt-livewire:v1:{${id}}`
  const key = (id: string) => base + relative(id)
  const backend: Backend = {
    read: id => kv.getItem<StoredInstance>(key(id)),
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
  return storage(backend, ttl, new Set())
}
