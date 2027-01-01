import { createRequire } from 'node:module'
import { realpathSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { loadFullCanonicalSchema } from './fullCanonicalSchemaDatabase'

// Only the branch's disposable GitHub runner can opt into this fixture.
// Use one local PostgreSQL connection for the complete in-memory customer journey.
export async function disposableCustomerDatabase(): Promise<PGlite> {
  const dir = process.env.GRIDEX_CUSTOMER_TEST_DIR
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_JOB !== 'local-check'
    || !dir || !/^\/dev\/shm\/gridex-test-[A-Za-z0-9]+$/.test(dir) || realpathSync(dir) !== dir) {
    throw Error('local_customer_database_required')
  }
  const { Client, types } = createRequire(dir + '/package.json')('pg')
  const client = new Client({
    host: dir, port: 54892, database: 'postgres', user: 'gridex_fixture', ssl: false,
    types: { getTypeParser: (oid: number, format: string) =>
      oid === 20 && format === 'text' ? Number : types.getTypeParser(oid, format) },
  })
  await client.connect()
  const exec = (statement: string) => client.query(statement)
  const db = {
    exec,
    query: (sql: string, values?: unknown[]) => client.query(sql, values),
    async transaction<T>(work: (tx: unknown) => Promise<T>) {
      await exec('begin')
      try {
        const result = await work(db)
        await exec('commit')
        return result
      } catch (error) {
        await exec('rollback')
        throw error
      }
    },
    close: () => client.end(),
  } as unknown as PGlite
  try {
    const { rows } = await db.query<{ local: boolean }>(`select inet_server_addr() is null
      and current_setting('listen_addresses') = '' and current_setting('data_directory') = $1
      and current_database() = 'postgres' and current_user = 'gridex_fixture'
      and to_regclass('public.companies') is null as local`,[dir+'/data'])
    if (!rows[0].local) throw Error('customer_fixture_not_empty')
    await loadFullCanonicalSchema(db)
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}
