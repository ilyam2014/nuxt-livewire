import { readFile } from 'node:fs/promises'
import { camelize, capitalize } from 'vue'
import { MagicString, parse, type SFCTemplateBlock } from 'vue/compiler-sfc'
import { streamName } from './runtime/action-stream.ts'
import { analyzeComponentScript } from './component-script.ts'
import { automaticAction, bindingNames, compileChildTemplate, compileEventTemplate, compileListTemplate, modelStatePath } from './event-template.ts'

type TemplateNodes = NonNullable<SFCTemplateBlock['ast']>['children']
type TemplateNode = TemplateNodes[number]
type ElementNode = Extract<TemplateNode, { tag: string }>
type ElementProp = ElementNode['props'][number]

const modeledTags = new Set(['input', 'textarea', 'select'])
const modelProps = new Set(['type', 'value', 'multiple', 'true-value', 'false-value'])
const structuralDirectives = new Set(['if', 'else-if', 'else', 'for', 'once', 'memo'])
const rootAttributes = ' :data-server-state="__serverActions.id" :data-server-component="__serverActions.name" :data-server-island="__serverActions.island" :data-client-state="__serverActions.clientState" :data-server-errors="__serverActions.validationErrors" :data-server-query="__serverActions.queryState" :data-server-listeners="__serverActions.listenerNames" :data-server-parallel="__serverActions.parallelNames" :data-server-locked="__serverActions.lockedNames" :data-server-models="__serverActions.modelNames" :data-server-session="__serverActions.hasSession"'

function usesRequestContext(expression: string) {
  return /\$(?:request|errors)\b/.test(expression)
}

function templatePropName(prop: ElementProp) {
  if (prop.type === 6) return prop.name
  if (prop.name === 'bind' && prop.arg?.type === 4 && prop.arg.isStatic) return prop.arg.content
}

function escapeAttribute(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll("'", '&#39;')
}

function hasDirective(node: TemplateNode, ...names: string[]) {
  return 'tag' in node && node.props.some(prop => prop.type === 7 && names.includes(prop.name))
}

function hasNativeRows(node: TemplateNode): boolean {
  return !('tag' in node) || (!hasDirective(node, 'ignore') && (node.tagType === 0 || node.tagType === 3) && node.children.every(hasNativeRows))
}

// A partial render runs without its ancestors. Only project islands that have
// a stable address and don't depend on a surrounding slot, loop or condition.
function collectIslands(roots: TemplateNodes, source: string, id: string, output: MagicString) {
  const islands = new Map<string, ElementNode>()
  if (!source.includes('v-island')) return islands

  function visit(nodes: TemplateNodes, allowed: boolean) {
    for (const node of nodes) {
      if (!('tag' in node)) continue
      const directive = node.props.find(prop => prop.type === 7 && prop.name === 'island')
      if (directive?.type === 7) {
        const expression = directive.exp?.type === 4 ? directive.exp.content.trim() : ''
        const name = /^(['"]?)([\w.-]+)\1$/.exec(expression)?.[2]
        if (!allowed || node.tag !== 'template' || node.props.length !== 1 || directive.arg ||
          directive.modifiers.length || !name || node.isSelfClosing) {
          throw new Error(`${id}: invalid ${directive.loc.source}. Use a named <template v-island> inside an unconditional HTML container.`)
        }
        if (islands.has(name)) throw new Error(`${id}: duplicate v-island "${name}"`)
        islands.set(name, node)
        const start = node.loc.start.offset
        const end = node.loc.end.offset
        output.overwrite(start, source.indexOf('>', directive.loc.end.offset) + 1,
          `<div style="display: contents" data-livewire-island="${name}" :data-livewire-owner="__serverActions.id">`)
        output.overwrite(source.lastIndexOf('</template', end - 1), end, '</div>')
      }
      const container = !directive && node.tagType === 0 && node.ns === 0 && node.tag !== 'template' &&
        !hasDirective(node, 'if', 'else-if', 'else', 'for', 'ignore', 'html', 'text')
      visit(node.children, container && (allowed || nodes === roots))
    }
  }
  visit(roots, false)
  return islands
}

function conditionalBranches(first: TemplateNode, nodes: TemplateNodes, index: number) {
  const branches = [first]
  if (!hasDirective(first, 'if')) return branches

  for (const next of nodes.slice(index + 1)) {
    if (next.type === 3 || (next.type === 2 && !next.content.trim())) continue
    if (!hasDirective(next, 'else-if', 'else')) break
    branches.push(next)
    if (hasDirective(next, 'else')) break
  }
  return branches
}

// The same wrapper runs inside ordinary Vue trees and inside the managed child
// regions of a server island. Never render the target itself in the initial SSR.
function loadingComponent(node: ElementNode, servers: Map<string, string>, id: string) {
  const name = capitalize(camelize(node.tag))
  if (!servers.has(name)) return
  const markers = node.props.filter(prop => (prop.type === 6 || (prop.type === 7 && !prop.arg)) &&
    (prop.name === 'lazy' || prop.name === 'defer'))
  const marker = markers[0]
  if (!marker) return
  if (markers.length > 1 || (marker.type === 6 ? marker.value : marker.exp || marker.modifiers.length)) {
    throw new Error(`${id}: choose one loading mode, lazy or defer, without a value`)
  }
  for (const child of node.children) {
    if (child.type === 3 || (child.type === 2 && !child.content.trim())) continue
    if ('tag' in child && child.tag === 'template' && child.props.some(prop => prop.type === 7 &&
      prop.name === 'slot' && prop.arg?.type === 4 && prop.arg.content === 'fallback' && !prop.exp)) continue
    throw new Error(`${id}: delayed server components support only an unscoped #fallback slot`)
  }
  return { marker, attributes: `livewire-name="${name}" livewire-mode="${marker.name}"` }
}

function transformVueLoaders(source: string, id: string, servers: Map<string, string>) {
  if (!/\b(?:lazy|defer)\b/.test(source)) return
  const { descriptor, errors } = parse(source, { filename: id })
  if (errors.length || !descriptor.template?.ast) return
  const output = new MagicString(source)
  function visit(nodes: TemplateNodes) {
    for (const node of nodes) {
      if (!('tag' in node)) continue
      const loader = node.tagType === 1 && loadingComponent(node, servers, id)
      if (loader) {
        const start = node.loc.start.offset + 1
        output.overwrite(start, start + node.tag.length, 'LivewireLoad')
        output.overwrite(loader.marker.loc.start.offset, loader.marker.loc.end.offset, loader.attributes)
        if (!node.isSelfClosing) {
          const close = node.loc.start.offset + node.loc.source.lastIndexOf('</') + 2
          output.overwrite(close, close + node.tag.length, 'LivewireLoad')
        }
      }
      visit(node.children)
    }
  }
  visit(descriptor.template.ast.children)
  if (output.hasChanged()) return { code: output.toString(), map: output.generateMap({ hires: true }) }
}

export const manifestId = '\0nuxt-livewire:client-actions'
const sessionManifestId = '\0nuxt-livewire:session-islands'
const clientModulePrefix = 'virtual:nuxt-livewire/client/'
const resolvedClientPrefix = `\0${clientModulePrefix}`

function clientModuleFile(id: string) {
  return Buffer.from(id.slice(resolvedClientPrefix.length), 'base64url').toString('utf8')
}

export function serverEventPlugin(
  components: Map<string, string>,
  getServerPages: () => Map<string, string>,
  clientComponents: Map<string, string>,
  isServerImport: (specifier: string, importer: string) => boolean,
) {
  return {
    name: 'nuxt-livewire:server-events',
    enforce: 'pre' as const,
    resolveId(this: { resolve(id: string, importer: string, options: { skipSelf: boolean }): Promise<{ id: string } | null> }, id: string, importer?: string) {
      if (id === '#server-session-islands') return sessionManifestId
      if (id === '#server-action-clients') return manifestId
      if (id.startsWith(clientModulePrefix)) return `\0${id}`
      if (id.startsWith('.') && importer?.startsWith(resolvedClientPrefix)) {
        return this.resolve(id, clientModuleFile(importer), { skipSelf: true })
      }
    },
    async load(this: { addWatchFile(file: string): void }, id: string) {
      if (id === sessionManifestId) {
        const islands = await Promise.all([...components].map(async ([name, file]) => {
          this.addWatchFile(file)
          const source = await readFile(file, 'utf8')
          if (!source.includes('sessionState')) return
          const script = parse(source, { filename: file }).descriptor.scriptSetup
          if (script && analyzeComponentScript(script.content, script.lang, () => false).hasSession) return name
        }))
        return `export default new Set(${JSON.stringify(islands.filter(Boolean))})`
      }
      if (id === manifestId) {
        const modules = [...components, ...getServerPages()].map(([name, file], index) => ({ name, index, id: clientModulePrefix + Buffer.from(file).toString('base64url') }))
        const imports = modules.map(({ index, id }) => `import client${index} from ${JSON.stringify(id)}`)
        const entries = modules.map(({ name, index }) => `[${JSON.stringify(name)}]: client${index}`)
        return [...imports, `export default { ${entries.join(', ')} }`].join('\n')
      }

      if (!id.startsWith(resolvedClientPrefix)) return
      const file = clientModuleFile(id)
      if (![...components.values(), ...getServerPages().values()].includes(file)) return
      this.addWatchFile(file)
      return processComponent(await readFile(file, 'utf8'), file, clientComponents, isServerImport, components)?.client ??
        'export default () => ({ actions: [], bindings: {}, renders: [], lists: [], children: [], scripts: [] })'
    },
    transform(source: string, id: string): { code: string, map: ReturnType<MagicString['generateMap']> } | undefined {
      if (!id.endsWith('.vue')) return
      if (!id.endsWith('.server.vue')) return transformVueLoaders(source, id, components)
      return processComponent(source, id, clientComponents, isServerImport, components)?.server
    },
  }
}

function processComponent(
  source: string,
  id: string,
  registeredComponents: Map<string, string>,
  isServerImport: (specifier: string, importer: string) => boolean,
  serverComponents: Map<string, string>,
) {
  const { descriptor, errors } = parse(source, { filename: id })
  const roots = descriptor.template?.ast?.children
  const script = descriptor.scriptSetup
  if (errors.length || !roots) return
  if (!script) {
    const lang = descriptor.script?.lang
    return processComponent(`${source}\n<script setup${lang ? ` lang="${lang}"` : ''}>\n/* nuxt-livewire */\n</script>\n`, id, registeredComponents, isServerImport, serverComponents)
  }

  const lang = script.lang
  const output = new MagicString(source)
  const islands = collectIslands(roots, source, id, output)
  const analysis = analyzeComponentScript(script.content, lang, specifier => isServerImport(specifier, id))
  const autoComponents = new Map([...registeredComponents].filter(([name]) => !analysis.hasBinding(name)))
  const components = new Map([...autoComponents, ...analysis.componentImports].filter(([, path]) => !path.endsWith('.server.vue')))
  const references = new Set<string>()
  const eventReferences = new Set<string>()
  const helpers = new Set<string>()
  const renders: string[] = []
  const children: string[] = []
  const replacedRoots = new Set<ElementNode>()
  const listRegions: Array<{ start: number, end: number, scope: Set<string> }> = []
  const trackedModels: Array<{ start: number, end: number }> = []
  const fromTemplate = new Set<string>()
  const liveKeys = new Set<string>()
  const uploads = new Set<string>()
  let refresh = false
  let ignored = 0
  let hasStream = false
  let hasRef = false
  const textBindings: Array<{ start: number, end: number, key: string, path: string }> = []

  function serverModels(node: ElementNode, scope: Set<string>) {
    const models = new Map<ElementProp, { name: string, expression: string }>()
    const bindings: string[] = []
    for (const prop of node.props) {
      if (prop.type !== 7 || prop.name !== 'model') continue
      const path = prop.exp?.type === 4 && modelStatePath(prop.exp.content)
      const modifiers = prop.modifiers.map(mod => mod.content)
      if (!path || scope.has(path.name) || !analysis.stateNames.has(path.name) ||
        (prop.arg && (prop.arg.type !== 4 || !prop.arg.isStatic)) || modifiers.some(mod => mod !== 'live')) {
        throw new Error(`${id}: invalid ${prop.loc.source}. Bind a state field or path with v-model or v-model.live`)
      }
      const name = prop.arg ? camelize(prop.arg.content) : 'modelValue'
      if (!/^[a-zA-Z_$][\w$]*$/.test(name)) throw new Error(`${id}: invalid model name`)
      const live = modifiers.includes('live')
      fromTemplate.add(path.name)
      if (live) liveKeys.add(path.name)
      bindings.push(`{ name: "${name}", path: ${path.clientPath}, live: ${live} }`)
      models.set(prop, { name, expression: path.serverExpression })
    }
    const meta = bindings.length ? `JSON.stringify([${bindings.join(', ')}])` : ''
    return { models, meta }
  }

  function addChild(node: ElementNode, path: string, scope: Set<string>, loader?: ReturnType<typeof loadingComponent>) {
    const model = loader && serverModels(node, scope)
    const tag = loader ? 'LivewireLoad' : node.tag
    const attribute = (prop: ElementProp) => {
      const binding = model?.models.get(prop)
      if (binding) return `:${binding.name}='${escapeAttribute(binding.expression)}'`
      if (loader && prop === loader.marker) return loader.attributes
      if (loader && templatePropName(prop) === 'ref') return prop.loc.source.replace('ref', 'data-server-ref')
      return prop.loc.source
    }
    const index = children.length
    const clientOnly = path.endsWith('.client.vue') || node.props.some(prop => prop.type === 6 && prop.name === 'client-only')
    const structural = node.props.filter(prop => prop.type === 7 && structuralDirectives.has(prop.name))
    const props = node.props.filter(prop => !structural.includes(prop) && !(prop.type === 6 && prop.name === 'client-only'))
    const key = props.find(prop => templatePropName(prop) === 'key')

    const fallback = clientOnly ? node.children.find((child): child is ElementNode => 'tag' in child && child.tag === 'template' &&
      child.props.some(prop => prop.type === 7 && prop.name === 'slot' && prop.arg?.type === 4 && prop.arg.isStatic && prop.arg.content === 'fallback')) : undefined
    const body = node.children.map(child => child === fallback ? '' : child.loc.source).join('')
    const attributes = props.map(prop => ` ${attribute(prop)}`).join('')
    const metadata = model?.meta ? ` :data-livewire-models='${escapeAttribute(model.meta)}'` : ''
    const template = `<${tag}${attributes}${metadata}>${body}</${tag}>`
    const captured = new Map<string, string>()

    function capture(expression: string) {
      const existing = captured.get(expression)
      if (existing) return existing
      const name = `__livewireChildProp${captured.size}`
      captured.set(expression, name)
      return name
    }

    function isClientBinding(name: string) {
      if (loader) return name === tag || components.has(name)
      return !scope.has(name) && (name === '$refs' || name === '$request' || name === '$errors' || components.has(name) || analysis.clientChildReference(name))
    }

    const clientAttributes = props.map(prop => {
      const binding = model?.models.get(prop)
      if (binding) return ` :${binding.name}="${capture(binding.expression)}"`
      if (prop.type !== 7 || prop.name !== 'bind' || prop.exp?.type !== 4) return ` ${attribute(prop)}`

      const expression = prop.exp.content
      const { references } = compileEventTemplate('div', [`:data-prop='${escapeAttribute(expression)}'`], 0, id, lang)
      if (!references.size || [...references].some(isClientBinding)) return ` ${attribute(prop)}`

      const name = capture(expression)
      const directive = prop.loc.source.slice(0, prop.exp.loc.start.offset - prop.loc.start.offset)
      const suffix = prop.loc.source.slice(prop.exp.loc.end.offset - prop.loc.start.offset)
      const prefix = loader && templatePropName(prop) === 'ref' ? directive.replace('ref', 'data-server-ref') : directive
      return ` ${prefix}${name}${suffix}`
    }).join('')
    const clientMeta = model?.meta ? ` :data-livewire-models="${capture(model.meta)}"` : ''
    const compiled = compileChildTemplate(`<${tag}${clientAttributes}${clientMeta}>${body}</${tag}>`, index, id, lang,
      components.keys(), (name, expression) => {
        if (!isClientBinding(name) && !name.startsWith('__livewireChildProp')) return capture(expression)
      })
    children.push(compiled.render)
    for (const helper of compiled.helpers) helpers.add(helper)
    for (const name of compiled.magicState) fromTemplate.add(name)
    for (const name of compiled.references) {
      if (isClientBinding(name)) references.add(name)
    }
    for (const name of compiled.eventReferences) {
      if (isClientBinding(name)) eventReferences.add(name)
    }

    const structuralAttributes = structural.map(prop => ` ${prop.loc.source}`).join('')
    const scopeValues = [...captured].map(([expression, name]) => `${name}: (${expression})`).join(', ')
    const scopeAttribute = scopeValues ? ` :data-server-child-scope='JSON.stringify({ ${escapeAttribute(scopeValues)} })'` : ''
    const keyExpression = key?.type === 6 ? JSON.stringify(key.value?.content) : key?.exp?.type === 4 ? key.exp.content : undefined
    const keyAttribute = keyExpression ? ` :key='${escapeAttribute(keyExpression)}' :data-server-child-key='${escapeAttribute(keyExpression)}'` : ''
    const isRoot = roots!.includes(node)
    if (isRoot) replacedRoots.add(node)
    const serverBody = clientOnly ? (fallback?.children.map(child => child.loc.source).join('') ?? '') : template
    output.overwrite(node.loc.start.offset, node.loc.end.offset,
      `<div style="display: contents" data-server-child="${index}"${clientOnly ? ' data-server-child-only' : ''}${isRoot ? rootAttributes : ''}${structuralAttributes}${scopeAttribute}${keyAttribute}>${serverBody}</div>`)
  }

  function isReactiveLoop(node: TemplateNode, scope: Set<string>) {
    if (!('tag' in node)) return false
    const directive = node.props.find(prop => prop.type === 7 && prop.name === 'for')
    const source = directive?.type === 7 ? directive.forParseResult?.source : undefined
    if (source?.type !== 4) return false

    const compiled = compileEventTemplate('div', [`:data-source='${escapeAttribute(source.content)}'`], 0, id, lang)
    if ([...compiled.references].some(name => !scope.has(name) && analysis.isServerOnly(name))) return false
    return [...compiled.magicState].some(name => analysis.stateNames.has(name)) ||
      [...compiled.references].some(name => !scope.has(name) && (name === '$request' || name === '$errors' || analysis.usesState(name)))
  }

  function hasReactiveCondition(node: TemplateNode) {
    return 'tag' in node && node.props.some(prop => prop.type === 7 && (prop.name === 'if' || prop.name === 'else-if' || prop.name === 'show') &&
      prop.exp?.type === 4 && usesRequestContext(prop.exp.content))
  }

  function visit(nodes: TemplateNodes, inheritedScope = new Set<string>(), inModeledSelect = false, inList = false, hasContainer = false, frozen = false) {
    let activeListEnd = -1
    for (const [index, node] of nodes.entries()) {
      if (node.type === 5 && 'content' in node.content) {
        const expression = node.content.content.trim()
        const path = expression.replace(/^\$state\./, '')
        const [key = ''] = path.split('.', 1)
        if (!frozen && hasContainer && !inList && node.loc.start.offset >= activeListEnd && usesRequestContext(expression)) {
          listRegions.push({ start: node.loc.start.offset, end: node.loc.end.offset, scope: inheritedScope })
        } else if (!frozen && !inheritedScope.has(key) && analysis.stateNames.has(key) && /^[\w$]+(?:\.[\w$]+)*$/.test(path)) {
          textBindings.push({ start: node.loc.start.offset, end: node.loc.end.offset, key, path })
          if (path !== expression) fromTemplate.add(key)
        }
      }
      if (!('tag' in node)) continue

      if (!frozen && hasContainer && node.ns === 0 && !inList && node.loc.start.offset >= activeListEnd && !hasDirective(node, 'else-if', 'else')) {
        const branches = conditionalBranches(node, nodes, index)
        if (branches.every(hasNativeRows) && branches.some(branch => hasReactiveCondition(branch) || isReactiveLoop(branch, inheritedScope))) {
          activeListEnd = branches.at(-1)!.loc.end.offset
          listRegions.push({ start: node.loc.start.offset, end: activeListEnd, scope: inheritedScope })
        }
      }

      const scope = new Set(inheritedScope)
      for (const prop of node.props) {
        if (prop.type !== 7) continue
        if (prop.name === 'for' && prop.forParseResult) {
          const { value, key, index } = prop.forParseResult
          for (const pattern of [value, key, index]) {
            if (pattern?.type === 4) for (const name of bindingNames(pattern.content)) scope.add(name)
          }
        } else if (prop.name === 'slot' && prop.exp?.type === 4) {
          for (const name of bindingNames(prop.exp.content)) scope.add(name)
        } else if (node.tagType === 0 && prop.name === 'bind' && prop.arg?.type === 4 && prop.arg.isStatic && prop.arg.content === 'key' && prop.exp?.type === 4) {
          const key = escapeAttribute(prop.exp.content)
          output.appendLeft(node.loc.start.offset + node.tag.length + 1, ` :data-server-event-key='${key}'`)
        }
      }

      let freezeChildren = frozen
      if (node.tagType !== 0 && hasDirective(node, 'intersect', 'poll', 'init', 'confirm', 'offline', 'ignore', 'stream')) {
        throw new Error(`${id}: Livewire directives require a native element`)
      }
      if (node.tagType === 1) {
        const name = capitalize(camelize(node.tag))
        const loader = loadingComponent(node, serverComponents, id)
        if (loader) {
          const path = components.get('LivewireLoad')
          if (!path) throw new Error(`${id}: missing LivewireLoad component`)
          addChild(node, path, scope, loader)
          continue
        }
        if (serverComponents.has(name) && hasDirective(node, 'model')) {
          const { models, meta } = serverModels(node, scope)
          for (const [prop, binding] of models) {
            output.overwrite(prop.loc.start.offset, prop.loc.end.offset, `:${binding.name}='${escapeAttribute(binding.expression)}'`)
          }
          output.appendLeft(node.loc.start.offset + node.tag.length + 1, ` :data-livewire-models='${escapeAttribute(meta)}'`)
        }
        const ref = node.props.find(prop => templatePropName(prop) === 'ref')
        if (ref && (serverComponents.has(name) || analysis.componentImports.get(name)?.endsWith('.server.vue'))) {
          hasRef = true
          output.overwrite(ref.loc.start.offset, ref.loc.end.offset, ref.loc.source.replace('ref', 'data-server-ref'))
        }
        const path = components.get(node.tag) ?? components.get(name)
        if (path) {
          addChild(node, path, scope)
          continue
        }
      }

      let selectModel = false
      if (node.tagType === 0) {
        const attributeOffset = node.loc.start.offset + node.tag.length + 1
        const events = node.props.filter(prop => prop.type === 7 && prop.name === 'on')
        const requestBindings: string[] = []
        const requestPropNames: string[] = []
        for (const prop of node.props) {
          if (prop.type !== 7) continue
          const mods = prop.modifiers.map(item => item.content)
          const invalid = () => new Error(`${id}: invalid ${prop.loc.source}`)
          if (prop.name === 'stream') {
            const name = prop.exp?.type === 4 ? prop.exp.content.trim() : ''
            if (prop.arg || !streamName.test(name) || mods.some(mod => mod !== 'replace') ||
              node.children.length || hasDirective(node, 'html', 'text', 'model') ||
              ['script', 'style', 'input', 'textarea', 'select'].includes(node.tag)) throw invalid()
            hasStream = true
            output.overwrite(prop.loc.start.offset, prop.loc.end.offset,
              `data-livewire-stream="${name}"${mods.length ? ' data-livewire-stream-replace' : ''}`)
            continue
          }
          if (prop.name === 'ignore') {
            if (prop.arg || prop.exp || mods.some(mod => mod !== 'self')) throw invalid()
            const self = mods.includes('self')
            output.overwrite(prop.loc.start.offset, prop.loc.end.offset,
              `data-livewire-ignore="${self ? 'self' : 'all'}" data-livewire-ignore-id="${ignored++}"`)
            if (!self) freezeChildren = true
            continue
          }
          if (prop.name === 'confirm') {
            if (prop.arg || prop.exp?.type !== 4 || !prop.exp.content.trim() || !events.length ||
              mods.some(mod => mod !== 'prompt')) throw invalid()
            requestBindings.push(`:data-livewire-confirm='[${mods.includes('prompt')}, ${escapeAttribute(prop.exp.content)}]'`)
            output.remove(prop.loc.start.offset, prop.loc.end.offset)
            continue
          }
          if (prop.name === 'offline') {
            const mode = mods.find(mod => mod === 'class' || mod === 'attr')
            const remove = mods.includes('remove')
            if (prop.arg || mods.length !== Number(!!mode) + Number(remove) ||
              (mode ? prop.exp?.type !== 4 : !!prop.exp)) throw invalid()
            const value = prop.exp?.type === 4 ? escapeAttribute(prop.exp.content) : 'null'
            requestBindings.push(`:data-livewire-offline='["${mode ?? 'show'}", ${remove}, ${value}]'`)
            output.overwrite(prop.loc.start.offset, prop.loc.end.offset, !mode && !remove ? 'hidden' : '')
            continue
          }
          if (prop.name !== 'intersect' && prop.name !== 'poll' && prop.name !== 'init') continue
          if (prop.name === 'init' && mods.length) throw invalid()
          const action = !prop.arg && (!prop.exp || prop.exp.type === 4) &&
            automaticAction(prop.exp?.content, mods, prop.name === 'poll')
          if (!action || scope.has(action.name) || (action.name !== '@refresh' && !analysis.isHandler(action.name))) {
            throw new Error(`${id}: invalid ${prop.loc.source}. Use a named server action and supported modifiers.`)
          }
          if (action.name === '@refresh') refresh = true
          else eventReferences.add(action.name)
          requestBindings.push(`:data-livewire-${prop.name}='${escapeAttribute(action.binding)}'`)
          output.remove(prop.loc.start.offset, prop.loc.end.offset)
        }
        if (!inList && node.loc.start.offset >= activeListEnd) {
          for (const prop of node.props) {
            if (prop.type !== 7 || prop.name !== 'bind' || prop.arg?.type !== 4 || !prop.arg.isStatic ||
              prop.exp?.type !== 4 || !usesRequestContext(prop.exp.content)) continue

            const modifiers = prop.modifiers.map(modifier => modifier.content)
            const name = modifiers.includes('camel') ? camelize(prop.arg.content) : prop.arg.content
            const prefix = modifiers.includes('prop') ? '.' : modifiers.includes('attr') ? '^' : ''
            requestPropNames.push(prefix + name)
            requestBindings.push(prop.loc.source)
          }
        }
        const model = modeledTags.has(node.tag) ? node.props.find(prop => prop.type === 7 && prop.name === 'model') : undefined
        const modelBindings: string[] = []
        if (model?.type === 7 && !model.arg && model.exp?.type === 4) {
          const expression = model.exp.content
          const path = modelStatePath(expression)
          const type = node.props.find(prop => templatePropName(prop) === 'type')
          if (path && analysis.uploadNames.has(path.name) && !scope.has(path.name)) {
            if (node.tag !== 'input' || type?.type !== 6 || type.value?.content !== 'file' ||
              path.name !== expression.trim() || model.modifiers.length) {
              throw new Error(`${id}: upload() requires v-model on an input with type="file", without modifiers`)
            }
            uploads.add(path.name)
            const attribute = `data-server-upload="${path.name}"`
            output.remove(model.loc.start.offset, model.loc.end.offset)
            output.appendLeft(attributeOffset, ` ${attribute}`)
            modelBindings.push(attribute)
          } else if (node.tag === 'input' && type?.type === 6 && type.value?.content === 'file') {
            throw new Error(`${id}: use upload() with v-model on file inputs`)
          } else if (path && analysis.stateNames.has(path.name) && !scope.has(path.name)) {
            fromTemplate.add(path.name)
            trackedModels.push({ start: model.loc.start.offset, end: model.loc.end.offset })
            selectModel = node.tag === 'select'
            const modifiers = model.modifiers.map(modifier => modifier.content)
            const live = modifiers.includes('live')
            const debounce = live ? modifiers.indexOf('debounce') : -1
            const delay = debounce < 0 ? undefined : /^(\d+)ms$/.exec(modifiers[debounce + 1] ?? '')?.[1]
            const nativeModifiers = modifiers.filter((modifier, index) => modifier !== 'live' && index !== debounce &&
              (delay === undefined || index !== debounce + 1))
            const name = ['v-model', ...nativeModifiers].join('.')
            modelBindings.push(`${name}='${escapeAttribute(path.clientExpression)}'`)
            for (const prop of node.props) {
              if (!requestBindings.includes(prop.loc.source) &&
                (modelProps.has(templatePropName(prop) ?? '') || (prop.type === 7 && prop.name === 'bind' && !prop.arg))) {
                modelBindings.push(prop.loc.source)
              }
            }
            if (live) {
              liveKeys.add(path.name)
              modelBindings.push(`:data-server-live-path='${escapeAttribute(path.clientPath)}'`)
              if (delay !== undefined) {
                const milliseconds = Math.min(Number(delay), 2 ** 31 - 1)
                modelBindings.push(`:data-server-live-delay='${milliseconds}'`)
              }
            }
            if (live || path.serverExpression !== expression) {
              output.overwrite(model.loc.start.offset, model.loc.end.offset, `${name}='${escapeAttribute(path.serverExpression)}'`)
            }
          }
        }

        if (inModeledSelect && node.tag === 'option') {
          const value = node.props.find(prop => templatePropName(prop) === 'value')
          if (value?.type === 7 && value.exp?.type === 4) {
            output.appendLeft(attributeOffset, ` :data-server-option-value='JSON.stringify(${escapeAttribute(value.exp.content)})'`)
          }
        }

        if (events.length || modelBindings.length || requestBindings.length) {
          const index = renders.length
          if (requestPropNames.length) requestBindings.push(`data-server-context-props='${escapeAttribute(requestPropNames.join(' '))}'`)
          const compiled = compileEventTemplate(modelBindings.length || requestBindings.length ? node.tag : 'div',
            [...modelBindings, ...requestBindings, ...events.map(prop => prop.loc.source)], index, id, lang)
          renders.push(compiled.render)
          for (const helper of compiled.helpers) helpers.add(helper)
          for (const name of compiled.magicState) fromTemplate.add(name)

          const captured: string[] = []
          for (const name of compiled.references) {
            if (scope.has(name) || analysis.serverValues.has(name)) captured.push(`[${JSON.stringify(name)}]: ${name}`)
            else {
              references.add(name)
              if (compiled.eventReferences.has(name)) eventReferences.add(name)
            }
          }
          const eventScope = captured.length ? ` :data-server-event-scope='JSON.stringify({ ${captured.join(', ')} })'` : ''
          output.appendLeft(attributeOffset, ` data-server-events="${index}"${eventScope}`)
          for (const event of events) output.remove(event.loc.start.offset, event.loc.end.offset)
        }
      }
      visit(node.children, scope, inModeledSelect || selectModel, inList || node.loc.start.offset < activeListEnd, node.tagType === 0 || hasContainer, freezeChildren)
    }
  }

  visit(roots)
  if (!islands.size && !analysis.models.size && !analysis.hasSession && !ignored && !hasStream && !hasRef && !analysis.actionModes.size && !analysis.exposedActions.size && !renders.length &&
      !fromTemplate.size && !listRegions.length && !children.length && !analysis.queryNames.size && !analysis.lifecycle.size) return

  const listOutput = output.clone()
  for (const model of trackedModels) listOutput.remove(model.start, model.end)
  const lists = listRegions.map(({ start, end, scope }, index) => {
    const compiled = compileListTemplate(listOutput.slice(start, end), index, id, lang)
    for (const helper of compiled.helpers) helpers.add(helper)
    for (const name of compiled.magicState) fromTemplate.add(name)

    const captured: string[] = []
    for (const name of compiled.references) {
      if (scope.has(name) || analysis.serverValues.has(name)) captured.push(`[${JSON.stringify(name)}]: ${name}`)
      else references.add(name)
    }
    const listScope = captured.length ? ` :data-server-loop-scope='JSON.stringify({ ${captured.join(', ')} })'` : ''
    output.appendLeft(start, `<template data-server-loop="${index}"${listScope}></template>`)
    output.appendLeft(end, `<template data-server-loop-end="${index}"></template>`)
    return compiled.render
  })

  const client = analysis.clientCode(references, eventReferences, fromTemplate, renders, lists, children, helpers, autoComponents)
  for (const name of client.directState) liveKeys.add(name)
  for (const { start, end, key, path } of textBindings) {
    if (client.publicState.has(key)) {
      output.overwrite(start, end, `<span data-client-text="${path}">{{ ${path} }}</span>`)
    }
  }

  for (const node of roots) {
    if (!('tag' in node) || replacedRoots.has(node)) continue
    output.appendLeft(node.loc.start.offset + node.tag.length + 1, rootAttributes)
  }

  const scriptStart = script.loc.start.offset
  analysis.rewriteServerScript(client.publicState, uploads, (start, end, replacement) => {
    if (start === end) output.appendLeft(scriptStart + start, replacement)
    else output.overwrite(scriptStart + start, scriptStart + end, replacement)
  })
  const bindings = [...client.serverActions].map(name => `[${JSON.stringify(name)}]: ${name}`)
  if (refresh) bindings.push('"@refresh": () => {}')
  const publicState = [...client.publicState].map(name => `[${JSON.stringify(name)}]: ${name}`).join(', ')
  const lifecycle = [...analysis.lifecycle]
  const deferChanges = lifecycle.some(name => name === 'onHydrate' || name.startsWith('onState'))
  const models = Object.fromEntries([...analysis.models].map(([key, prop]) => [camelize(prop), key]))
  const restore = analysis.hasSession ? 'await __serverActions.restoreSession()\n' : ''
  const registrations = lifecycle.length ? `const { ${lifecycle.join(', ')} } = __serverActions.api\n` : ''
  output.appendLeft(scriptStart, `\nimport { useServerActions as __useServerActions } from '#server-action-runtime'\nconst __serverActions = __useServerActions(${deferChanges}, ${JSON.stringify(models)})\nconst $state = __serverActions.draft\nconst $refs = __serverActions.refs\nconst $request = __serverActions.request\nconst $errors = __serverActions.errors\nconst $validate = __serverActions.validate\n${restore}${registrations}`)
  const modes = {
    parallel: [...analysis.actionModes].filter(([, options]) => options.parallel).map(([name]) => name),
    renderless: [...analysis.actionModes].filter(([, options]) => !options.render).map(([name]) => name),
  }
  if (islands.size) {
    // Reuse the transformed markup so event, list and child binding IDs match
    // the initial page. Vue only evaluates expressions in the selected branch.
    const branches = [...islands].map(([name, node]) => {
      const body = output.slice(node.loc.start.offset, node.loc.end.offset)
      return `<template v-else-if="__serverActions.fragment === '${name}'">${body}</template>`
    })
    const template = descriptor.template!.loc
    output.prependLeft(template.start.offset, `<div v-if="__serverActions.skipRender" />${branches.join('')}<template v-else>`)
    output.appendLeft(template.end.offset, '</template>')
  } else if (modes.renderless.length || modes.parallel.length) {
    const template = descriptor.template!.loc
    output.prependLeft(template.start.offset, '<template v-if="!__serverActions.skipRender">')
    output.appendLeft(template.end.offset, '</template><div v-else />')
  }
  const fields = [...analysis.stateNames].map(name => `[${JSON.stringify(name)}]: ${name}.value`).join(', ')
  output.appendLeft(script.loc.end.offset, `\nawait __serverActions.finish({ ${bindings.join(', ')} }, { ${publicState} }, ${JSON.stringify([...liveKeys])}, ${JSON.stringify(modes)}, ${JSON.stringify([...islands.keys()])})\n` +
    `__serverActions.inspect?.({ name: __serverActions.name, id: __serverActions.id, state: { ${fields} }, clientKeys: __serverActions.writableKeys, parallel: ${JSON.stringify(modes.parallel)} })\n`)

  return { server: { code: output.toString(), map: output.generateMap({ hires: true }) }, client: client.code }
}
