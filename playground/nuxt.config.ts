import { createResolver, useNuxt } from '@nuxt/kit'

const { resolve } = createResolver(import.meta.url)
const moduleFiles = [
  resolve('../src/module.ts'),
  resolve('../src/server-event-transform.ts'),
  resolve('../src/component-script.ts'),
  resolve('../src/event-template.ts'),
]

export default defineNuxtConfig({
  modules: ['../src/module.ts'],
  livewire: { storage: process.env.LIVEWIRE_TEST_REDIS_URL ? 'nitro' : 'memory' },
  nitro: {
    kv: {
      livewire: process.env.LIVEWIRE_TEST_REDIS_URL
        ? { driver: 'redis', url: process.env.LIVEWIRE_TEST_REDIS_URL, base: 'playground' }
        : { driver: 'memory' },
    },
  },
  runtimeConfig: {
    playgroundDatabasePath: resolve('./.data/playground.sqlite'),
  },
  watch: moduleFiles,
  hooks: {
    'builder:watch'(_event, path) {
      const nuxt = useNuxt()
      if (moduleFiles.includes(resolve(nuxt.options.srcDir, path))) {
        // Restart before Nuxt's default reload can reuse the cached module.
        return nuxt.callHook('restart', { hard: true })
      }
    },
  },
  app: {
    head: {
      title: 'nuxt-livewire playground',
      meta: [{ name: 'description', content: 'Local playground for nuxt-livewire' }],
    },
  },
  compatibilityDate: '2026-12-11',
  devtools: { enabled: false },
  telemetry: false,
})
