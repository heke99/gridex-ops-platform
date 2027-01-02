// Injiceras endast i en tillfällig kopia av provet i __tests__.
vi.mock('./helpers/fullCanonicalSchemaDatabase', async original => {
  const schema = await original<typeof import('./helpers/fullCanonicalSchemaDatabase')>()
  return { ...schema, createFullCanonicalDatabase: async (ref?: string) => {
    const dir = process.env.GRIDEX_JOURNEY_PG ?? ''
    if (!/^\/dev\/shm\/gridex-journey-[a-zA-Z0-9]+$/.test(dir)) throw Error('local_pg_directory_required')
    const { createRequire } = await import('node:module')
    const { readFileSync } = await import('node:fs')
    const { Client } = createRequire(import.meta.url)(process.env.GRIDEX_PG_MODULES + '/pg')
    const client = new Client({ user: 'postgres', host: '127.0.0.1', port: 54879, database: 'postgres',
      password: readFileSync(dir+'/pass', 'utf8').trim(), ssl: false, statement_timeout: 60000 })
    await client.connect()
    if ((await client.query('show data_directory')).rows[0].data_directory !== dir+'/data') throw Error('wrong_local_database')
    if (Math.floor(Number((await client.query('show server_version_num')).rows[0].server_version_num) / 10000) !== 17) throw Error('postgresql_17_required')
    const tx = {
      query: (sql, args) => client.query(sql, args),
      exec: async sql => {
        const result = await client.query(sql)
        return Array.isArray(result) ? result : [result]
      },
    }
    await schema.loadFullCanonicalSchema(tx, ref)
    let tail = Promise.resolve()
    const serialize = job => {
      const current = tail.then(job)
      tail = current.then(() => undefined, () => undefined)
      return current
    }
    return {
      query: (sql, args) => serialize(() => tx.query(sql, args)),
      exec: sql => serialize(() => tx.exec(sql)),
      transaction: fn => serialize(async () => {
        await client.query('begin')
        try {
          const value = await fn(tx)
          await client.query('commit')
          return value
        } catch (error) {
          await client.query('rollback')
          throw error
        }
      }),
      close: () => serialize(() => client.end()),
    }
  } }
})
