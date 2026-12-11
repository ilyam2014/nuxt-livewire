export type QueryValue = string | number | boolean

export interface QueryBinding {
  key: string
  initial: QueryValue
}

export function readQueryValue(raw: string | null, initial: QueryValue): QueryValue {
  if (raw === null) return initial
  if (typeof initial === 'string') return raw
  if (typeof initial === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : initial

  const value = Number(raw)
  return raw.trim() && Number.isFinite(value) ? value : initial
}

export function matchesQueryType(initial: QueryValue, value: unknown): value is QueryValue {
  return typeof value === typeof initial && (typeof value !== 'number' || Number.isFinite(value))
}

export function updateQueryParameters(
  query: URLSearchParams,
  bindings: Record<string, QueryBinding>,
  previous: ReadonlyMap<string, string | undefined>,
  state: Record<string, unknown>,
) {
  for (const [name, { key, initial }] of Object.entries(bindings)) {
    const value = state[name]
    if (!matchesQueryType(initial, value) || previous.get(name) === JSON.stringify(value)) continue
    if (value === initial) query.delete(key)
    else query.set(key, String(value))
  }
}
