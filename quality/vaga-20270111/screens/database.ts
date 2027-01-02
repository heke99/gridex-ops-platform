import { createRequire } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { loadFullCanonicalSchema } from '../../../__tests__/helpers/fullCanonicalSchemaDatabase'

export async function open(): Promise<PGlite> {
  const dir = process.env.GRIDEX_SCREEN_DATABASE
  if (
    process.env.GRIDEX_SCREEN_TIMES !== '1' ||
    !dir ||
    !/^\/dev\/shm\/gridex-screens-[A-Za-z0-9]+$/.test(dir) ||
    realpathSync(dir) !== dir
  )
    throw Error('local_screens_only')
  const { Pool, types } = createRequire(dir + '/package.json')('pg')
  const pool = new Pool({
    host: '127.0.0.1',
    password: readFileSync(dir + '/pass', 'utf8').trim(),
    port: 54895,
    user: 'postgres',
    database: 'postgres',
    ssl: false,
    max: 60,
    types: {
      getTypeParser: (oid: number, format: string) =>
        oid === 20 && format === 'text' ? Number : types.getTypeParser(oid, format),
    },
  })
  const setup = await pool.connect()
  const check = await setup.query(
    `select inet_server_addr()='127.0.0.1' and current_setting('listen_addresses')='127.0.0.1'
    and current_setting('data_directory')=$1 and current_setting('max_connections')='60'
    and to_regclass('public.companies') is null as local`,
    [dir + '/data'],
  )
  if (!check.rows[0].local) throw Error('wrong_database')
  const db = {
    exec: (sql: string) => setup.query(sql),
    query: (sql: string, values?: unknown[]) => setup.query(sql, values),
    async transaction<T>(work: (tx: unknown) => Promise<T>) {
      const client = await pool.connect()
      const query = (sql: string, values?: unknown[]) => client.query(sql, values)
      try {
        await query('BEGIN')
        const result = await work({ exec: query, query })
        await query('COMMIT')
        return result
      } catch (e) {
        await query('ROLLBACK')
        throw e
      } finally {
        client.release()
      }
    },
    close: async () => {
      setup.release()
      await pool.end()
    },
  } as unknown as PGlite
  await loadFullCanonicalSchema(db)
  return db
}
