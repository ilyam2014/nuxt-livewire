import { watchEffect } from 'vue'

export function bindUpload(input: HTMLInputElement, key: string, files: Map<string, File[]>) {
  const select = () => {
    const selected = Array.from(input.files ?? [])
    if (selected.length) files.set(key, selected)
    else files.delete(key)
  }
  const form = input.form
  const onReset = (event: Event) => queueMicrotask(() => {
    if (!event.defaultPrevented && input.isConnected) select()
  })
  input.addEventListener('change', select)
  form?.addEventListener('reset', onReset)
  if (input.files?.length) select()

  const stop = watchEffect(() => {
    const selected = files.get(key)
    if (!selected?.length) {
      if (input.value) input.value = ''
      return
    }
    if (input.files?.length === selected.length && selected.every((file, index) => input.files?.[index] === file)) return

    const transfer = new DataTransfer()
    for (const file of selected) transfer.items.add(file)
    input.files = transfer.files
  })

  return () => {
    stop()
    input.removeEventListener('change', select)
    form?.removeEventListener('reset', onReset)
  }
}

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
