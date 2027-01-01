import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { loadFullCanonicalSchema } from '../../../__tests__/helpers/fullCanonicalSchemaDatabase'

export const current = new AsyncLocalStorage<{ tx: number; locks: number; waiting: number }>()
const active = new Map<number, NonNullable<ReturnType<typeof current.getStore>>>()
let sample = async () => {}
export const observe = () => sample()
export const stats = { peak: 0, samples: 0, waiting: 0 }

export async function open(): Promise<PGlite> {
  const dir = process.env.GRIDEX_CRON_DATABASE
  if (
    process.env.GRIDEX_LOCAL_CRON_LOAD !== '1' ||
    !dir ||
    !/^\/dev\/shm\/gridex-cron-[A-Za-z0-9]+$/.test(dir) ||
    realpathSync(dir) !== dir
  )
    throw Error('local_cron_only')
  const { Pool, types } = createRequire(dir + '/package.json')('pg')
  const pool = new Pool({
    host: '127.0.0.1',
    password: readFileSync(dir + '/pass', 'utf8').trim(),
    port: 54893,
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
  const watch = await pool.connect()
  sample = async () => {
    // A pooled connection may switch jobs during the query. Only attribute
    // observations that belong to the same job on both sides of the sample.
    const before = new Map(active)
    const { rows } = await watch.query(`select pid,count(*) filter(where granted) held,
        count(*) filter(where not granted) waiting from pg_locks where pid<>pg_backend_pid() group by pid`)
    stats.samples++
    for (const r of rows) {
      const job = active.get(r.pid)
      if (!job || before.get(r.pid) !== job) continue
      job.locks = Math.max(job.locks, r.held)
      job.waiting = Math.max(job.waiting, r.waiting)
      stats.waiting += r.waiting
    }
  }
  const db = {
    exec: (sql: string) => setup.query(sql),
    query: (sql: string, values?: unknown[]) => setup.query(sql, values),
    async transaction<T>(work: (tx: unknown) => Promise<T>) {
      const client = await pool.connect()
      const job = current.getStore()
      const query = async (sql: string, values?: unknown[]) => {
        if (!job) return client.query(sql, values)
        const begin = performance.now()
        try {
          return await client.query(sql, values)
        } finally {
          const ms = Math.ceil(performance.now() - begin)
          if (ms > 500) {
            const object = sql.match(/public\."?([a-z][a-z0-9_]+)/i)?.[1] ?? 'other'
            console.info('SLOW67', JSON.stringify({ object, ms }))
          }
        }
      }
      if (job) {
        job.tx++
        active.set(client.processID, job)
      }
      stats.peak = Math.max(stats.peak, active.size)
      try {
        await query('BEGIN')
        const result = await work({ exec: query, query })
        await query('COMMIT')
        return result
      } catch (e) {
        await query('ROLLBACK')
        throw e
      } finally {
        active.delete(client.processID)
        client.release()
      }
    },
    close: async () => {
      watch.release()
      setup.release()
      await pool.end()
    },
  } as unknown as PGlite
  await loadFullCanonicalSchema(db)
  return db
}
