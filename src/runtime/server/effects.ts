import { Buffer } from 'node:buffer'
import { streamName, type StreamChunk } from '../action-stream.ts'

export interface Redirect {
  url: string
  replace: boolean
  external: boolean
}

export interface Download {
  name: string
  type: string
  base64: string
}

export interface ActionEffects {
  redirect?: Redirect
  download?: Download
}

export function createActionEffects(send: (chunk: StreamChunk) => void) {
  const effects: ActionEffects = {}

  function stream(name: string, content: string, { replace = false } = {}) {
    if (typeof name !== 'string' || !streamName.test(name) || typeof content !== 'string' || typeof replace !== 'boolean') {
      throw new Error('stream() expects a channel name and text content')
    }
    send({ name, content, replace })
  }

  function redirect(url: string, { replace = false, external = false } = {}) {
    if (typeof url !== 'string' || /[\\\u0000-\u001f\u007f]/.test(url) ||
      (external ? !/^https?:\/\/[^/]/i.test(url) : !/^\/(?!\/)/.test(url))) {
      throw new Error('Use an application path starting with / or an explicit external HTTP(S) URL')
    }
    if (external) new URL(url)
    effects.redirect = { url, replace, external }
  }

  function download(name: string, content: string | Uint8Array | ArrayBuffer, type?: string) {
    if (typeof name !== 'string' || !name.trim() || /^\.\.?$/.test(name) || /[\\/\u0000-\u001f\u007f]/.test(name)) {
      throw new Error('download() expects a file name without a path')
    }
    const mime = type ?? (typeof content === 'string' ? 'text/plain;charset=utf-8' : 'application/octet-stream')
    if (!/^[\w.+-]+\/[\w.+-]+(?:;[\x20-\x7e]+)?$/.test(mime)) throw new Error('Invalid download MIME type')
    const bytes = typeof content === 'string' ? Buffer.from(content) : content instanceof ArrayBuffer
      ? Buffer.from(content) : Buffer.from(content.buffer, content.byteOffset, content.byteLength)
    if (bytes.length > 10 * 1024 * 1024) throw new Error('Downloads from an action are limited to 10 MiB')
    effects.download = { name, type: mime, base64: bytes.toString('base64') }
  }

  return { effects, api: { redirect, download, stream } }
}
