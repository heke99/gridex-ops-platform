import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const WRITER = 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)'
const LATER = 'supabase/migrations/20261231600000_ediel_z15_same_customer.sql'
const LATER_CHECK = /   -- The customer is mandatory in Z15 [^\n]*\n[^\n]*\n/

/**
 * Kör 20261226200000, som bara godtar skrivaren som den såg ut då. Har schemaexporten redan kundkontrollen
 * från 20261231600000 tas den bort före körningen och läggs tillbaka efteråt.
 */
export async function runZ15cMigration(db: PGlite) {
  const [{ body }] = (await db.query<{ body: string }>('select pg_get_functiondef($1::regprocedure) body', [WRITER])).rows
  const later = LATER_CHECK.test(body)
  if (later) await db.exec(body.replace(LATER_CHECK, ''))
  await db.exec(readFileSync('supabase/migrations/20261226200000_ediel_z15c_keep_closed_permission.sql', 'utf8'))
  if (later) await db.exec(readFileSync(LATER, 'utf8'))
}
