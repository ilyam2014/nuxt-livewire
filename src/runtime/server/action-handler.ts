import { serverFetch } from 'nitro'
import { createError, defineHandler, useRuntimeConfig } from 'nuxt/server'
import { readActionBody } from './request-body.js'
import { actionRenderKey, instances, isExpired, storeInstance, type ActionRender } from './snapshots.js'

export default defineHandler(async (event) => {
  event.res.headers.set('cache-control', 'no-store')
  const { body, files } = await readActionBody(event)
  const id = body?.id
  const action = body?.action
  if (typeof id !== 'string' || (action !== null && typeof action !== 'string')) throw createError({ status: 400 })

  const instance = instances.get(id)
  if (!instance || isExpired(instance) || (action === null ? !instance.snapshot.liveKeys?.length : !instance.snapshot.actions.includes(action))) {
    throw createError({ status: 404 })
  }
  if (instance.pending) throw createError({ status: 409 })

  const changes = body?.changes ?? {}
  const args = body?.args ?? []
  const allowedKeys = action === null ? instance.snapshot.liveKeys : instance.snapshot.clientKeys
  if (typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).some(key => !allowedKeys?.includes(key))) {
    throw createError({ status: 400 })
  }
  if (!Array.isArray(args)) throw createError({ status: 400 })
  if (files.size && (action === null || [...files.keys()].some(key => !instance.snapshot.uploadKeys?.includes(key)))) {
    throw createError({ status: 400 })
  }

  const render: ActionRender = {
    id, action, route: instance.route, previous: instance.snapshot, changes: changes as Record<string, unknown>, args, files,
  }
  const headers = new Headers()
  for (const name of ['cookie', 'authorization']) {
    const value = event.req.headers.get(name)
    if (value) headers.set(name, value)
  }

  const base = useRuntimeConfig().app.baseURL
  const baseURL = base.startsWith('/') ? base.replace(/\/$/, '') : ''
  instance.pending = true
  try {
    const response = await serverFetch(baseURL + render.route, { headers }, {
      nuxt: { '~internal': true },
      [actionRenderKey]: render,
    })
    if (!response.ok) throw createError({ status: response.status })

    const { html } = await response.json() as { html?: unknown }
    if (typeof html !== 'string' || !render.next) throw createError({ status: 502 })

    for (const cookie of response.headers.getSetCookie()) event.res.headers.append('set-cookie', cookie)
    const clientState = JSON.parse(render.next.clientState) as Record<string, unknown>
    storeInstance(id, { ...instance, snapshot: render.next.snapshot, updatedAt: Date.now(), pending: false })
    if (render.next.validationFailed) event.res.status = 422
    return {
      html, clientState, errors: render.next.snapshot.errors,
      draftChanges: render.next.draftChanges, clientCalls: render.next.clientCalls,
    }
  } finally {
    instance.pending = false
  }
})
