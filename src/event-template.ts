import ts from 'typescript'
import { compileTemplate, MagicString, type BindingMetadata } from 'vue/compiler-sfc'

export function bindingNames(pattern: string) {
  const file = parseJavaScript(`(${pattern}) => {}`)
  const statement = file.statements[0]
  if (!statement || !ts.isExpressionStatement(statement) || !ts.isArrowFunction(statement.expression)) return []

  function names(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text]
    return name.elements.flatMap(element => ts.isBindingElement(element) ? names(element.name) : [])
  }

  return statement.expression.parameters.flatMap(parameter => names(parameter.name))
}

export function modelStatePath(expression: string) {
  const file = parseJavaScript(`(${expression})`)
  const statement = file.statements[0]
  if (!statement || !ts.isExpressionStatement(statement) || !ts.isParenthesizedExpression(statement.expression)) return

  let node = statement.expression.expression
  const members: Array<ts.PropertyAccessExpression | ts.ElementAccessExpression> = []
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node)) {
    if (!ts.isParenthesizedExpression(node)) members.unshift(node)
    node = node.expression
  }
  if (!ts.isIdentifier(node)) return

  let name = node.text
  let serverExpression = expression
  let clientExpression = expression
  if (name === '$state') {
    const firstMember = members.shift()
    const key = firstMember && propertyAccess(firstMember)?.key
    if (!firstMember || !key) return

    name = key
    serverExpression = expression.slice(0, firstMember.getStart(file) - 1) + name + expression.slice(firstMember.end - 1)
  } else {
    clientExpression = expression.slice(0, node.getStart(file) - 1) + `$state[${JSON.stringify(name)}]` + expression.slice(node.end - 1)
  }
  const keys = members.map(member => ts.isPropertyAccessExpression(member)
    ? JSON.stringify(member.name.text)
    : member.argumentExpression.getText(file))
  return { name, serverExpression, clientExpression, clientPath: `[${[JSON.stringify(name), ...keys].join(', ')}]` }
}

export function compileEventTemplate(tag: string, directives: string[], index: number, filename: string, lang?: string) {
  return compileClientTemplate(`<${tag} ${directives.join(' ')} />`, `__renderEvent${index}`, filename, lang)
}

function namedAction(expression: string) {
  const file = parseJavaScript(`(${expression})`)
  const statement = file.statements[0]
  if (!statement || !ts.isExpressionStatement(statement) || !ts.isParenthesizedExpression(statement.expression)) return
  const node = statement.expression.expression
  const action = ts.isCallExpression(node) ? node.expression : node
  if (!ts.isIdentifier(action) || !action.text) return
  const args = ts.isCallExpression(node) ? node.arguments.map(arg => arg.getText(file)).join(', ') : ''
  return { name: action.text, args }
}

export function automaticAction(expression: string | undefined, modifiers: string[], poll: boolean) {
  const handler = poll && expression === undefined ? { name: '@refresh', args: '' } : namedAction(expression ?? '')
  if (!handler) return
  const { name, args } = handler
  const options = { action: name, once: false, leave: false, interval: 2500, visible: false, keepAlive: false }
  if (!poll && modifiers.includes('enter') && modifiers.includes('leave')) return
  let intervalSet = false
  for (const modifier of modifiers) {
    if (!poll && modifier === 'once') options.once = true
    else if (!poll && modifier === 'leave') options.leave = true
    else if (!poll && modifier === 'enter') continue
    else if (poll && modifier === 'visible') options.visible = true
    else if (poll && modifier === 'keep-alive') options.keepAlive = true
    else if (poll && !intervalSet && /^\d+(ms|s)$/.test(modifier)) {
      intervalSet = true
      options.interval = Number.parseInt(modifier, 10) * (modifier.endsWith('ms') ? 1 : 1000)
      if (options.interval < 1 || options.interval > 2 ** 31 - 1) return
    } else return
  }
  return { name, binding: `{ ...${JSON.stringify(options)}, args: [${args}] }` }
}

export function compileListTemplate(source: string, index: number, filename: string, lang?: string) {
  return compileClientTemplate(source, `__renderList${index}`, filename, lang, true)
}

export function compileChildTemplate(
  source: string,
  index: number,
  filename: string,
  lang: string | undefined,
  components: Iterable<string>,
  capture: (name: string, expression: string) => string | undefined,
) {
  const bindings = Object.fromEntries([...components].map(name => [name, 'setup-const' as BindingMetadata[string]]))
  return compileClientTemplate(source, `__renderChild${index}`, filename, lang, true, { bindings, capture })
}

function compileClientTemplate(
  source: string,
  name: string,
  filename: string,
  lang?: string,
  insideVue = false,
  child?: { bindings: BindingMetadata, capture: (name: string, expression: string) => string | undefined },
) {
  const isTS = lang === 'ts' || lang === 'tsx'
  const { code, errors } = compileTemplate({
    source,
    filename,
    id: 'server-action-events',
    transformAssetUrls: false,
    compilerOptions: { bindingMetadata: child?.bindings, cacheHandlers: false, hoistStatic: false, isTS, expressionPlugins: isTS ? ['typescript'] : [] },
  })
  if (errors.length) {
    const message = errors.map(error => typeof error === 'string' ? error : error.message).join('\n')
    throw new Error(`${filename}\n${message}`)
  }

  const file = parseJavaScript(code)
  const helpers = new Set<string>()
  const references = new Set<string>()
  const eventReferences = new Set<string>()
  const magicState = new Set<string>()
  const output = new MagicString(code)
  let render = ''

  function contextAccess(node: ts.Node): { name: string, expression: string } | undefined {
    const access = propertyAccess(node)
    if (!access) return
    if (ts.isIdentifier(access.receiver) && access.receiver.text === '_ctx') return { name: access.key, expression: access.key }
    const parent = contextAccess(access.receiver)
    if (parent) return { name: parent.name, expression: parent.expression + code.slice(access.receiver.end, node.end) }
  }

  function visit(node: ts.Node, isEvent = false) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '_toHandlers') {
      for (const argument of node.arguments) visit(argument, true)
      return
    }
    if (ts.isPropertyAssignment(node)) {
      const { name, initializer } = node
      const eventProp = (ts.isIdentifier(name) || ts.isStringLiteral(name)) && /^on[^a-z]/.test(name.text) && name.text !== 'onUpdate:modelValue'
      const dynamicEvent = ts.isComputedPropertyName(name) && /\b_toHandlerKey\(/.test(name.expression.getText(file))
      visit(name, isEvent)
      visit(initializer, isEvent || eventProp || dynamicEvent)
      return
    }
    const access = propertyAccess(node)
    if (access) {
      const context = child && contextAccess(node)
      const captured = child && context && child.capture(context.name, context.expression)
      if (captured) {
        output.overwrite(node.getStart(file), node.end, `_ctx[${JSON.stringify(captured)}]`)
        return
      }
      const { receiver, key } = access
      if (ts.isIdentifier(receiver) && (receiver.text === '_ctx' || receiver.text === '$setup')) {
        references.add(key)
        if (isEvent) eventReferences.add(key)
      }

      const parent = propertyAccess(receiver)
      if (parent?.key === '$state' && ts.isIdentifier(parent.receiver) && parent.receiver.text === '_ctx') {
        magicState.add(key)
      }
    }
    ts.forEachChild(node, childNode => visit(childNode, isEvent))
  }

  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const named = statement.importClause?.namedBindings
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          helpers.add(insideVue && element.propertyName?.text === 'withDirectives'
            ? 'withDirectives as __withListDirectives' : element.getText(file))
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'render') {
      visit(statement)
      render = output.slice(statement.getStart(file), statement.end).replace(/^export function render\b/, `function ${name}`)
      if (insideVue) render = render.replace(/\b_withDirectives(?=\()/g, '__withListDirectives')
    }
  }
  if (!render) throw new Error(`Could not compile the client template in ${filename}`)
  return { render, helpers, references, eventReferences, magicState }
}

function parseJavaScript(source: string) {
  return ts.createSourceFile('event-template.ts', source, ts.ScriptTarget.Latest, true)
}

function propertyAccess(node: ts.Node) {
  if (ts.isPropertyAccessExpression(node)) return { receiver: node.expression, key: node.name.text }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
    return { receiver: node.expression, key: node.argumentExpression.text }
  }
}
