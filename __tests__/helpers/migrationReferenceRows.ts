// The schema export has no rows. Reference data that migrations insert (rule and guide
// editions, producer registers) is replayed verbatim from the migrations, in their order.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

/** Replays every top-level `INSERT INTO <table>` statement for the named tables, optionally from selected migrations only. */
export async function insertMigrationReferenceRows(db: PGlite, tables: readonly string[], include: (file: string) => boolean = () => true) {
  const wanted = new Set(tables)
  const found = new Set<string>()
  await db.exec('set session_replication_role = replica')
  try {
    for (const file of readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && include(name)).sort()) {
      const sql = readFileSync(`supabase/migrations/${file}`, 'utf8')
      if (![...wanted].some(table => sql.includes(table))) continue
      const lines = sql.split('\n')
      for (let index = 0; index < lines.length; index += 1) {
        const table = /^insert into ([a-z0-9_.]+)/i.exec(lines[index])?.[1]
        if (!table || !wanted.has(table)) continue
        const statement = [lines[index]]
        while (!statement.at(-1)!.trimEnd().endsWith(';')) statement.push(lines[index += 1])
        await db.exec(statement.join('\n'))
        found.add(table)
      }
    }
  } finally { await db.exec('set session_replication_role = origin') }
  const missing = tables.filter(table => !found.has(table))
  if (missing.length) throw new Error(`no migration inserts for ${missing.join(', ')}`)
}
