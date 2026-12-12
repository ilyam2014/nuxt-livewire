import { definePlugin } from 'nitro'
import { useNitroHooks } from 'nitro/app'
import { useKV } from 'nitro/kv'

// The playground owns its KV mounts, including the optional Redis connection.
export default definePlugin(() => {
  useNitroHooks().hook('close', () => useKV().dispose())
})
