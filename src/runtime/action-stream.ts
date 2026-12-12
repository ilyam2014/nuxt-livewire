export const streamMediaType = 'application/x-ndjson'
export const streamName = /^[\w.-]+$/

export interface StreamChunk {
  name: string
  content: string
  replace: boolean
}

export type StreamFrame =
  | { type: 'chunk', chunk: StreamChunk }
  | { type: 'result', status: number, data: unknown }
  | { type: 'error', status: number }

export async function readActionResponse(response: Response, receive: (chunk: StreamChunk) => void) {
  const { status } = response
  if (response.headers.get('content-type')?.split(';')[0] !== streamMediaType) {
    return { status, data: response.ok || status === 422 ? await response.json() as unknown : undefined }
  }
  if (!response.body) throw new Error('Empty action stream')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  let result: { status: number, data?: unknown } | undefined
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = value.split('\n')
      lines[0] = pending + lines[0]
      pending = lines.pop()!
      for (const line of lines) {
        if (result) throw new Error('Unexpected data after action result')
        const frame = JSON.parse(line) as StreamFrame
        if (frame.type === 'chunk') receive(frame.chunk)
        else if (frame.type === 'result' || frame.type === 'error') result = frame
        else throw new Error('Unknown action stream frame')
      }
    }
    if (!result || pending) throw new Error('Incomplete action stream')
    return result
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}
