export type ModelPath = [string, ...(string | number)[]]

export function isModelPath(value: unknown): value is ModelPath {
  return Array.isArray(value) && typeof value[0] === 'string' && value.every(key =>
    (typeof key === 'string' || (typeof key === 'number' && Number.isFinite(key))) && key !== '__proto__')
}

export function snapshotValue(value: string | undefined): unknown {
  return value === undefined ? undefined : JSON.parse(value)
}

export function collectLiveChanges(state: Record<string, unknown>, baseline: Map<string, string | undefined>, paths: ModelPath[]) {
  const changes = new Map<string, unknown>()
  for (const [name, ...keys] of paths) {
    if (!baseline.has(name) || !Object.hasOwn(state, name)) continue

    const confirmed = changes.has(name) ? changes.get(name) : snapshotValue(baseline.get(name))
    const local = keys.reduce<unknown>((value, key) => property(value, key), state[name])
    changes.set(name, replaceAtPath(confirmed, keys, local))
  }
  return Object.fromEntries([...changes].filter(([name, value]) => JSON.stringify(value) !== baseline.get(name)))
}

// Rebase edits that were not in the request onto the server response.
export function preserveLocalEdits(confirmed: unknown, submitted: unknown, local: unknown): unknown {
  if (JSON.stringify(submitted) === JSON.stringify(local)) return confirmed

  if (isRecord(confirmed) && isRecord(submitted) && isRecord(local)) {
    const merged = Object.assign(Object.create(null) as Record<string, unknown>, confirmed)
    for (const key of new Set([...Object.keys(submitted), ...Object.keys(local)])) {
      if (JSON.stringify(property(submitted, key)) === JSON.stringify(property(local, key))) continue
      if (Object.hasOwn(local, key)) merged[key] = preserveLocalEdits(property(confirmed, key), property(submitted, key), local[key])
      else delete merged[key]
    }
    return merged
  }

  if (Array.isArray(confirmed) && Array.isArray(submitted) && Array.isArray(local) &&
    confirmed.length === submitted.length && submitted.length === local.length) {
    return local.map((value, index) => preserveLocalEdits(confirmed[index], submitted[index], value))
  }

  return local
}

function replaceAtPath(value: unknown, keys: (string | number)[], update: unknown): unknown {
  const [key, ...rest] = keys
  if (key === undefined) return update

  const current = property(value, key)
  const copy = Array.isArray(value) ? [...value] : Object.assign(Object.create(null), isRecord(value) ? value : {})
  copy[key] = replaceAtPath(current, rest, update)
  return copy
}

function property(value: unknown, key: string | number) {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string | number, unknown>)[key] : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
