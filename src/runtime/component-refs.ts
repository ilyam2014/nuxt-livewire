export function componentRefs(call: (ref: string, action: string, args: unknown[]) => unknown) {
  return new Proxy(Object.create(null), {
    get(_refs, ref) {
      if (typeof ref !== 'string' || ref === 'then') return
      return new Proxy(Object.create(null), {
        get(_methods, action) {
          if (typeof action !== 'string' || action === 'then' || action.startsWith('@')) return
          return (...args: unknown[]) => call(ref, action, args)
        },
      })
    },
  })
}
