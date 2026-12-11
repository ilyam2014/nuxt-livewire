import ts from 'typescript'
import { hasStateMutation } from './state-mutations.ts'

type FunctionValue = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction

interface Binding {
  name: ts.Identifier
  statement: ts.Statement
  declaration?: ts.VariableDeclaration
  handler?: FunctionValue
  isState?: boolean
}

const vueAutoImports = new Set(['computed', 'isRef', 'reactive', 'ref', 'shallowReactive', 'shallowRef', 'toRef', 'toRefs', 'unref'])

export function analyzeComponentScript(source: string, lang?: string) {
  const file = ts.createSourceFile(`component.${lang ?? 'js'}`, source, ts.ScriptTarget.Latest, true)
  const bindings = new Map<string, Binding>()
  const serverValues = new Set<string>()

  function recordServerValue(name: ts.BindingName) {
    if (ts.isIdentifier(name)) serverValues.add(name.text)
    else for (const element of name.elements) if (ts.isBindingElement(element)) recordServerValue(element.name)
  }

  for (const statement of file.statements) {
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
          ['defineProps', 'withDefaults', 'defineModel'].includes(initializer.expression.text)) {
          recordServerValue(name)
          continue
        }
        if (!ts.isIdentifier(name) || !initializer) continue

        const handler = ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) ? initializer : undefined
        const isState = ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) && initializer.expression.text === 'state'
        bindings.set(name.text, { name, statement, declaration, handler, isState })
      }
    } else if (ts.isImportDeclaration(statement) && statement.importClause) {
      const { name, namedBindings } = statement.importClause
      if (name) bindings.set(name.text, { name, statement })
      if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        bindings.set(namedBindings.name.text, { name: namedBindings.name, statement })
      } else if (namedBindings) {
        for (const specifier of namedBindings.elements) {
          bindings.set(specifier.name.text, { name: specifier.name, statement })
        }
      }
    }
  }

  const stateNames = new Set([...bindings].filter(([, binding]) => binding.isState).map(([name]) => name))
  let checker: ts.TypeChecker | undefined

  function getChecker() {
    if (checker) return checker
    const options = { noResolve: true, noLib: true, allowJs: true }
    const host = ts.createCompilerHost(options)
    host.getSourceFile = name => name === file.fileName ? file : undefined
    return checker = ts.createProgram([file.fileName], options, host).getTypeChecker()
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

  function clientCode(references: Set<string>, fromTemplate: Set<string>, renders: string[], lists: string[], helpers: Set<string>) {
    const publicState = new Set([...fromTemplate].filter(name => stateNames.has(name)))
    const serverActions = new Set<string>()
    const checker = getChecker()
    const stateSymbols = new Set<ts.Symbol>()
    for (const binding of bindings.values()) {
      const symbol = binding.isState && checker.getSymbolAtLocation(binding.name)
      if (symbol) stateSymbols.add(symbol)
    }
    const selected = new Set<Binding>()
    const stateRefs = new Set<string>()
    const autoImports = new Set<string>()

    function select(binding: Binding) {
      if (selected.has(binding) || serverActions.has(binding.name.text)) return
      if (binding.isState) {
        publicState.add(binding.name.text)
        stateRefs.add(binding.name.text)
        return
      }
      if (binding.handler && hasStateMutation(binding.handler, checker, stateSymbols)) {
        serverActions.add(binding.name.text)
        return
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
      captureDraftState(node)
      if (ts.isIdentifier(node)) {
        const binding = bindings.get(node.text)
        const symbol = checker.getSymbolAtLocation(node)
        if (binding && symbol && symbol === checker.getSymbolAtLocation(binding.name)) select(binding)
        if (!binding && !symbol && vueAutoImports.has(node.text)) autoImports.add(node.text)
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

    const imports = new Set<string>()
    const declarations: string[] = []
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
    const directiveHelper = 'withDirectives as _withDirectives'
    const vueHelpers = [...helpers].filter(helper => helper !== directiveHelper)
    if (helpers.has(directiveHelper)) imports.add(`import { captureModelDirectives as _withDirectives } from '#server-action-model'`)
    if (vueHelpers.length) imports.add(`import { ${vueHelpers.join(', ')} } from 'vue'`)
    const refs = [...stateRefs].map(name => `const ${name} = __clientStateRef(__serverState, ${JSON.stringify(name)})`)
    const actions = [...serverActions].map(name => `const ${name} = (...args: unknown[]) => __dispatch(${JSON.stringify(name)}, args)`)
    const exposed = [...references].flatMap(name => {
      const binding = bindings.get(name)
      if (!binding || binding.isState) return []

      const property = `[${JSON.stringify(name)}]`
      const getter = `get ${property}() { return ${name} }`
      const mutable = binding.declaration && ((binding.declaration.parent as ts.VariableDeclarationList).flags & ts.NodeFlags.Let)
      return mutable ? [getter, `set ${property}(value) { ${name} = value }`] : [getter]
    })
    const renderNames = renders.map((_render, index) => `__renderEvent${index}`)
    const listNames = lists.map((_render, index) => `__renderList${index}`)
    const code = [
      ...imports,
      ...renders,
      ...lists,
      'export default function createHandlers($state: Record<string, unknown>, __dispatch: (action: string, args: unknown[]) => unknown, __serverState: Record<string, unknown>) {',
      ...refs, ...actions, ...declarations,
      `return { bindings: { ${exposed.join(', ')} }, renders: [${renderNames.join(', ')}], lists: [${listNames.join(', ')}] }`,
      '}',
    ].join('\n')
    return { publicState, serverActions, directState: stateRefs, code: ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
      fileName: lang === 'tsx' || lang === 'jsx' ? 'component.tsx' : 'component.ts',
    }).outputText }
  }

  function rewriteServerScript(publicState: Set<string>, replace: (start: number, end: number, replacement: string) => void) {
    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) {
        const list = statement.declarationList
        const retained: string[] = []
        let changed = false
        for (const declaration of list.declarations) {
          const name = ts.isIdentifier(declaration.name) ? declaration.name.text : undefined
          if (name && declaration.initializer && publicState.has(name)) {
            const original = source.slice(declaration.getStart(file), declaration.initializer.getStart(file))
            retained.push(`${original}__serverActions.bind(${JSON.stringify(name)}, ${declaration.initializer.getText(file)})`)
            changed = true
          } else {
            retained.push(declaration.getText(file))
          }
        }
        if (!changed) continue

        const replacement = retained.length ? `${variableKeyword(list)} ${retained.join(', ')}\n` : ''
        replace(statement.getStart(file), statement.end, replacement)
      }
    }
  }

  return { stateNames, serverValues, usesState, clientCode, rewriteServerScript }
}

function variableKeyword(list: ts.VariableDeclarationList) {
  if (list.flags & ts.NodeFlags.Const) return 'const'
  if (list.flags & ts.NodeFlags.Let) return 'let'
  return 'var'
}
