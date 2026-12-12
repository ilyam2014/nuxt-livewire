import ts from 'typescript'

type FunctionValue = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction

interface Binding {
  name: ts.Identifier
  statement: ts.Statement
  declaration?: ts.VariableDeclaration
  handler?: FunctionValue
  isState?: boolean
  isSession?: boolean
  isQuery?: boolean
  isUpload?: boolean
}

const vueAutoImports = new Set(['computed', 'isRef', 'reactive', 'ref', 'shallowReactive', 'shallowRef', 'toRef', 'toRefs', 'unref'])
const expressionGlobals = new Set(['Array', 'Boolean', 'Date', 'Intl', 'JSON', 'Math', 'Number', 'Object', 'String', 'undefined'])
export const effectNames = ['redirect', 'download', 'stream']
export const lifecycleNames = ['onInit', 'onHydrate', 'onStateUpdating', 'onStateUpdated', 'onRendering', 'on', 'dispatch']

export function analyzeComponentScript(source: string, lang: string | undefined, isServerImport: (specifier: string) => boolean) {
  const file = ts.createSourceFile(`component.${lang ?? 'js'}`, source, ts.ScriptTarget.Latest, true)
  const bindings = new Map<string, Binding>()
  const models = new Map<string, string>()
  const actionModes = new Map<string, { render: boolean, parallel: boolean }>()
  const exposedActions = new Set<string>()
  const serverValues = new Set<string>()
  const componentImports = new Map<string, string>()

  function recordServerValue(name: ts.BindingName) {
    if (ts.isIdentifier(name)) serverValues.add(name.text)
    else for (const element of name.elements) if (ts.isBindingElement(element)) recordServerValue(element.name)
  }

  for (const statement of file.statements) {
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
      ts.isIdentifier(statement.expression.expression) && statement.expression.expression.text === 'defineExpose') {
      const fields = statement.expression.arguments[0]
      if (fields && ts.isObjectLiteralExpression(fields)) {
        for (const field of fields.properties) {
          if (ts.isShorthandPropertyAssignment(field)) exposedActions.add(field.name.text)
        }
      }
    }
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      bindings.set(statement.name.text, { name: statement.name, statement, handler: statement })
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const { name, initializer } = declaration
        if (!ts.isIdentifier(name) || (initializer && ts.isAwaitExpression(initializer))) {
          recordServerValue(name)
          continue
        }
        if (initializer && ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) &&
          ['defineProps', 'withDefaults'].includes(initializer.expression.text)) {
          recordServerValue(name)
          continue
        }
        if (!ts.isIdentifier(name) || !initializer) continue

        const handler = ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) ? initializer : undefined
        const call = ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) ? initializer.expression.text : undefined
        if (call === 'defineModel' && ts.isCallExpression(initializer)) {
          const first = initializer.arguments[0]
          const prop = first && ts.isStringLiteralLike(first) ? first.text : 'modelValue'
          models.set(name.text, prop)
        }
        bindings.set(name.text, {
          name, statement, declaration, handler,
          isState: call === 'defineModel' || call === 'state' || call === 'lockedState' || call === 'sessionState' || call === 'urlState',
          isSession: call === 'sessionState', isQuery: call === 'urlState', isUpload: call === 'upload',
        })
      }
    } else if (ts.isImportDeclaration(statement) && statement.importClause) {
      const { name, namedBindings } = statement.importClause
      if (name) bindings.set(name.text, { name, statement })
      if (name && !statement.importClause.isTypeOnly && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.endsWith('.vue')) {
        componentImports.set(name.text, statement.moduleSpecifier.text)
      }
      if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        bindings.set(namedBindings.name.text, { name: namedBindings.name, statement })
      } else if (namedBindings) {
        for (const specifier of namedBindings.elements) {
          bindings.set(specifier.name.text, { name: specifier.name, statement })
        }
      }
    }
  }

  const hasSession = [...bindings.values()].some(binding => binding.isSession)
  const stateNames = new Set([...bindings].filter(([, binding]) => binding.isState).map(([name]) => name))
  const queryNames = new Set([...bindings].filter(([, binding]) => binding.isQuery).map(([name]) => name))
  const uploadNames = new Set([...bindings].filter(([, binding]) => binding.isUpload).map(([name]) => name))
  let checker: ts.TypeChecker | undefined

  function getChecker() {
    if (checker) return checker
    const options = { noResolve: true, noLib: true, allowJs: true }
    const host = ts.createCompilerHost(options)
    host.getSourceFile = name => name === file.fileName ? file : undefined
    return checker = ts.createProgram([file.fileName], options, host).getTypeChecker()
  }

  function referencedBinding(node: ts.Identifier) {
    const binding = bindings.get(node.text)
    if (!binding) return

    const checker = getChecker()
    const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node)
    if (symbol && symbol === checker.getSymbolAtLocation(binding.name)) return binding
  }

  function isClientScriptCall(node: ts.CallExpression) {
    return ts.isIdentifier(node.expression) && node.expression.text === 'js' && !getChecker().getSymbolAtLocation(node.expression)
  }

  const lifecycle = new Set<string>()
  for (const [name, binding] of bindings) {
    const call = binding.declaration?.initializer
    if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) ||
      call.expression.text !== 'action' || getChecker().getSymbolAtLocation(call.expression)) continue
    const [handler, options] = call.arguments
    if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) ||
      call.arguments.length > 2 || (options && !ts.isObjectLiteralExpression(options))) {
      throw new Error(`Invalid action "${name}". Use action(fn, { render: false, parallel: true }) with an inline function.`)
    }
    const modes = { render: true, parallel: false }
    for (const option of options?.properties ?? []) {
      if (!ts.isPropertyAssignment(option) || !(ts.isIdentifier(option.name) || ts.isStringLiteral(option.name)) ||
        (option.name.text !== 'render' && option.name.text !== 'parallel') ||
        ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(option.initializer.kind)) {
        throw new Error(`Invalid option in action "${name}". Use literal booleans for render and parallel.`)
      }
      modes[option.name.text] = option.initializer.kind === ts.SyntaxKind.TrueKeyword
    }
    binding.handler = handler
    actionModes.set(name, modes)
  }
  const clientScripts: Array<{ call: ts.CallExpression, callback: ts.ArrowFunction | ts.FunctionExpression }> = []
  function collectClientScripts(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (lifecycleNames.includes(node.expression.text) || effectNames.includes(node.expression.text)) &&
      !getChecker().getSymbolAtLocation(node.expression)) lifecycle.add(node.expression.text)
    if (ts.isCallExpression(node) && isClientScriptCall(node)) {
      const callback = node.arguments[0]
      if (!callback || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))) {
        throw new Error('js() expects an inline callback followed by any arguments to pass to the browser.')
      }
      let context: ts.Node = node.parent
      while (!ts.isSourceFile(context) && !ts.isFunctionLike(context)) context = context.parent
      if (ts.isSourceFile(context)) throw new Error('Call js() from a server handler.')

      clientScripts.push({ call: node, callback })
      for (const argument of node.arguments.slice(1)) collectClientScripts(argument)
      return
    }
    ts.forEachChild(node, collectClientScripts)
  }
  collectClientScripts(file)

  function usesServerImport(binding: Binding, serverActions?: Set<string>, visited = new Set<Binding>()): boolean {
    if (serverActions?.has(binding.name.text) || binding.isState || visited.has(binding)) return false
    if (binding.isUpload) return true
    if (ts.isImportDeclaration(binding.statement)) {
      const { moduleSpecifier } = binding.statement
      return ts.isStringLiteral(moduleSpecifier) && isServerImport(moduleSpecifier.text)
    }

    const source = binding.handler ?? binding.declaration?.initializer
    if (!source) return false

    visited.add(binding)
    function findServerImport(node: ts.Node): true | undefined {
      if (ts.isTypeNode(node)) return
      if (ts.isIdentifier(node)) {
        const dependency = referencedBinding(node)
        if (dependency && usesServerImport(dependency, serverActions, visited)) return true
      }
      return ts.forEachChild(node, findServerImport)
    }
    return findServerImport(source) === true
  }

  function usesState(name: string, visited = new Set<string>()): boolean {
    if (stateNames.has(name)) return true
    if (visited.has(name)) return false
    visited.add(name)

    const binding = bindings.get(name)
    const source = binding?.handler?.body ?? binding?.declaration?.initializer
    if (!source) return false
    const checker = getChecker()

    function reads(node: ts.Node): true | undefined {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '$state' && stateNames.has(node.name.text)) return true
      if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '$state' &&
        ts.isStringLiteral(node.argumentExpression) && stateNames.has(node.argumentExpression.text)) return true
      if (ts.isIdentifier(node)) {
        const binding = bindings.get(node.text)
        const symbol = checker.getSymbolAtLocation(node)
        if (binding && symbol && symbol === checker.getSymbolAtLocation(binding.name) && usesState(node.text, visited)) return true
      }
      return ts.forEachChild(node, reads)
    }
    return reads(source) === true
  }

  function canReplay(name: string, visited = new Set<string>()): boolean {
    if (stateNames.has(name) || visited.has(name)) return true
    const binding = bindings.get(name)
    if (!binding) return name === 'paginate' || vueAutoImports.has(name) || expressionGlobals.has(name)
    if (ts.isImportDeclaration(binding.statement)) {
      return ts.isStringLiteral(binding.statement.moduleSpecifier) && binding.statement.moduleSpecifier.text === 'vue'
    }
    const initializer = binding.declaration?.initializer ?? binding.handler?.body
    if (!initializer) return false

    visited.add(name)
    const checker = getChecker()
    function readsServerValue(node: ts.Node): true | undefined {
      if (ts.isTypeNode(node)) return
      if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
        const symbol = checker.getSymbolAtLocation(node)
        const dependency = bindings.get(node.text)
        if (dependency && symbol && symbol === checker.getSymbolAtLocation(dependency.name)) {
          if (!canReplay(node.text, visited)) return true
        } else if (serverValues.has(node.text) || (!symbol && node.text !== '$state' && !canReplay(node.text, visited))) {
          return true
        }
      }
      return ts.forEachChild(node, readsServerValue)
    }
    return !readsServerValue(initializer)
  }

  function clientCode(
    references: Set<string>,
    eventReferences: Set<string>,
    fromTemplate: Set<string>,
    renders: string[],
    lists: string[],
    children: string[],
    helpers: Set<string>,
    autoComponents: Map<string, string>,
  ) {
    const publicState = new Set([...models.keys(), ...queryNames, ...[...fromTemplate].filter(name => stateNames.has(name))])
    const serverActions = new Set([...actionModes.keys(), ...[...exposedActions].filter(name => bindings.get(name)?.handler)])
    const checker = getChecker()
    const selected = new Set<Binding>()
    const stateRefs = new Set<string>()
    const autoImports = new Set<string>()
    let needsPagination = references.has('paginate') && !bindings.has('paginate')

    const eventBindings = new Set<Binding>()
    function registerHandler(binding: Binding) {
      if (binding.isState || eventBindings.has(binding)) return
      eventBindings.add(binding)
      if (binding.handler) {
        serverActions.add(binding.name.text)
        return
      }

      function registerReference(node: ts.Node) {
        if (ts.isIdentifier(node)) {
          const dependency = referencedBinding(node)
          if (dependency) registerHandler(dependency)
        } else if (ts.isShorthandPropertyAssignment(node)) {
          registerReference(node.name)
        } else if (ts.isPropertyAssignment(node)) {
          registerReference(node.initializer)
        } else if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) {
          ts.forEachChild(node, registerReference)
        }
      }
      if (binding.declaration?.initializer) registerReference(binding.declaration.initializer)
    }
    for (const name of eventReferences) {
      const binding = bindings.get(name)
      if (binding) registerHandler(binding)
    }

    function select(binding: Binding) {
      if (selected.has(binding) || serverActions.has(binding.name.text)) return
      if (binding.isState) {
        publicState.add(binding.name.text)
        stateRefs.add(binding.name.text)
        return
      }
      if (usesServerImport(binding, serverActions)) {
        throw new Error(`The client template references server-only binding "${binding.name.text}". Call it from a named server action.`)
      }

      selected.add(binding)
      if (!ts.isImportDeclaration(binding.statement)) {
        visit(binding.declaration ?? binding.statement)
      }
    }

    function captureDraftState(node: ts.Node) {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '$state') {
        if (stateNames.has(node.name.text)) publicState.add(node.name.text)
      } else if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '$state') {
        if (ts.isStringLiteral(node.argumentExpression) && stateNames.has(node.argumentExpression.text)) {
          publicState.add(node.argumentExpression.text)
        }
      }
    }

    function visit(node: ts.Node) {
      if (ts.isTypeNode(node)) return
      if (ts.isCallExpression(node) && isClientScriptCall(node)) throw new Error('Call js() from a server handler.')
      captureDraftState(node)
      if (ts.isIdentifier(node)) {
        const binding = referencedBinding(node)
        if (binding) select(binding)
        else if (!checker.getSymbolAtLocation(node)) {
          if (node.text === 'paginate') needsPagination = true
          else if (vueAutoImports.has(node.text)) autoImports.add(node.text)
        }
      }
      ts.forEachChild(node, visit)
    }

    function visitDraftState(node: ts.Node) {
      captureDraftState(node)
      ts.forEachChild(node, visitDraftState)
    }
    visitDraftState(file)

    for (const name of references) {
      const binding = bindings.get(name)
      if (binding) select(binding)
    }

    for (const { callback } of clientScripts) {
      function validateScope(node: ts.Node) {
        if (ts.isTypeNode(node)) return
        if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
          const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(node.parent)
            : checker.getSymbolAtLocation(node)
          const declaration = symbol?.valueDeclaration
          if (declaration && (declaration.pos < callback.pos || declaration.end > callback.end) && !referencedBinding(node)) {
            throw new Error(`The js() callback captures "${node.text}" from the server. Pass it as an argument to js().`)
          }
        }
        ts.forEachChild(node, validateScope)
      }
      validateScope(callback)
      visit(callback)
    }

    const imports = new Set<string>()
    const declarations: string[] = []

    for (const [name, path] of autoComponents) {
      if (references.has(name)) imports.add(`import ${name} from ${JSON.stringify(path)}`)
    }
    for (const binding of bindings.values()) {
      if (!selected.has(binding)) continue

      if (ts.isImportDeclaration(binding.statement)) {
        imports.add(binding.statement.getText(file))
      } else if (binding.declaration) {
        const list = binding.declaration.parent as ts.VariableDeclarationList
        declarations.push(`${variableKeyword(list)} ${binding.declaration.getText(file)}`)
      } else {
        declarations.push(binding.statement.getText(file))
      }
    }

    if (stateRefs.size) imports.add(`import { toRef as __clientStateRef } from 'vue'`)
    if (autoImports.size) imports.add(`import { ${[...autoImports].join(', ')} } from 'vue'`)
    if (needsPagination) imports.add('import { paginate } from "#server-action-pagination"')
    const directiveHelper = 'withDirectives as _withDirectives'
    const vueHelpers = [...helpers].filter(helper => helper !== directiveHelper)
    if (helpers.has(directiveHelper)) imports.add(`import { captureModelDirectives as _withDirectives } from '#server-action-model'`)
    if (vueHelpers.length) imports.add(`import { ${vueHelpers.join(', ')} } from 'vue'`)
    const refs = [...stateRefs].map(name => `const ${name} = __clientStateRef(__serverState, ${JSON.stringify(name)})`)
    const actions = [...serverActions].map(name => `const ${name} = (...args: unknown[]) => __dispatch(${JSON.stringify(name)}, args)`)
    const exposed = [...references].flatMap(name => {
      const binding = bindings.get(name)
      const property = `[${JSON.stringify(name)}]`
      const getter = `get ${property}() { return ${name} }`
      if (!binding) return autoComponents.has(name) || (name === 'paginate' && needsPagination) ? [getter] : []
      if (binding.isState) return []
      const mutable = binding.declaration && ((binding.declaration.parent as ts.VariableDeclarationList).flags & ts.NodeFlags.Let)
      return mutable && !serverActions.has(name) ? [getter, `set ${property}(value) { ${name} = value }`] : [getter]
    })
    const renderNames = renders.map((_render, index) => `__renderEvent${index}`)
    const listNames = lists.map((_render, index) => `__renderList${index}`)
    const childNames = children.map((_render, index) => `__renderChild${index}`)
    const code = [
      ...imports,
      ...renders,
      ...lists,
      ...children,
      'export default function createHandlers($state: Record<string, unknown>, __dispatch: (action: string, args: unknown[]) => unknown, __serverState: Record<string, unknown>, $refs: Record<string, unknown>) {',
      ...refs, ...actions, ...declarations,
      `return { actions: ${JSON.stringify([...serverActions])}, bindings: { ${exposed.join(', ')} }, renders: [${renderNames.join(', ')}], lists: [${listNames.join(', ')}], children: [${childNames.join(', ')}], scripts: [${clientScripts.map(({ callback }) => callback.getText(file)).join(', ')}] }`,
      '}',
    ].join('\n')
    return { publicState, serverActions, directState: stateRefs, code: ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
      fileName: lang === 'tsx' || lang === 'jsx' ? 'component.tsx' : 'component.ts',
    }).outputText }
  }

  function rewriteServerScript(publicState: Set<string>, uploads: Set<string>, replace: (start: number, end: number, replacement: string) => void) {
    for (const [name] of actionModes) {
      const { declaration, handler } = bindings.get(name)!
      const initializer = declaration!.initializer!
      replace(initializer.getStart(file), handler!.getStart(file), '')
      replace(handler!.end, initializer.end, '')
    }
    for (const [index, { call, callback }] of clientScripts.entries()) {
      replace(call.expression.getStart(file), call.expression.end, '__serverActions.queueClientCall')
      replace(callback.getStart(file), callback.end, String(index))
    }

    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          if (!initializer || !ts.isIdentifier(name)) continue
          // Vue must see defineModel() at the top level to compile its prop and ref.
          if (models.has(name.text)) {
            replace(statement.end, statement.end, `\n__serverActions.bindModel(${JSON.stringify(name.text)}, ${name.text})\n`)
            continue
          }
          const method = uploads.has(name.text) ? 'bindUpload' : publicState.has(name.text) ? 'bind' : undefined
          if (!method) continue
          const start = initializer.getStart(file)
          replace(start, start, `__serverActions.${method}(${JSON.stringify(name.text)}, `)
          replace(initializer.end, initializer.end, ')')
        }
      }
    }
  }

  function clientChildReference(name: string) {
    return name === '$state' || bindings.has(name) &&
      (Boolean(bindings.get(name)?.handler) || usesState(name) && canReplay(name))
  }

  return { models, hasSession, stateNames, queryNames, uploadNames, serverValues, componentImports, lifecycle, exposedActions, actionModes,
    isHandler: (name: string) => Boolean(bindings.get(name)?.handler),
    hasBinding: (name: string) => bindings.has(name) || serverValues.has(name),
    usesState, isServerOnly(name: string) {
      const binding = bindings.get(name)
      return binding ? usesServerImport(binding) : false
    }, clientChildReference, clientCode, rewriteServerScript }
}

function variableKeyword(list: ts.VariableDeclarationList) {
  if (list.flags & ts.NodeFlags.Const) return 'const'
  if (list.flags & ts.NodeFlags.Let) return 'let'
  return 'var'
}
