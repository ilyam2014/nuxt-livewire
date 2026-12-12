import { watch } from 'vue'
import { isModelPath, type ModelPath } from './live-model.client.js'

export const modelSelector = '[data-server-state][data-server-models][data-livewire-models]'

interface ModelInstance {
  draft: Record<string, unknown>
  locked: Set<string>
}

function readPath(root: unknown, path: (string | number)[]) {
  let value = root
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return
    value = Reflect.get(value, key)
  }
  return value
}

// Keep drafts separate so each component can reconcile its own in-flight edits.
// Comparing JSON snapshots also prevents echoed writes and shared nested proxies.
export function linkModels(root: HTMLElement, parent: ModelInstance, child: ModelInstance, sync: (path: ModelPath) => void) {
  const fields = JSON.parse(root.dataset.serverModels!) as Record<string, string>
  const bindings = JSON.parse(root.dataset.livewireModels!) as unknown
  const stop: Array<() => void> = []
  if (Array.isArray(bindings)) {
    for (const binding of bindings) {
      const path = binding?.path
      const name = binding?.name
      if (!isModelPath(path) || !path.length || typeof name !== 'string' || !Object.hasOwn(fields, name)) continue
      const field = fields[name]!
      if (!Object.hasOwn(parent.draft, path[0]) || parent.locked.has(path[0]) || child.locked.has(field)) continue
      const readParent = () => JSON.stringify(readPath(parent.draft, path))
      const readChild = () => JSON.stringify(child.draft[field])
      stop.push(watch(readParent, value => {
        if (value !== undefined && value !== readChild()) child.draft[field] = JSON.parse(value)
      }, { immediate: true, flush: 'sync' }))
      stop.push(watch(readChild, value => {
        if (value === undefined || value === readParent()) return
        const target = readPath(parent.draft, path.slice(0, -1))
        const key = path.at(-1)!
        if (!target || typeof target !== 'object' || !Object.hasOwn(target, key)) return
        Reflect.set(target, key, JSON.parse(value))
        if (binding.live) sync(path)
      }, { flush: 'sync' }))
    }
  }
  return () => stop.forEach(dispose => dispose())
}
