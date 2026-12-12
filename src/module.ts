import { isBuiltin } from 'node:module'
import { dirname, isAbsolute, relative, resolve as resolvePath, sep } from 'node:path'
import { addComponent, addImports, addPlugin, addServerHandler, addTypeTemplate, addVitePlugin, createResolver, defineNuxtModule, resolveAlias } from '@nuxt/kit'
import { manifestId, serverEventPlugin } from './server-event-transform.ts'
import { effectNames, lifecycleNames } from './component-script.ts'
import { snapshotDefaults, validateSnapshotOptions } from './runtime/server/snapshot-storage.ts'
import type { SnapshotOptions } from './runtime/server/snapshot-storage.js'

export type ModuleOptions = Partial<SnapshotOptions>

export default defineNuxtModule<ModuleOptions>({
  meta: { name: 'nuxt-livewire', configKey: 'livewire' },
  defaults: snapshotDefaults,
  setup(options, nuxt) {
    const config = { ...snapshotDefaults, ...options }
    validateSnapshotOptions(config)
    nuxt.options.runtimeConfig.livewire = config
    const { resolve } = createResolver(import.meta.url)
    const runtimeDir = resolve('../src/runtime')

    addComponent({ name: 'LivewireLoad', filePath: resolve(runtimeDir, 'LivewireLoad.vue') })
    addImports([
      { name: 'state', from: resolve(runtimeDir, 'composables/state') },
      { name: 'lockedState', from: resolve(runtimeDir, 'composables/state') },
      { name: 'sessionState', from: resolve(runtimeDir, 'composables/state') },
      { name: 'urlState', from: resolve(runtimeDir, 'composables/url-state') },
      { name: 'paginate', from: resolve(runtimeDir, 'composables/paginate') },
      { name: 'upload', from: resolve(runtimeDir, 'composables/upload') },
    ])

    nuxt.options.alias['#server-action-runtime'] = resolve(runtimeDir, 'server/actions.ts')
    nuxt.options.alias['#server-action-model'] = resolve(runtimeDir, 'form-model.client.ts')
    nuxt.options.alias['#server-action-pagination'] = resolve(runtimeDir, 'composables/paginate.ts')
    const components = new Map<string, string>()
    const clientComponents = new Map<string, string>()
    nuxt.hook('components:extend', (entries) => {
      components.clear()
      clientComponents.clear()
      for (const entry of entries) {
        const path = entry.filePath.replaceAll('\\', '/')
        if (entry.mode === 'server' && entry.filePath.endsWith('.server.vue')) {
          components.set(entry.pascalName, path)
        } else if (entry.mode !== 'server' && path.endsWith('.vue') && (!entry.export || entry.export === 'default') &&
          (entry.mode === 'all' || !clientComponents.has(entry.pascalName))) {
          clientComponents.set(entry.pascalName, path)
        }
      }
    })
    function getServerPages() {
      const serverPages = new Map<string, string>()
      const pages = [...(nuxt.apps.default?.pages ?? [])]
      for (const page of pages) {
        if (page.children) pages.push(...page.children)
        if (page.mode === 'server' && page.name && page.file?.endsWith('.server.vue')) {
          serverPages.set(`page_${page.name}`, page.file.replaceAll('\\', '/'))
        }
      }
      return serverPages
    }
    function isServerImport(specifier: string, importer: string) {
      if (isBuiltin(specifier) || specifier.startsWith('#server/') || specifier === 'nuxt/server' || /^nitro(?:\/|$)/.test(specifier)) return true

      const path = resolveAlias(specifier, nuxt.options.alias)
      if (/\.server(?:\.[^/]+)?$/.test(path)) return true
      if (!path.startsWith('.') && !isAbsolute(path)) return false

      const serverDir = resolvePath(nuxt.options.rootDir, nuxt.options.serverDir || 'server')
      const fromServerDir = relative(serverDir, resolvePath(dirname(importer), path))
      return !isAbsolute(fromServerDir) && fromServerDir !== '..' && !fromServerDir.startsWith(`..${sep}`)
    }
    addVitePlugin(serverEventPlugin(components, getServerPages, clientComponents, isServerImport))
    nuxt.hook('vite:serverCreated', (server, { isClient }) => {
      const client = server.environments.client
      if (!isClient || !client) return

      const readSources = () => JSON.stringify([...components, ...getServerPages()])
      let sources = readSources()
      nuxt.hook('app:templatesGenerated', () => {
        const next = readSources()
        if (next === sources) return
        sources = next

        const manifest = client.moduleGraph.getModuleById(manifestId)
        if (!manifest) return
        client.moduleGraph.invalidateModule(manifest)
        client.hot.send({ type: 'full-reload' })
      })
    })
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.vueCompilerOptions ||= {}
      tsConfig.vueCompilerOptions.plugins ||= []
      tsConfig.vueCompilerOptions.plugins.push(resolve(runtimeDir, 'directives-volar.cjs'))
    })
    addTypeTemplate({
      filename: 'types/server-action-state.d.ts',
      getContents: () => [
        'import "vue"',
        `import type { RequestState, ValidationErrors } from ${JSON.stringify(resolve(runtimeDir, 'action-state'))}`,
        `import type { validate } from ${JSON.stringify(resolve(runtimeDir, 'server/validation'))}`,
        `import type { createLifecycle } from ${JSON.stringify(resolve(runtimeDir, 'server/lifecycle'))}`,
        `import type { createActionEffects } from ${JSON.stringify(resolve(runtimeDir, 'server/effects'))}`,
        ...effectNames.map(name => `declare global { const ${name}: ReturnType<typeof createActionEffects>['api']['${name}'] }`),
        ...lifecycleNames.map(name => `declare global { const ${name}: ReturnType<typeof createLifecycle>['api']['${name}'] }`),
        'declare global { function action<T extends (...args: any[]) => unknown>(handler: T, options?: { render?: boolean; parallel?: boolean }): T }',
        'declare global { const $refs: Record<string, any> }',
        'declare global { const $state: Record<string, any> }',
        'declare global { const $request: Readonly<RequestState>; const $errors: Readonly<ValidationErrors>; const $validate: typeof validate }',
        'declare global { function js<Args extends unknown[]>(callback: (...args: Args) => unknown, ...args: Args): void }',
        'declare module "vue" { interface ComponentCustomProperties { $refs: Record<string, any>; $state: Record<string, any>; $request: Readonly<RequestState>; $errors: Readonly<ValidationErrors> } }',
        '',
      ].join('\n'),
    })
    addTypeTemplate({
      filename: 'types/server-action-clients.d.ts',
      src: resolve(runtimeDir, 'client-modules.d.ts'),
    })
    addPlugin({ src: resolve(runtimeDir, 'server-actions.client.ts'), mode: 'client' })
    addServerHandler({ middleware: true, handler: { nitro3: resolve(runtimeDir, 'server/session-middleware.ts') } })
    addServerHandler({
      route: '/api/_server-action',
      method: 'post',
      handler: { nitro3: resolve(runtimeDir, 'server/action-handler.ts') },
    })
  },
})
