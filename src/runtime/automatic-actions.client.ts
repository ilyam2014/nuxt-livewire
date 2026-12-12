interface Trigger {
  action: string
  args: unknown[]
  once: boolean
  leave: boolean
  interval: number
  visible: boolean
  keepAlive: boolean
}

export function bindAutomaticActions(element: Element, run: (action: string, args: unknown[]) => void, busy: () => boolean) {
  let key: string | undefined
  let poll: Trigger | undefined
  let intersect: Trigger | undefined
  let timer: number | undefined
  let observer: IntersectionObserver | undefined

  function stop() {
    if (timer !== undefined) window.clearInterval(timer)
    observer?.disconnect()
    observer = undefined
    timer = undefined
    key = undefined
  }

  function update(index: string, props: Record<string, unknown>) {
    poll = props['data-livewire-poll'] as Trigger | undefined
    intersect = props['data-livewire-intersect'] as Trigger | undefined
    // Keep the observer (including .once) across patches, but use the latest arguments.
    if (index === key) return
    stop()
    key = index
    const init = props['data-livewire-init'] as Trigger | undefined
    if (init) run(init.action, init.args)
    let visible = false
    let fired = false
    if ((intersect || poll?.visible) && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries, source) => {
        if (observer !== source || !element.isConnected) return
        for (const entry of entries) {
          if (entry.isIntersecting === visible) continue
          visible = entry.isIntersecting
          if (!intersect || visible === intersect.leave || fired) continue
          if (intersect.once) {
            fired = true
            if (!poll?.visible) source.disconnect()
          }
          run(intersect.action, intersect.args)
        }
      })
      observer.observe(element)
    }
    if (poll) {
      timer = window.setInterval(() => {
        if (!element.isConnected) return stop()
        if (!poll || busy() || (poll.visible && !visible) || (document.hidden && !poll.keepAlive)) return
        run(poll.action, poll.args)
      }, poll.interval)
    }
  }

  return { update, stop }
}
