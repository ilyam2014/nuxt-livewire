import { createRenderer, defineComponent, h, nodeOps, patchProp, shallowRef, type AppContext, type VNode } from 'vue'
import { manageList } from './server-dom.client.js'

export function mountServerList(start: HTMLElement, end: HTMLElement, view: () => VNode, appContext: AppContext) {
  const host = document.createElement('div')
  const renderView = shallowRef(view)
  const renderer = createRenderer<Node, Element>({
    ...nodeOps,
    patchProp,
    insert(node, parent, anchor) {
      if (parent === host && end.parentNode) end.parentNode.insertBefore(node, anchor ?? end)
      else nodeOps.insert(node, parent, anchor)
    },
    insertStaticContent(content, parent, anchor, namespace, first, last) {
      if (parent === host && end.parentElement) return nodeOps.insertStaticContent!(content, end.parentElement, anchor ?? end, namespace, first, last)
      return nodeOps.insertStaticContent!(content, parent, anchor, namespace, first, last)
    },
  })

  const serverNodes: Node[] = []
  for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) serverNodes.push(node)
  const parent = end.parentElement
  const scopeId = parent?.getAttributeNames().find(name => name.startsWith('data-v-'))
  const component = defineComponent({ setup: () => () => renderView.value() })
  const vnode = h(scopeId ? { ...component, __scopeId: scopeId } : component)
  vnode.appContext = appContext
  renderer.render(vnode, host)

  for (const node of serverNodes) node.parentNode?.removeChild(node)
  const unmanage = manageList(start, end)
  return {
    update(view: () => VNode) {
      renderView.value = view
    },
    stop() {
      unmanage()
      renderer.render(null, host)
    },
  }
}
