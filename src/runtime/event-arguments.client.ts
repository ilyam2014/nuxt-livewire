export function snapshotEventArguments(args: unknown[]) {
  return JSON.parse(JSON.stringify(args, (_key, value: unknown) => {
    if (value instanceof Event) return eventData(value)
    if (value instanceof Element) return elementData(value)
    if (value instanceof FormData) return [...value].filter(([, entry]) => typeof entry === 'string')
    return value
  })) as unknown[]
}

function elementData(element: EventTarget | null) {
  if (!(element instanceof Element)) return null

  const data = {
    id: element.id,
    tagName: element.tagName,
    name: element.getAttribute('name'),
    type: element.getAttribute('type'),
  }
  if (element instanceof HTMLInputElement) return { ...data, value: element.value, checked: element.checked }
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement || element instanceof HTMLButtonElement) {
    return { ...data, value: element.value }
  }
  return data
}

function eventData(event: Event) {
  const data = {
    type: event.type,
    timeStamp: event.timeStamp,
    bubbles: event.bubbles,
    cancelable: event.cancelable,
    defaultPrevented: event.defaultPrevented,
    target: elementData(event.target),
    currentTarget: elementData(event.currentTarget),
  }
  if (event instanceof KeyboardEvent) {
    const { key, code, location, repeat, isComposing, altKey, ctrlKey, metaKey, shiftKey } = event
    return { ...data, key, code, location, repeat, isComposing, altKey, ctrlKey, metaKey, shiftKey }
  }
  if (event instanceof MouseEvent) {
    const { button, buttons, clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey } = event
    return { ...data, button, buttons, clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey, relatedTarget: elementData(event.relatedTarget) }
  }
  if (event instanceof InputEvent) return { ...data, data: event.data, inputType: event.inputType, isComposing: event.isComposing }
  if (event instanceof SubmitEvent) return { ...data, submitter: elementData(event.submitter) }
  if (event instanceof CustomEvent) return { ...data, detail: event.detail }
  return data
}
