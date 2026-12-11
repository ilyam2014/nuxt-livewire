import { useRuntimeConfig } from 'nitro/runtime-config'
import { openDatabase } from './client'

const { playgroundDatabasePath } = useRuntimeConfig()

export const db = openDatabase(playgroundDatabasePath)
