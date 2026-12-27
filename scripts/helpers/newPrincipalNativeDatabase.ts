// Only for a disposable PostgreSQL cluster with an independent test clock.
// The unit run never loads pg. There is no TCP or hosted fallback.
import { randomUUID } from 'node:crypto'
import { lstatSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { vi } from 'vitest'

type Client = {
  connect(): Promise<void>
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  end(): Promise<void>
}
const name = 'new_principal_' + randomUUID().replaceAll('-', '')
const RealDate = Date

function directory() {
  const path = process.env.R4456_NATIVE_SOCKET ?? ''
  if (
    !/^\/tmp\/[a-zA-Z0-9_-]+$/.test(path) ||
    realpathSync(path) !== path ||
    lstatSync(path).uid !== process.getuid?.() ||
    (lstatSync(path).mode & 0o077) !== 0 ||
    !lstatSync(join(path, 'seconds')).isFile()
  ) {
    throw Error('A private test cluster with a clock file is required')
  }
  return path
}

function shift(seconds: number) {
  const dir = directory()
  const file = join(dir, name + '.next')
  writeFileSync(file, String(seconds), { flag: 'wx', mode: 0o600 })
  renameSync(file, join(dir, 'seconds'))
}

async function connection(database: string) {
  const port = Number(process.env.R4456_NATIVE_PORT)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Explicit local test port required')
  const host = directory()
  if (!lstatSync(join(host, '.s.PGSQL.' + port)).isSocket()) throw Error('Missing local PostgreSQL socket')
  const pg = createRequire(import.meta.url)('pg') as { Client: new (options: Record<string, unknown>) => Client }
  const db = new pg.Client({ database, user: 'postgres', host, port, ssl: false, password: 'local-test-only' })
  await db.connect()
  await db.query("set role postgres; set search_path=public,extensions; set statement_timeout='60s'")
  return db
}

export async function nativeClock(instant: Date) {
  const seconds = Math.ceil((instant.getTime() - RealDate.now()) / 1000)
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 366 * 86400) throw Error('Invalid test date')
  shift(seconds)
  const db = await connection(name)
  try {
    const row = (await db.query('select now() as current')).rows[0]
    if (!(row.current instanceof RealDate) || Math.abs(+row.current - +instant) > 5000)
      throw Error('Local test clock unavailable')
  } finally {
    await db.end()
  }
  const now = () => RealDate.now() + seconds * 1000
  vi.stubGlobal(
    'Date',
    new Proxy(RealDate, {
      construct: (original, args) => Reflect.construct(original, args.length ? args : [now()]),
      get: (original, key) => (key === 'now' ? now : Reflect.get(original, key)),
      apply: () => new RealDate(now()).toString(),
    }),
  )
}

export async function nativeDatabase() {
  const admin = await connection('postgres')
  try {
    await admin.query('create database ' + name + ' template template0')
  } finally {
    await admin.end()
  }
  const db = await connection(name)
  const facade = (client: Client) => {
    // PostgREST may fan out independent reads. Keep one query in flight per connection.
    let pending = Promise.resolve()
    const query = (sql: string, values?: unknown[]) => {
      const result = pending.then(() => client.query(sql, values))
      pending = result.then(() => undefined, () => undefined)
      return result
    }
    return {
      query,
      exec: (sql: string) => query(sql.replace(/^alter role service_role with bypassrls;/, '')),
    }
  }
  const { loadFullCanonicalSchema } = await vi.importActual<
    typeof import('@/__tests__/helpers/fullCanonicalSchemaDatabase')
  >('@/__tests__/helpers/fullCanonicalSchemaDatabase')
  await loadFullCanonicalSchema(facade(db) as unknown as Parameters<typeof loadFullCanonicalSchema>[0])
  await db.query('alter role service_role with bypassrls')
  return {
    ...facade(db),
    async transaction<T>(callback: (tx: ReturnType<typeof facade>) => Promise<T>) {
      const client = await connection(name)
      try {
        await client.query('begin')
        const result = await callback(facade(client))
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback')
        throw error
      } finally {
        await client.end()
      }
    },
    async close() {
      vi.unstubAllGlobals()
      shift(0)
      await db.end()
      const cleanup = await connection('postgres')
      try {
        await cleanup.query('drop database ' + name)
      } finally {
        await cleanup.end()
      }
    },
  }
}

// Additional proof only. The external test issuer provides evidence for this
// newly admitted source. It has no earlier deliveries in its private namespace.
export async function provideExternalHistory(source: string, actor: string) {
  const { seedUtiltsIssuerHistoryGround } = await import('./utiltsConsumptionParties')
  const db = await connection(name)
  try {
    if (
      (await db.query('select 1 from gridex_utilts_issuer.source_absence_grounds where source_message_id=$1', [source]))
        .rows.length
    )
      return
    const statements: string[] = []
    seedUtiltsIssuerHistoryGround(
      <T>(sql: string) => {
        statements.push(sql)
        return undefined as T
      },
      (value) => "'" + String(value).replaceAll("'", "''") + "'",
      source,
      actor,
    )
    for (const sql of statements) await db.query(sql)
  } finally {
    await db.end()
  }
}
