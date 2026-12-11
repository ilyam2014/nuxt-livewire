import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'

export function openDatabase(filename: string) {
  mkdirSync(dirname(filename), { recursive: true })
  const client = new DatabaseSync(filename)
  try {
    client.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE
      )
    `)
    return drizzle({ client })
  } catch (error) {
    client.close()
    throw error
  }
}
