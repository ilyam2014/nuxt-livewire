// v-stream and v-island use literal names, including bare identifiers. Teach
// vue-tsc the same rule before it generates template property accesses.
module.exports = ({ modules }) => {
  const { NodeTypes } = modules['@vue/compiler-dom']
  function visit(node) {
    if (node.type === NodeTypes.ELEMENT) {
      for (const prop of node.props) {
        if (prop.type === NodeTypes.DIRECTIVE && (prop.name === 'stream' || prop.name === 'island')) prop.exp = undefined
      }
    }
    for (const child of node.branches ?? node.children ?? []) visit(child)
  }
  return {
    version: 2.1,
    order: -1,
    resolveEmbeddedCode(fileName, sfc, code) {
      if (!fileName.endsWith('.server.vue') || !code.id.startsWith('script_')) return
      if (sfc.template?.ast && /v-(stream|island)/.test(sfc.template.content)) visit(sfc.template.ast)
    },
  }
}
