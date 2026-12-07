// No Ediel masterplan ID: F-6 tenant-isolation invariant for tables added by the GDPR restriction/erasure and due-day deviation migrations
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const forward = 'supabase/migrations/20261203110000_classify_restriction_erasure_and_due_day_tables.sql'
const producers = [
  '20261203020020_customer_gdpr_erasure_cases.sql',
  '20261203020040_customer_processing_restrictions.sql',
  '20261203020070_invoice_export_restriction_holds.sql',
  '20261203020085_webhook_event_processing_classification.sql',
  '20261203020090_customer_restriction_ediel_message_exceptions.sql',
  '20261203020095_customer_restriction_ediel_sender_consent_contacts.sql',
  '20261203100600_invoice_consumer_due_day_documented_deviation.sql',
]

/** Table name and whether it carries a NOT NULL company_id, read from the producing migrations. */
function producedTables() {
  const out = new Map<string, boolean>()
  for (const file of producers) {
    for (const match of source(`supabase/migrations/${file}`).matchAll(/CREATE TABLE public\.(\w+) \(([\s\S]+?)\n\);/g)) {
      out.set(match[1], /^\s*company_id uuid NOT NULL/m.test(match[2]))
    }
  }
  return out
}

// The unchanged F-6 classification query from scripts/sql/tenant-isolation-invariants.sql.
const unclassified = `select c.relname from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  left join public.platform_table_classification t on t.table_name = c.relname
  where c.relkind = 'r' and t.table_name is null order by c.relname`

async function fixture() {
  const schema = source('supabase/schema.sql')
  const table = schema.match(/CREATE TABLE public\.platform_table_classification \([\s\S]+?\n\);/)?.[0]
  const primaryKey = schema.match(/ALTER TABLE ONLY public\.platform_table_classification\s+ADD CONSTRAINT platform_table_classification_pkey[^;]*;/)?.[0]
  if (!table || !primaryKey) throw new Error('Missing actual classification catalog definitions')
  const db = new PGlite()
  await db.exec(`${table}\n${primaryKey}`)
  await db.query(`INSERT INTO public.platform_table_classification(table_name,kind,rationale) VALUES ('platform_table_classification','system','fixture')`)
  for (const [name, tenant] of producedTables()) {
    await db.exec(`CREATE TABLE public.${name} (id uuid${tenant ? ', company_id uuid NOT NULL' : ''})`)
  }
  return db
}

it('reproduces the 15 unclassified tables and classifies each truthfully and idempotently', async () => {
  const tables = producedTables()
  expect(tables.size).toBe(15)
  const db = await fixture()
  try {
    expect((await db.query<{ relname: string }>(unclassified)).rows.map(row => row.relname)).toEqual([...tables.keys()].sort())
    await db.exec(source(forward))
    expect((await db.query(unclassified)).rows).toEqual([])
    const rows = (await db.query<{ table_name: string; kind: string }>(
      'SELECT table_name,kind FROM public.platform_table_classification WHERE table_name<>$1 ORDER BY table_name', ['platform_table_classification'])).rows
    // Tenant classification exactly where the table carries a mandatory company_id; reference catalogs are system.
    expect(rows).toEqual([...tables].sort(([a], [b]) => a.localeCompare(b)).map(([name, tenant]) => ({ table_name: name, kind: tenant ? 'tenant' : 'system' })))
    const before = (await db.query('SELECT * FROM public.platform_table_classification ORDER BY table_name')).rows
    await db.exec(source(forward))
    expect((await db.query('SELECT * FROM public.platform_table_classification ORDER BY table_name')).rows).toEqual(before)
  } finally {
    await db.close()
  }
})
