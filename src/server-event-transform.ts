import { readFile } from 'node:fs/promises'
import { MagicString, parse, type SFCTemplateBlock } from 'vue/compiler-sfc'
import { analyzeComponentScript } from './component-script.ts'
import { bindingNames, compileEventTemplate, compileListTemplate, modelStatePath } from './event-template.ts'

type TemplateNodes = NonNullable<SFCTemplateBlock['ast']>['children']
type TemplateNode = TemplateNodes[number]
type ElementProp = Extract<TemplateNode, { tag: string }>['props'][number]

const modeledTags = new Set(['input', 'textarea', 'select'])
const modelProps = new Set(['type', 'value', 'multiple', 'true-value', 'false-value'])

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
  return !('tag' in node) || ((node.tagType === 0 || node.tagType === 3) && node.children.every(hasNativeRows))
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

const manifestId = '\0nuxt-livewire:client-actions'
const clientModulePrefix = 'virtual:nuxt-livewire/client/'
const resolvedClientPrefix = `\0${clientModulePrefix}`

function clientModuleFile(id: string) {
  return Buffer.from(id.slice(resolvedClientPrefix.length), 'base64url').toString('utf8')
}

export function serverEventPlugin(components: Map<string, string>) {
  return {
    name: 'nuxt-livewire:server-events',
    enforce: 'pre' as const,
    resolveId(this: { resolve(id: string, importer: string, options: { skipSelf: boolean }): Promise<{ id: string } | null> }, id: string, importer?: string) {
      if (id === '#server-action-clients') return manifestId
      if (id.startsWith(clientModulePrefix)) return `\0${id}`
      if (id.startsWith('.') && importer?.startsWith(resolvedClientPrefix)) {
        return this.resolve(id, clientModuleFile(importer), { skipSelf: true })
      }
    },
    async load(this: { addWatchFile(file: string): void }, id: string) {
      if (id === manifestId) {
        const modules = [...components].map(([name, file], index) => ({ name, index, id: clientModulePrefix + Buffer.from(file).toString('base64url') }))
        const imports = modules.map(({ index, id }) => `import client${index} from ${JSON.stringify(id)}`)
        const entries = modules.map(({ name, index }) => `[${JSON.stringify(name)}]: client${index}`)
        return [...imports, `export default { ${entries.join(', ')} }`].join('\n')
      }

      if (!id.startsWith(resolvedClientPrefix)) return
      const file = clientModuleFile(id)
      if (![...components.values()].includes(file)) return
      this.addWatchFile(file)
      return processComponent(await readFile(file, 'utf8'), file)?.client ?? 'export default () => ({ bindings: {}, renders: [], lists: [] })'
    },
    transform(source: string, id: string) {
      if (!id.endsWith('.server.vue')) return
      return processComponent(source, id)?.server
    },
  }
}

function processComponent(source: string, id: string) {
  const { descriptor, errors } = parse(source, { filename: id })
  const roots = descriptor.template?.ast?.children
  const script = descriptor.scriptSetup
  if (errors.length || !roots || !script) return

  const lang = script.lang
  const output = new MagicString(source)
  const analysis = analyzeComponentScript(script.content, lang)
  const references = new Set<string>()
  const helpers = new Set<string>()
  const renders: string[] = []
  const listRegions: Array<{ start: number, end: number, scope: Set<string> }> = []
  const trackedModels: Array<{ start: number, end: number }> = []
  const fromTemplate = new Set<string>()
  const liveKeys = new Set<string>()
  const textBindings: Array<{ start: number, end: number, key: string, path: string }> = []

  function isReactiveLoop(node: TemplateNode, scope: Set<string>) {
    if (!('tag' in node)) return false
    const directive = node.props.find(prop => prop.type === 7 && prop.name === 'for')
    const source = directive?.type === 7 ? directive.forParseResult?.source : undefined
    if (source?.type !== 4) return false

    const compiled = compileEventTemplate('div', [`:data-source='${escapeAttribute(source.content)}'`], 0, id, lang)
    return [...compiled.magicState].some(name => analysis.stateNames.has(name)) ||
      [...compiled.references].some(name => !scope.has(name) && analysis.usesState(name))
  }

  function visit(nodes: TemplateNodes, inheritedScope = new Set<string>(), inModeledSelect = false, inList = false, hasContainer = false) {
    let activeListEnd = -1
    for (const [index, node] of nodes.entries()) {
      if (node.type === 5 && 'content' in node.content) {
        const expression = node.content.content.trim()
        const path = expression.replace(/^\$state\./, '')
        const [key = ''] = path.split('.', 1)
        if (!inheritedScope.has(key) && analysis.stateNames.has(key) && /^[\w$]+(?:\.[\w$]+)*$/.test(path)) {
          textBindings.push({ start: node.loc.start.offset, end: node.loc.end.offset, key, path })
          if (path !== expression) fromTemplate.add(key)
        }
      }
      if (!('tag' in node)) continue

      if (hasContainer && node.ns === 0 && !inList && node.loc.start.offset >= activeListEnd && !hasDirective(node, 'else-if', 'else')) {
        const branches = conditionalBranches(node, nodes, index)
        if (branches.every(hasNativeRows) && branches.some(branch => isReactiveLoop(branch, inheritedScope))) {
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

      let selectModel = false
      if (node.tagType === 0) {
        const attributeOffset = node.loc.start.offset + node.tag.length + 1
        const events = node.props.filter(prop => prop.type === 7 && prop.name === 'on')
        const model = modeledTags.has(node.tag) ? node.props.find(prop => prop.type === 7 && prop.name === 'model') : undefined
        const modelBindings: string[] = []
        if (model?.type === 7 && !model.arg && model.exp?.type === 4) {
          const expression = model.exp.content
          const path = modelStatePath(expression)
          if (path && analysis.stateNames.has(path.name) && !scope.has(path.name)) {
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
              if (modelProps.has(templatePropName(prop) ?? '') || (prop.type === 7 && prop.name === 'bind' && !prop.arg)) {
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

        if (events.length || modelBindings.length) {
          const index = renders.length
          const compiled = compileEventTemplate(modelBindings.length ? node.tag : 'div', [...modelBindings, ...events.map(prop => prop.loc.source)], index, id, lang)
          renders.push(compiled.render)
          for (const helper of compiled.helpers) helpers.add(helper)
          for (const name of compiled.magicState) fromTemplate.add(name)

          const captured: string[] = []
          for (const name of compiled.references) {
            if (scope.has(name) || analysis.serverValues.has(name)) captured.push(`[${JSON.stringify(name)}]: ${name}`)
            else references.add(name)
          }
          const eventScope = captured.length ? ` :data-server-event-scope='JSON.stringify({ ${captured.join(', ')} })'` : ''
          output.appendLeft(attributeOffset, ` data-server-events="${index}"${eventScope}`)
          for (const event of events) output.remove(event.loc.start.offset, event.loc.end.offset)
        }
      }
      visit(node.children, scope, inModeledSelect || selectModel, inList || node.loc.start.offset < activeListEnd, node.tagType === 0 || hasContainer)
    }
  }

  visit(roots)
  if (!renders.length && !fromTemplate.size && !listRegions.length) return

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

  const client = analysis.clientCode(references, fromTemplate, renders, lists, helpers)
  for (const name of client.directState) liveKeys.add(name)
  for (const { start, end, key, path } of textBindings) {
    if (client.publicState.has(key)) {
      output.overwrite(start, end, `<span data-client-text="${path}">{{ ${path} }}</span>`)
    }
  }

  for (const node of roots) {
    if (!('tag' in node)) continue
    output.appendLeft(node.loc.start.offset + node.tag.length + 1, ' :data-server-state="__serverActions.id" :data-server-component="__serverActions.name" :data-client-state="__serverActions.clientState"')
  }

  const scriptStart = script.loc.start.offset
  analysis.rewriteServerScript(client.publicState, (start, end, replacement) => output.overwrite(scriptStart + start, scriptStart + end, replacement))
  const bindings = [...client.serverActions].map(name => `[${JSON.stringify(name)}]: ${name}`).join(', ')
  const publicState = [...client.publicState].map(name => `[${JSON.stringify(name)}]: ${name}`).join(', ')
  output.appendLeft(scriptStart, `\nimport { useServerActions as __useServerActions } from '#server-action-runtime'\nconst __serverActions = __useServerActions()\nconst $state = __serverActions.draft\n`)
  output.appendLeft(script.loc.end.offset, `\nawait __serverActions.finish({ ${bindings} }, { ${publicState} }, ${JSON.stringify([...liveKeys])})\n`)

  return { server: { code: output.toString(), map: output.generateMap({ hires: true }) }, client: client.code }
}
