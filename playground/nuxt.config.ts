import { createResolver } from '@nuxt/kit'

const { resolve } = createResolver(import.meta.url)
const modulePath = resolve('../src/module.ts')
const moduleFiles = [
  modulePath,
  resolve('../src/server-event-transform.ts'),
  resolve('../src/component-script.ts'),
  resolve('../src/state-mutations.ts'),
  resolve('../src/event-template.ts'),
]

export default defineNuxtConfig({
  modules: [
    modulePath,
    (_options, nuxt) => {
      if (!nuxt.options.dev) return

      nuxt.hook('builder:watch', (_event, path) => {
        if (moduleFiles.includes(resolve(nuxt.options.srcDir, path))) {
          // Node caches the module, so running setup again requires a fresh process.
          return nuxt.callHook('restart', { hard: true })
        }
      })
    },
  ],
  watch: moduleFiles,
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
