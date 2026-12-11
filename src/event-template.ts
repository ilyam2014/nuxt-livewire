import ts from 'typescript'
import { compileTemplate } from 'vue/compiler-sfc'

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

export function compileListTemplate(source: string, index: number, filename: string, lang?: string) {
  return compileClientTemplate(source, `__renderList${index}`, filename, lang, true)
}

function compileClientTemplate(source: string, name: string, filename: string, lang?: string, insideVue = false) {
  const isTS = lang === 'ts' || lang === 'tsx'
  const { code, errors } = compileTemplate({
    source,
    filename,
    id: 'server-action-events',
    transformAssetUrls: false,
    compilerOptions: { cacheHandlers: false, hoistStatic: false, isTS, expressionPlugins: isTS ? ['typescript'] : [] },
  })
  if (errors.length) {
    const message = errors.map(error => typeof error === 'string' ? error : error.message).join('\n')
    throw new Error(`${filename}\n${message}`)
  }

  const file = parseJavaScript(code)
  const helpers = new Set<string>()
  const references = new Set<string>()
  const magicState = new Set<string>()
  let render = ''

  function visit(node: ts.Node) {
    const access = propertyAccess(node)
    if (access) {
      const { receiver, key } = access
      if (ts.isIdentifier(receiver) && receiver.text === '_ctx') references.add(key)

      const parent = propertyAccess(receiver)
      if (parent?.key === '$state' && ts.isIdentifier(parent.receiver) && parent.receiver.text === '_ctx') {
        magicState.add(key)
      }
    }
    ts.forEachChild(node, visit)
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
      render = statement.getText(file).replace(/^export function render\b/, `function ${name}`)
      if (insideVue) render = render.replace(/\b_withDirectives(?=\()/g, '__withListDirectives')
      visit(statement)
    }
  }
  if (!render) throw new Error(`Could not compile the client template in ${filename}`)
  return { render, helpers, references, magicState }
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
