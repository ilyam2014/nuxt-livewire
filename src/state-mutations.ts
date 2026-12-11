import ts from 'typescript'

const mutatingMethods = new Set(['add', 'clear', 'copyWithin', 'delete', 'fill', 'pop', 'push', 'reverse', 'set', 'shift', 'sort', 'splice', 'unshift'])
const objectMutators = new Set(['assign', 'defineProperties', 'defineProperty', 'deleteProperty', 'set'])

export function hasStateMutation(handler: ts.FunctionLikeDeclaration, checker: ts.TypeChecker, states: Set<ts.Symbol>) {
  function resolveState(expression: ts.Expression, seen = new Set<ts.Symbol>()): boolean {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isNonNullExpression(expression) || ts.isSatisfiesExpression(expression)) {
      return resolveState(expression.expression, seen)
    }
    if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
      return resolveState(expression.expression, seen)
    }
    if (ts.isCallExpression(expression)) {
      const { expression: callee, arguments: args } = expression
      return ts.isIdentifier(callee) && ['unref', 'toValue'].includes(callee.text) && !!args[0] && resolveState(args[0], seen)
    }
    if (!ts.isIdentifier(expression)) return false

    const symbol = checker.getSymbolAtLocation(expression)
    if (!symbol || seen.has(symbol)) return false
    if (states.has(symbol)) return true

    seen.add(symbol)
    const declaration = symbol.valueDeclaration
    return !!declaration && ts.isVariableDeclaration(declaration) && !!declaration.initializer && resolveState(declaration.initializer, seen)
  }

  function isWriteTarget(expression: ts.Expression): boolean {
    if (ts.isIdentifier(expression)) {
      const symbol = checker.getSymbolAtLocation(expression)
      return !!symbol && states.has(symbol)
    }
    if (ts.isArrayLiteralExpression(expression)) return expression.elements.some(isWriteTarget)
    if (ts.isSpreadElement(expression) || ts.isParenthesizedExpression(expression)) return isWriteTarget(expression.expression)
    if (ts.isObjectLiteralExpression(expression)) {
      return expression.properties.some(property => ts.isPropertyAssignment(property) ? isWriteTarget(property.initializer)
        : ts.isSpreadAssignment(property) ? isWriteTarget(property.expression)
          : ts.isShorthandPropertyAssignment(property) && isWriteTarget(property.name))
    }
    return resolveState(expression)
  }

  function isMutatingCall(node: ts.CallExpression) {
    const callee = node.expression
    if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false

    const key = ts.isPropertyAccessExpression(callee) ? callee.name.text
      : ts.isStringLiteral(callee.argumentExpression) ? callee.argumentExpression.text : undefined
    if (!key) return false

    const receiver = callee.expression
    if (mutatingMethods.has(key) && resolveState(receiver)) return true
    const target = node.arguments[0]
    return !!target && objectMutators.has(key) && ts.isIdentifier(receiver) &&
      ['Object', 'Reflect'].includes(receiver.text) && !checker.getSymbolAtLocation(receiver) && resolveState(target)
  }

  function visit(node: ts.Node): boolean {
    if (node !== handler && ts.isFunctionLike(node)) return false
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && isWriteTarget(node.left)) return true
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && isWriteTarget(node.operand)) return true
    if (ts.isDeleteExpression(node) && isWriteTarget(node.expression)) return true
    if (ts.isCallExpression(node) && isMutatingCall(node)) return true
    return ts.forEachChild(node, child => visit(child) || undefined) === true
  }

  return visit(handler)
}
