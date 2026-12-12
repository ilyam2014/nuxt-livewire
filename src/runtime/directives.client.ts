type Confirmation = [prompt: boolean, message: string]
type Offline = [mode: 'class' | 'attr' | 'show', remove: boolean, value: string]

export function confirmEvent(binding: unknown, handler: unknown) {
  const [prompt, message] = binding as Confirmation
  return (event: Event) => {
    const text = String(message)
    const split = text.lastIndexOf('|')
    const accepted = prompt
      ? split > 0 && split < text.length - 1 && window.prompt(text.slice(0, split)) === text.slice(split + 1)
      : window.confirm(text)
    if (!accepted) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    for (const fn of Array.isArray(handler) ? handler : [handler]) fn(event)
  }
}

export function applyOffline(element: Element, binding: unknown, offline: boolean, props: Record<string, unknown>) {
  const [mode, remove, value] = binding as Offline
  const active = offline !== remove
  if (mode === 'class') {
    for (const name of String(value).split(/\s+/).filter(Boolean)) element.classList.toggle(name, active)
  } else if (mode === 'attr') {
    if (!/^(disabled|readonly|required|inert|hidden|aria-[\w-]+|data-[\w-]+)$/i.test(value)) {
      throw new Error('Invalid v-offline.attr name')
    }
    element.toggleAttribute(value, active || (!remove && !!props[value]))
  } else {
    element.toggleAttribute('hidden', !active)
  }
}
