import { camelize } from 'vue'

// Only bound models are kept in sync by the browser. A change to an ordinary
// prop, including an unbound defineModel prop, still needs a fresh island.
export function stableIslandProps(props: Record<string, unknown>, models?: Record<string, string>) {
  const entries = Object.entries(props)
  const metadata = props['data-livewire-models']
  if (typeof metadata !== 'string') return entries
  let bindings: unknown
  try {
    bindings = JSON.parse(metadata)
  } catch {
    return entries
  }
  if (!Array.isArray(bindings)) return entries
  const bound = new Set(bindings.map(binding => binding?.name))
  return entries.filter(([key]) => {
    const name = camelize(key)
    return !bound.has(name) || (models && !Object.hasOwn(models, name))
  })
}
