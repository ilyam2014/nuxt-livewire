import { streamMediaType, type StreamChunk, type StreamFrame } from '../action-stream.ts'

interface ActionResult {
  status: number
  data: unknown
  cookies: string[]
}

// Race the first chunk against action completion. Ordinary actions retain their
// HTTP status, cookies and JSON body. Once headers have gone out, the last frame
// carries the status of the snapshot commit (including validation/conflicts).
export function runStreamableAction(run: (send: (chunk: StreamChunk) => void) => Promise<ActionResult>) {
  return new Promise<Response | ActionResult>((resolve, reject) => {
    let output: ReadableStreamDefaultController<Uint8Array> | undefined
    let closed = false
    const encoder = new TextEncoder()
    function write(frame: StreamFrame) {
      output?.enqueue(encoder.encode(JSON.stringify(frame) + '\n'))
    }
    function send(chunk: StreamChunk) {
      if (closed) return
      if (!output) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) { output = controller },
          cancel() { closed = true },
        })
        resolve(new Response(body, {
          headers: {
            'content-type': streamMediaType + '; charset=utf-8',
            'x-accel-buffering': 'no',
          },
        }))
      }
      write({ type: 'chunk', chunk })
    }
    run(send).then(result => {
      if (!output) return resolve(result)
      if (!closed) write({ type: 'result', status: result.status, data: result.data })
    }).catch(error => {
      if (!output) return reject(error)
      const status = error?.status ?? error?.statusCode
      if (!closed) write({ type: 'error', status: Number.isInteger(status) && status >= 400 && status < 600 ? status : 500 })
    }).finally(() => {
      if (!closed) output?.close()
      closed = true
    })
  })
}
