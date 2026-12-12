import { createError, readBody } from 'nuxt/server'

interface ActionBody {
  id?: unknown
  action?: unknown
  island?: unknown
  changes?: unknown
  args?: unknown
  background?: unknown
  parallel?: unknown
}

const maxFileBytes = 10 * 1024 * 1024
const maxRequestBytes = maxFileBytes + 1024 * 1024
const maxFiles = 10

export async function readActionBody(event: Parameters<typeof readBody>[0]) {
  const contentType = event.req.headers.get('content-type') ?? ''
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase()
  const files = new Map<string, File[]>()
  if (mediaType === 'application/json') {
    return { body: await readBody<ActionBody | null>(event), files }
  }
  if (mediaType !== 'multipart/form-data') throw createError({ status: 415 })
  if (!event.req.body) throw createError({ status: 400 })
  if (Number(event.req.headers.get('content-length')) > maxRequestBytes) throw createError({ status: 413 })

  let bytes = 0
  const stream = event.req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > maxRequestBytes) throw createError({ status: 413 })
      controller.enqueue(chunk)
    },
  }))
  let form: FormData
  let body: ActionBody | null
  try {
    form = await new Response(stream, { headers: { 'content-type': contentType } }).formData()
    const [payload, extra] = form.getAll('payload')
    if (typeof payload !== 'string' || extra !== undefined) throw new Error('Invalid payload')
    body = JSON.parse(payload) as ActionBody | null
  } catch {
    throw createError({ status: bytes > maxRequestBytes ? 413 : 400 })
  }

  let count = 0
  let fileBytes = 0
  for (const [field, file] of form) {
    if (field === 'payload') continue
    const key = /^upload:(.+)$/.exec(field)?.[1]
    if (!key || typeof file === 'string') throw createError({ status: 400 })
    count++
    fileBytes += file.size
    if (count > maxFiles || fileBytes > maxFileBytes) throw createError({ status: 413 })
    const group = files.get(key)
    if (group) group.push(file)
    else files.set(key, [file])
  }
  return { body, files }
}
