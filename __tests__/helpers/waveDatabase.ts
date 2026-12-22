// The complete captured schema with every migration from 20261222 on applied in order, for tests of what the
// final functions do together and of what each role may reach.
import { readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { readMigration } from './canonicalPgliteSchema'
import { applyForwardMigration, isCaptured } from './forwardMigration'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'

export async function createWaveDatabase(beforeMigrations?: (db: PGlite) => Promise<void>): Promise<PGlite> {
  const db = await createFullCanonicalDatabase()
  await db.exec(`reset search_path; set timezone = 'UTC'; set check_function_bodies = off; set row_security = on; alter role service_role bypassrls`)
  await beforeMigrations?.(db)
  // Operational data that the schema export does not carry: the withdrawal texts the wave builds on.
  await db.exec(`insert into public.legal_templates (module_key, name) select m, m from unnest(array['withdrawal_right', 'withdrawal_form']) m
      where not exists (select from public.legal_templates t where t.module_key = m);
    insert into public.legal_template_versions (legal_template_id, version_number, title, body, content_sha256, status)
      select id, 2, 'Gammal', 'Gammal text', module_key, 'published' from public.legal_templates where module_key in ('withdrawal_right', 'withdrawal_form')`)
  for (const file of readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && name >= '20261222').sort()) {
    // A migration the schema capture already has only adds its rows; the rest are run whole.
    if (isCaptured(file)) await applyForwardMigration(db, file)
    else await db.exec(readMigration(file))
  }
  // The change log only accepts tables that are registered in operation.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where t.tgname = 'e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture') on conflict do nothing`)
  return db
}

/** Rows as the owner, without triggers and foreign keys. */
export async function insertFixture(db: PGlite, table: string, value: Record<string, unknown>) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.exec('set session_replication_role = replica')
  try {
    await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
  } finally { await db.exec('set session_replication_role = origin').catch(() => undefined) }
}

/** One statement as the application runs it. */
export async function asRole<R = unknown>(db: PGlite, role: 'service_role' | 'authenticated', sql: string, args: unknown[] = []): Promise<R[]> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"${role}"}', false); set role ${role}`)
  try { return (await db.query<R>(sql, args)).rows } finally {
    // Inside an aborted transaction the caller's rollback resets the role.
    await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`).catch(() => undefined)
  }
}
