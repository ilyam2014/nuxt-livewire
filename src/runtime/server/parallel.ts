import type { Snapshot } from './snapshots.js'
import type { StateScope } from '../state-scope.js'

// Each state() call owns one slot, including private fields. Never replay a handler on conflict.
export function rebaseState(scope: StateScope, previous: Snapshot, latest: Snapshot) {
  const base = JSON.parse(previous.values) as unknown[]
  const remote = JSON.parse(latest.values) as unknown[]
  if (base.length !== remote.length || base.length !== scope.readers.length) return false
  for (const [index, read] of scope.readers.entries()) {
    const original = JSON.stringify(base[index])
    if (JSON.stringify(remote[index]) === original) continue
    if (JSON.stringify(read()) !== original) return false
    scope.writers[index]!(remote[index])
  }
  return true
}
