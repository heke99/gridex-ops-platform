// r4456: 20.4. Only a fresh, private Unix socket. Never consume a database URL.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

type Connection = {
  connect(): Promise<void>
  end(): Promise<void>
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
}

const { Client } = createRequire(import.meta.url)('pg') as {
  Client: new (options: Record<string, unknown>) => Connection
}

function command(bin: string, ...args: string[]) {
  return execFileSync(bin, args, { encoding: 'utf8', env: { NODE_ENV: 'test', PATH: process.env.PATH, LC_ALL: 'C' } })
}

export class LocalCluster {
  private root = ''
  private started = false
  private clients: Connection[] = []

  async start() {
    this.root = mkdtempSync('/tmp/gridex-concurrency-')
    const data = join(this.root, 'data')
    command(
      'initdb',
      '-U',
      'postgres',
      '-D',
      data,
      '--no-locale',
      '-E',
      'UTF8',
      '--auth-local=trust',
      '--auth-host=reject',
      '--no-sync',
    )
    command(
      'pg_ctl',
      '-D',
      data,
      '-l',
      join(this.root, 'postgres.log'),
      '-o',
      "-h '' -k " + this.root + ' -F -c shared_buffers=32MB',
      '-w',
      'start',
    )
    this.started = true
    const db = await this.connect()
    const { rows } = await db.query<{ version: number }>("select current_setting('server_version_num')::int as version")
    // Schemabilden använder rättigheten MAINTAIN, som kom i version 17.
    if (rows[0].version < 170000) throw Error('PostgreSQL 17 eller senare krävs.')
    console.log('PostgreSQL', rows[0].version)
    return db
  }

  async connect() {
    if (!this.started) throw Error('Ingen lokal provdatabas')
    const client = new Client({
      host: this.root,
      port: 5432,
      database: 'postgres',
      user: 'postgres',
      ssl: false,
      statement_timeout: 30000,
      connectionTimeoutMillis: 10000,
      options: '-c search_path=public,extensions',
    })
    await client.connect()
    this.clients.push(client)
    return client
  }

  async stop() {
    await Promise.allSettled(this.clients.map((c) => c.end()))
    if (this.started) command('pg_ctl', '-D', join(this.root, 'data'), '-m', 'fast', '-w', 'stop')
    if (this.root) rmSync(this.root, { recursive: true, force: true })
  }
}

// Reuse the repository's schema loader and seed functions. The loader calls
// exec/query/transaction. All three execute on the first real PostgreSQL backend.
export class FixtureDatabase {
  private pending = Promise.resolve()
  constructor(private client: Connection) {}
  query(sql: string, args?: unknown[]) {
    return this.client.query(sql, args)
  }
  exec(sql: string) {
    return this.client.query(sql)
  }
  transaction<T>(fn: (tx: FixtureDatabase) => Promise<T>): Promise<T> {
    const work = this.pending.then(async () => {
      await this.exec('begin')
      try {
        const result = await fn(this)
        await this.exec('commit')
        return result
      } catch (error) {
        await this.exec('rollback')
        throw error
      }
    })
    this.pending = work.then(
      () => {},
      () => {},
    )
    return work
  }
}

// A waiter has to observe a real lock timeout. Unrelated errors are never retried.
export async function locked(client: Connection, work: () => Promise<unknown>) {
  await client.query("set lock_timeout='350ms'")
  try {
    await work()
  } catch (err) {
    if ((err as { code?: string }).code === '55P03') return
    throw err
  } finally {
    await client.query('reset lock_timeout')
  }
  throw Error('Förväntad låskonflikt uteblev')
}
