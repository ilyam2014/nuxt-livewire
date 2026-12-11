import { patchProp, vModelCheckbox, vModelDynamic, vModelRadio, vModelText, type DirectiveArguments, type DirectiveBinding, type VNode } from 'vue'
import { isModelPath, type ModelPath } from './live-model.client.js'

const controlProps = ['type', 'multiple', 'value', 'true-value', 'false-value']

// The compiled fragment runs outside a Vue component render. Keep its directive bindings on the VNode.
export function captureModelDirectives(vnode: VNode, directives: DirectiveArguments) {
  vnode.dirs = directives.flatMap(([dir, value, arg, modifiers]) => dir && typeof dir !== 'function'
    ? [{ dir, value, arg, modifiers: modifiers ?? {}, instance: null, oldValue: undefined }]
    : [])
  return vnode
}

interface MountedModel {
  vnode: VNode
  binding: DirectiveBinding
  options: string
  controller: AbortController
}

export function updateFormModel(element: Element, vnode: VNode | undefined, previous?: MountedModel, onLive?: (path: ModelPath, delay?: number) => void): MountedModel | undefined {
  const compiled = vnode?.dirs?.[0]
  if (!vnode || !compiled) {
    previous?.controller.abort()
    return
  }

  for (const key of controlProps) {
    if (vnode.props && Object.hasOwn(vnode.props, key)) {
      const value = vnode.props[key]
      if (key === 'type' && element.getAttribute('type') === value) continue
      patchProp(element, key, previous?.vnode.props?.[key], value)
    }
  }

  if (element instanceof HTMLSelectElement) {
    for (const option of element.options) {
      const rawValue = option.getAttribute('data-server-option-value')
      if (rawValue !== null) patchProp(option, 'value', undefined, JSON.parse(rawValue))
    }
  }

  const inputType = element instanceof HTMLInputElement ? element.type : undefined
  if (inputType === 'file') {
    previous?.controller.abort()
    return
  }

  const path = vnode.props?.['data-server-live-path']
  const delay = vnode.props?.['data-server-live-delay']
  const assign = vnode.props?.['onUpdate:modelValue']
  if (onLive && isModelPath(path) && typeof assign === 'function') {
    vnode.props = {
      ...vnode.props,
      'onUpdate:modelValue'(value: unknown) {
        assign(value)
        onLive(path, delay)
      },
    }
  }

  let directive = compiled.dir
  if (directive === vModelDynamic) {
    directive = inputType === 'checkbox' ? vModelCheckbox : inputType === 'radio' ? vModelRadio : vModelText
  }
  const options = JSON.stringify([inputType === 'number', compiled.modifiers])
  const binding: DirectiveBinding = { ...compiled, dir: directive, oldValue: previous?.binding.value }
  vnode.el = element

  if (previous?.binding.dir === directive && previous.options === options) {
    directive.beforeUpdate?.(element, binding, vnode, previous.vnode)
    directive.updated?.(element, binding, vnode, previous.vnode)
    return { vnode, binding, options, controller: previous.controller }
  }

  previous?.controller.abort()
  const controller = new AbortController()
  registerModelListeners(element, controller.signal, () => directive.created?.(element, binding, vnode, null))
  directive.mounted?.(element, binding, vnode, null)
  return { vnode, binding, options, controller }
}

function registerModelListeners(element: Element, signal: AbortSignal, create: () => void) {
  // Vue registers native model listeners in the synchronous created hook.
  const original = Object.getOwnPropertyDescriptor(element, 'addEventListener')
  const addEventListener = element.addEventListener
  element.addEventListener = (name: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    const config = typeof options === 'boolean' ? { capture: options } : options
    addEventListener.call(element, name, listener, { ...config, signal })
  }
  try {
    create()
  } finally {
    if (original) Object.defineProperty(element, 'addEventListener', original)
    else Reflect.deleteProperty(element, 'addEventListener')
  }
}
