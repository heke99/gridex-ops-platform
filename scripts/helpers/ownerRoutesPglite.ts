// Samma prov som med PGlite, men på en egen, tom PostgreSQL 17. Då kan två sessioner vänta på varandra på riktigt.
import { FixtureDatabase, LocalCluster } from './localConcurrency'

type Client = Awaited<ReturnType<LocalCluster['connect']>>
let cluster: LocalCluster | undefined
let ready: Promise<Client> | undefined

const owner: Client = {
  connect: async () => undefined,
  end: async () => undefined,
  query: async (sql, values) => (await ready!).query(sql, values),
}

export class PGlite extends FixtureDatabase {
  constructor() {
    super(owner)
    if (cluster) throw Error('Bara en provdatabas per fil')
    cluster = new LocalCluster()
    ready = cluster.start().then(async client => {
      await client.query('set statement_timeout=0')
      return client
    })
  }
  async close() {
    await cluster?.stop()
  }
}

/** En egen session mot samma databas. */
export const secondSession = async () => { await ready; return cluster!.connect() }

/** Väntar tills sessionen verkligen står i kö efter ett lås. */
export async function waitsForLock(watcher: { query: Client['query'] }, pid: number) {
  for (let i = 0; i < 100; i++) {
    if ((await watcher.query<{ n: number }>('select cardinality(pg_blocking_pids($1)) n', [pid])).rows[0].n > 0) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw Error('Sessionen väntade aldrig på något lås')
}
