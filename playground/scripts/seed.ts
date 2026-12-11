import { fileURLToPath } from 'node:url'
import { openDatabase } from '../server/database/client.ts'
import { users } from '../server/database/schema.ts'

const databaseFile = new URL('../.data/playground.sqlite', import.meta.url)
const db = openDatabase(fileURLToPath(databaseFile))

try {
  db.insert(users).values([
    { name: 'Алина Морозова', email: 'alina@example.test' },
    { name: 'Дмитрий Орлов', email: 'dmitry@example.test' },
    { name: 'Елена Волкова', email: 'elena@example.test' },
    { name: 'Максим Лебедев', email: 'maxim@example.test' },
    { name: 'София Соколова', email: 'sofia@example.test' },
  ]).onConflictDoNothing({ target: users.email }).run()

  console.log('Seeded users in playground/.data/playground.sqlite')
} finally {
  db.$client.close()
}
