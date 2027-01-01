// Hela schemat med de migreringar som kommer efter senaste fångsten men före angiven fil, i samma ordning som i drift.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration, captureBefore, isCaptured, PREVIOUS_CAPTURE } from './forwardMigration'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'

export async function createDatabaseBefore(migration: string): Promise<PGlite> {
  const previous = captureBefore(migration)
  const db = await createFullCanonicalDatabase(previous) as unknown as PGlite
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing`)
  await loadRetentionCatalogs(db)
  for (const file of readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && (previous ? name.slice(0, 14) > PREVIOUS_CAPTURE.latest : !isCaptured(name)) && name < migration).sort()) {
    try { await (previous ? db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8')) : applyForwardMigration(db, file)) } catch (error) { throw new Error(`${file}: ${(error as Error).message}`) }
  }
  return db
}
