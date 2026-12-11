import { addImports, addPlugin, addServerHandler, addTypeTemplate, addVitePlugin, createResolver, defineNuxtModule } from '@nuxt/kit'
import { serverEventPlugin } from './server-event-transform.ts'

export default defineNuxtModule({
  meta: { name: 'nuxt-livewire' },
  setup(_options, nuxt) {
    const { resolve } = createResolver(import.meta.url)

    addImports([
      { name: 'useModuleMessage', from: resolve('./runtime/composables/useModuleMessage') },
      { name: 'state', from: resolve('./runtime/composables/state') },
    ])

    nuxt.options.alias['#server-action-runtime'] = resolve('./runtime/server/actions.ts')
    nuxt.options.alias['#server-action-model'] = resolve('./runtime/form-model.client.ts')
    const components = new Map<string, string>()
    nuxt.hook('components:extend', (entries) => {
      components.clear()
      for (const entry of entries) {
        if (entry.mode === 'server' && entry.filePath.endsWith('.server.vue')) {
          components.set(entry.pascalName, entry.filePath.replaceAll('\\', '/'))
        }
      }
    })
    addVitePlugin(serverEventPlugin(components))
    addTypeTemplate({
      filename: 'types/server-action-state.d.ts',
      getContents: () => [
        'import "vue"',
        'declare global { const $state: Record<string, any> }',
        'declare module "vue" { interface ComponentCustomProperties { $state: Record<string, any> } }',
        '',
      ].join('\n'),
    })
    addTypeTemplate({
      filename: 'types/server-action-clients.d.ts',
      src: resolve('./runtime/client-modules.d.ts'),
    })
    addPlugin({ src: resolve('./runtime/server-actions.client.ts'), mode: 'client' })
    addServerHandler({
      route: '/api/_server-action',
      method: 'post',
      handler: { nitro3: resolve('./runtime/server/action-handler.ts') },
    })
  },
})
