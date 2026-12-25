import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { functionBody, functionDdl } from './canonicalPgliteSchema'
import { isCaptured } from './forwardMigration'
import { CAPTURE_BEFORE_COLLECTION_12, canonicalSchemaForPglite } from './fullCanonicalSchemaDatabase'

const WRITER = 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)'
const LATER = 'supabase/migrations/20261231600000_ediel_z15_same_customer.sql'
const LATER_CHECK = /   -- The customer is mandatory in Z15 [^\n]*\n[^\n]*\n/

/**
 * Kör 20261226200000, som bara godtar skrivaren som den såg ut då. Har schemaexporten redan kundkontrollen
 * från 20261231600000 tas den bort före körningen och läggs tillbaka efteråt. 20270120560001 byggde om skrivaren
 * i samling 12. Är skrivaren exakt den i dagens bild körs migreringen på den i bilden före samling 12, och dagens
 * läggs tillbaka efteråt. En okänd skrivare lämnas orörd, så att migreringen själv stoppar den.
 */
export async function runZ15cMigration(db: PGlite) {
  const read = async () => (await db.query<{ body: string }>('select pg_get_functiondef($1::regprocedure) body', [WRITER])).rows[0].body
  const name = WRITER.slice(0, WRITER.indexOf('('))
  const [{ prosrc }] = (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [WRITER])).rows
  const current = await read(), rebuilt = isCaptured('20270120560001_z13_receipt_scope.sql') && prosrc === functionBody(name)
  if (rebuilt) await db.exec(functionDdl(name, canonicalSchemaForPglite(CAPTURE_BEFORE_COLLECTION_12)).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  const body = await read(), later = LATER_CHECK.test(body)
  if (later) await db.exec(body.replace(LATER_CHECK, ''))
  await db.exec(readFileSync('supabase/migrations/20261226200000_ediel_z15c_keep_closed_permission.sql', 'utf8'))
  if (later) await db.exec(readFileSync(LATER, 'utf8'))
  if (rebuilt) await db.exec(current)
}
