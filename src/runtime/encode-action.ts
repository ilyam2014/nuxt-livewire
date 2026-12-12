export function encodeAction(payload: unknown, files?: ReadonlyMap<string, File[]>) {
  const json = JSON.stringify(payload)
  if (!files?.size) return { body: json, headers: { 'content-type': 'application/json' } }
  const body = new FormData()
  body.set('payload', json)
  for (const [key, group] of files) {
    for (const file of group) body.append(`upload:${key}`, file)
  }
  return { body }
}
