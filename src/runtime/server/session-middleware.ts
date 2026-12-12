import { defineHandler } from 'nuxt/server'
import { provideSession } from './session.js'

export default defineHandler(event => {
  provideSession(event)
})
