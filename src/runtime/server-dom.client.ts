export const listSelector = 'template[data-server-loop]'
export const childSelector = '[data-server-child]'
const fragmentRevisions = new WeakMap<Element, number>()

export function islandName(element: Element, owner: string) {
  const target = element.closest<HTMLElement>('[data-livewire-island]')
  return target?.dataset.livewireOwner === owner ? target.dataset.livewireIsland : undefined
}

export function findIsland(root: ParentNode, owner: string, name: string) {
  for (const target of root.querySelectorAll<HTMLElement>('[data-livewire-island]')) {
    if (target.dataset.livewireIsland === name && target.dataset.livewireOwner === owner) return target
  }
}

const managedLists = new WeakMap<Node, Node>()
const managedChildren = new WeakSet<Element>()

export function findListEnd(start: Node) {
  if (!(start instanceof HTMLTemplateElement) || !start.matches(listSelector)) return

  const index = start.getAttribute('data-server-loop')
  for (let sibling = start.nextSibling; sibling; sibling = sibling.nextSibling) {
    if (sibling instanceof HTMLTemplateElement && sibling.getAttribute('data-server-loop-end') === index) return sibling
  }
}

export function manageList(start: Node, end: Node) {
  managedLists.set(start, end)
  return () => managedLists.delete(start)
}

export function manageChild(host: Element) {
  managedChildren.add(host)
  return () => managedChildren.delete(host)
}

export function patchServerDom(current: Element, next: Element, revision: number, island = current.getAttribute('data-server-island')) {
  // A slow full response must not undo a newer partial render, or vice versa.
  if (current.hasAttribute('data-livewire-island')) {
    if ((fragmentRevisions.get(current) ?? 0) >= revision) return
    fragmentRevisions.set(current, revision)
  }
  const ignore = current.getAttribute('data-livewire-ignore')
  if (ignore === 'all') return
  if (ignore !== 'self') patchAttributes(current, next)
  // A stream owns its text across renders of the same target.
  if (managedChildren.has(current) || next.hasAttribute('data-livewire-stream')) return

  const children = [...next.childNodes]
  let cursor = current.firstChild
  for (let index = 0; index < children.length; index++) {
    const incoming = children[index]!
    const incomingEnd = findListEnd(incoming)
    if (!sameNode(cursor, incoming)) {
      const key = nodeKey(incoming)
      let candidate = cursor ? afterNode(cursor) : null
      while (key !== null && candidate && !sameNode(candidate, incoming)) candidate = afterNode(candidate)

      if (candidate && sameNode(candidate, incoming)) {
        moveBefore(current, candidate, managedLists.get(candidate) ?? findListEnd(candidate), cursor)
        cursor = candidate
      } else {
        moveBefore(current, incoming, incomingEnd, cursor)
        if (incomingEnd) index = children.indexOf(incomingEnd, index + 1)
        continue
      }
    }

    if (!cursor) continue
    const currentEnd = managedLists.get(cursor)
    if (currentEnd && incomingEnd && cursor instanceof Element && incoming instanceof Element) {
      patchAttributes(cursor, incoming)
      index = children.indexOf(incomingEnd, index + 1)
      cursor = currentEnd.nextSibling
    } else {
      if (cursor instanceof Element && incoming instanceof Element) {
        // A nested island with the same input has its own server snapshot and local draft.
        const nestedIsland = cursor.getAttribute('data-server-island')
        if (!nestedIsland || nestedIsland === island) patchServerDom(cursor, incoming, revision, island)
      }
      else if (cursor.nodeValue !== incoming.nodeValue) cursor.nodeValue = incoming.nodeValue
      cursor = cursor.nextSibling
    }
  }

  while (cursor) {
    const remaining = cursor.nextSibling
    current.removeChild(cursor)
    cursor = remaining
  }
}

function patchAttributes(current: Element, next: Element) {
  for (const name of current.getAttributeNames()) {
    if (!next.hasAttribute(name) && !name.startsWith('data-island-') && !name.startsWith('data-v-')) {
      current.removeAttribute(name)
    }
  }
  for (const { name, value } of next.attributes) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value)
  }
}

function afterNode(node: Node) {
  return (managedLists.get(node) ?? node).nextSibling
}

function moveBefore(parent: Element, start: Node, end: Node | undefined, anchor: Node | null) {
  if (!end || end.parentNode !== start.parentNode) {
    parent.insertBefore(start, anchor)
    return
  }

  const fragment = document.createDocumentFragment()
  let node: Node | null = start
  while (node) {
    const next: Node | null = node.nextSibling
    fragment.appendChild(node)
    if (node === end) break
    node = next
  }
  parent.insertBefore(fragment, anchor)
}

function nodeKey(node: Node) {
  if (!(node instanceof Element)) return null
  const fragment = node.getAttribute('data-livewire-island')
  if (fragment !== null) return 'fragment:' + fragment
  const ignored = node.getAttribute('data-livewire-ignore')
  if (ignored) return 'ignore:' + node.getAttribute('data-livewire-ignore-id') + ':' + (node.getAttribute('data-server-event-key') ?? '')
  const stream = node.getAttribute('data-livewire-stream')
  if (stream) return `stream:${stream}:${node.getAttribute('data-server-event-key') ?? node.id}`
  const child = node.getAttribute('data-server-child')
  if (child !== null) return `child:${child}:${node.getAttribute('data-server-child-key') ?? ''}`
  const start = node.getAttribute('data-server-loop')
  if (start !== null) return `loop:${start}`
  const end = node.getAttribute('data-server-loop-end')
  if (end !== null) return `loop-end:${end}`
  const island = node.getAttribute('data-server-island')
  if (island !== null) return `island:${island}`
  return node.getAttribute('data-server-event-key') ?? node.getAttribute('id')
}

function sameNode(current: Node | null, incoming: Node) {
  if (!current || current.nodeType !== incoming.nodeType) return false
  if (!(current instanceof Element) || !(incoming instanceof Element)) return true

  const key = nodeKey(incoming)
  return current.tagName === incoming.tagName && current.namespaceURI === incoming.namespaceURI &&
    nodeKey(current) === key && (key !== null || current.getAttribute('data-server-events') === incoming.getAttribute('data-server-events'))
}
