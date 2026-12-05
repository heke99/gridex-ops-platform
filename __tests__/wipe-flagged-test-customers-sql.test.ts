// Behaviour tests for supabase/migrations/20261206090000_wipe_flagged_test_customers.sql against the
// complete GEN export (every table, FK, trigger and function). The migration text runs verbatim.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261206090000_wipe_flagged_test_customers.sql', 'utf8')

const B3AD = 'b3ad1bf6-fa45-41a6-8054-2e0862e82aca'
const C1858 = '1858cc1f-0aac-4289-a2eb-6ec87bc9ddff'
const CC88 = 'cc889956-e838-4e0b-9733-8ae58551160d'
const OTHER = 'aa120000-0000-4000-8000-000000000001'
const TARGETS: Record<string, string> = {
  'b5daaa10-35a9-4158-b6e9-c0de9de1d4ae': C1858,
  'e78a0182-c367-4f09-b80d-0943dc67a8f8': C1858,
  'c11b4314-df52-4cc0-a69c-cf15e177c9ff': C1858,
  '423929a5-8ab5-468b-add4-8d107380ee29': B3AD,
  '69169d00-334e-41a5-aaf5-165bdd8a7fe8': B3AD,
  '0afaf6aa-2680-490f-96de-13b5830bbbfd': B3AD,
}
const SANCTIONED = '0afaf6aa-2680-490f-96de-13b5830bbbfd'
const KEEP_B3AD = '35a680a6-1e36-4a80-8dbb-7f1a730ef994'
const KEEP_CC88 = 'ed7bcf3b-7406-4414-a42d-e87f5d7ac60d'
const KEEP_OTHER = 'aa120000-0000-4000-8000-0000000000c1'
const GUARDS = [...MIGRATION.matchAll(/^ {4}'(public\.[a-z_]+:[a-z_0-9]+)',?$/gm)].map((m) => m[1])
  .filter((entry) => MIGRATION.indexOf(entry) < MIGRATION.indexOf('p_nonfk_refs =>'))

let uuidCounter = 0
const uuid = () => `00000000-0000-4000-8000-${(++uuidCounter).toString().padStart(12, '0')}`

type Columns = Map<string, { type: string; required: boolean }>
const columnCache = new Map<string, Columns>()
async function columns(db: PGlite, table: string): Promise<Columns> {
  if (columnCache.has(table)) return columnCache.get(table)!
  const [schema, name] = table.split('.')
  const result = await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])
  const map: Columns = new Map(result.rows.map((row) => [row.attname, { type: row.type, required: row.required }]))
  columnCache.set(table, map)
  return map
}

function filler(type: string) {
  if (type.endsWith('[]')) return '{}'
  if (type === 'uuid') return uuid()
  if (/^(integer|bigint|smallint|numeric|double precision|real)/.test(type)) return 0
  if (type === 'boolean') return false
  if (type.startsWith('timestamp')) return '2026-11-01T00:00:00Z'
  if (type === 'date') return '2026-11-01'
  if (type === 'jsonb' || type === 'json') return {}
  return 'fixture'
}

/** Fixture seeding only: triggers are bypassed while rows are planted (never in the migration). */
async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const cols = await columns(db, table)
  const row: Record<string, unknown> = {}
  for (const [name, col] of cols) if (col.required) row[name] = filler(col.type)
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const name of names) if (!cols.has(name)) throw new Error(`${table}.${name} missing`)
  const sql = `insert into ${table} (${names.map((n) => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`
  const params = names.map((n) => {
    const v = row[n]
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v
  })
  await db.query(sql, params)
}

async function customerGraph(db: PGlite, customer: string, company: string, flagged: boolean) {
  const site = uuid()
  const point = uuid()
  const contract = uuid()
  await seed(db, 'public.customers', { id: customer, company_id: company, is_test_data: flagged, first_name: 'Test', last_name: 'Person', email: `${customer}@example.test`, personal_number: `1990010198${(++uuidCounter % 100).toString().padStart(2, '0')}` })
  await seed(db, 'public.customer_sites', { id: site, company_id: company, customer_id: customer })
  await seed(db, 'public.metering_points', { id: point, company_id: company, customer_id: customer, site_id: site })
  await seed(db, 'public.customer_contracts', { id: contract, company_id: company, customer_id: customer, customer_site_id: site })
  await seed(db, 'public.customer_legal_acceptances', { company_id: company, customer_id: customer, acceptance_type: 'terms', source: 'website' })
  await seed(db, 'public.customer_addresses', { company_id: company, customer_id: customer })
  await seed(db, 'public.customer_contacts', { company_id: company, customer_id: customer })
  await seed(db, 'public.customer_billing_profile_revisions', { company_id: company, customer_id: customer, revision: 1 })
  await seed(db, 'public.customer_supply_periods', { company_id: company, customer_id: customer, metering_point_id: point })
  await seed(db, 'public.domain_events', { company_id: company, subject_customer_id: customer, aggregate_id: customer, event_type: 'customer.created', aggregate_type: 'customer' })
  await seed(db, 'public.normalized_metering_values', { company_id: company, customer_id: customer, metering_point_id: point, site_id: site, period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-01T01:00:00Z', quantity_kwh: 1 })
  await seed(db, 'public.customer_operation_events', { company_id: company, customer_id: customer, customer_site_id: site })
  await seed(db, 'public.customer_portal_api_access_logs', { company_id: company, customer_id: customer })
  await seed(db, 'public.platform_usage_events', { company_id: company, customer_id: customer })
  await seed(db, 'public.data_quality_issues', { company_id: company, entity_id: customer })
  await seed(db, 'public.powers_of_attorney', { company_id: company, customer_id: customer, document_path: `poa/${customer}.pdf` })
  await seed(db, 'public.customer_contract_documents', { company_id: company, customer_contract_id: contract, storage_bucket: 'customer-contract-documents', storage_path: `${company}/${contract}.pdf`, document_sha256: 'a'.repeat(64) })
  await seed(db, 'public.audit_logs', { company_id: company, entity_type: 'customer', entity_id: customer, action: 'customer.created', new_values: { email: `${customer}@example.test` }, system_actor: 'fixture', actor_type: 'system' })
  return { site, point, contract }
}

async function count(db: PGlite, sql: string, params: unknown[] = []) {
  return Number((await db.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`, params)).rows[0].n)
}

async function triggerStates(db: PGlite) {
  return (await db.query<{ k: string; s: string }>(`select tgrelid::regclass::text || ':' || tgname as k, tgenabled as s from pg_trigger where not tgisinternal order by 1`)).rows
}

let template: PGlite
async function freshFixture() {
  const db = template
  await db.exec('begin')
  return db
}

describe('wipe flagged test customers migration', () => {
  beforeAll(async () => {
    template = await createFullCanonicalDatabase()
    // Production registers every correction-process producer table; the ALWAYS capture trigger requires it.
    await template.exec(`insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
    // Production retention catalog row for the correction-process fact journal.
    await template.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    await template.exec(`set session_replication_role = replica`)
    for (const [id, name] of [[B3AD, 'b3ad'], [C1858, '1858 test'], [CC88, 'cc88'], [OTHER, 'other tenant']]) {
      await seed(template, 'public.companies', { id, name })
    }
    for (const [id, company] of Object.entries(TARGETS)) await customerGraph(template, id, company, true)
    await customerGraph(template, KEEP_B3AD, B3AD, false)
    await customerGraph(template, KEEP_CC88, CC88, false)
    await customerGraph(template, KEEP_OTHER, OTHER, false)
    await template.exec(`set session_replication_role = origin`)
  }, 600_000)

  async function inTransaction<T>(fn: (db: PGlite) => Promise<T>) {
    const db = await freshFixture()
    try { return await fn(db) } finally { await db.exec('rollback') }
  }

  it('removes the six flagged customers with sites, metering points and children; keeps others and audit rows', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      const keepCounts = await count(db, `select 1 from customer_contracts where customer_id = any($1)`, [[KEEP_B3AD, KEEP_CC88, KEEP_OTHER]])
      const auditBefore = await count(db, `select 1 from audit_logs`)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 6 } })
      const ids = Object.keys(TARGETS)
      expect(await count(db, `select 1 from customers where id = any($1)`, [ids])).toBe(0)
      expect(await count(db, `select 1 from customers where is_test_data`)).toBe(0)
      expect(await count(db, `select 1 from customer_sites where customer_id = any($1)`, [ids])).toBe(0)
      expect(await count(db, `select 1 from metering_points where customer_id = any($1)`, [ids])).toBe(0)
      for (const table of ['customer_contracts', 'customer_legal_acceptances', 'customer_addresses', 'customer_billing_profile_revisions',
        'domain_events', 'normalized_metering_values', 'customer_portal_api_access_logs', 'platform_usage_events', 'powers_of_attorney']) {
        const column = table === 'domain_events' ? 'subject_customer_id' : 'customer_id'
        expect(await count(db, `select 1 from ${table} where ${column} = any($1)`, [ids]), table).toBe(0)
      }
      expect(await count(db, `select 1 from data_quality_issues where entity_id::text = any($1)`, [ids])).toBe(0)
      // Untouched: unflagged b3ad customer, cc88 e2e customer, other tenant.
      expect(await count(db, `select 1 from customers where id = any($1)`, [[KEEP_B3AD, KEEP_CC88, KEEP_OTHER]])).toBe(3)
      expect(await count(db, `select 1 from customer_contracts where customer_id = any($1)`, [[KEEP_B3AD, KEEP_CC88, KEEP_OTHER]])).toBe(keepCounts)
      expect(await count(db, `select 1 from customer_sites where customer_id = any($1)`, [[KEEP_B3AD, KEEP_CC88, KEEP_OTHER]])).toBe(3)
      expect(await count(db, `select 1 from companies`)).toBe(4)
      // Guards re-enabled, no trigger state changed.
      expect(await triggerStates(db)).toEqual(before)
      for (const guard of GUARDS) {
        const [table, name] = guard.split(':')
        expect(await count(db, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'`, [table, name]), guard).toBe(1)
      }
      // Audit rows preserved (fixture rows untouched, unmasked) and new receipts added.
      expect(await count(db, `select 1 from audit_logs where action = 'customer.created' and entity_id = any($1) and new_values ? 'email'`, [ids])).toBe(6)
      expect(await count(db, `select 1 from audit_logs`)).toBeGreaterThan(auditBefore)
      expect(await count(db, `select 1 from audit_logs where action = 'customer.deleted_test' and entity_id = $1`, [SANCTIONED])).toBe(1)
      expect(await count(db, `select 1 from audit_logs where action = 'customer.test_wipe_purged'`)).toBe(6)
      // Storage queued, not deleted.
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where status = 'pending'`)).toBe(12)
    })
  }, 600_000)

  it('is idempotent: a rerun with no flagged customers is a no-op', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      const audit = await count(db, `select 1 from audit_logs`)
      const queue = await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs`)).toBe(audit)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)).toBe(queue)
      expect(await count(db, `select 1 from customers`)).toBe(3)
    })
  }, 600_000)

  it('aborts when an expected target customer is not flagged', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica; update customers set is_test_data = false where id = '${SANCTIONED}'; set session_replication_role = origin`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_target_not_flagged/)
    })
  }, 600_000)

  it('aborts when the flagged count differs from the expected six', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica; update customers set is_test_data = true where id = '${KEEP_CC88}'; set session_replication_role = origin`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_target_count_mismatch/)
    })
  }, 600_000)

  it('aborts and restores every trigger when a deletion row belongs to another customer', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      await db.exec(`set session_replication_role = replica;
        update metering_points set customer_id = '${KEEP_B3AD}' where site_id in (select id from customer_sites where customer_id = '423929a5-8ab5-468b-add4-8d107380ee29');
        set session_replication_role = origin; savepoint s`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_foreign_owner_reference/)
      await db.exec('rollback to savepoint s')
      expect(await triggerStates(db)).toEqual(before)
      expect(await count(db, `select 1 from customers where is_test_data`)).toBe(6)
    })
  }, 600_000)

  it('refuses a non-owner role', async () => {
    await inTransaction(async (db) => {
      await db.exec(`grant usage on schema gridex_private to service_role; grant create on schema gridex_private to service_role; set role service_role`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_owner_required|permission denied|must be owner/)
    })
  }, 600_000)

  it('optional audit PII masking stays off in the migration and works when enabled', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION.replace('p_mask_audit_pii => false\n);', 'p_mask_audit_pii => true\n);'))
      expect(await count(db, `select 1 from audit_logs where entity_id = any($1) and (new_values ? 'email' or old_values ? 'email' or old_values ? 'personal_number')`, [Object.keys(TARGETS)])).toBe(0)
      expect(await count(db, `select 1 from audit_logs where entity_id = any($1) and action = 'customer.created'`, [Object.keys(TARGETS)])).toBe(6)
    })
    expect(MIGRATION).toMatch(/p_mask_audit_pii => false\n\);/)
  }, 600_000)

  it('needs the named guards: without one the delete is refused and nothing changes', async () => {
    await inTransaction(async (db) => {
      await db.exec('savepoint s')
      const without = MIGRATION.replace("    'public.customer_legal_acceptances:zz_record_retention_target',\n", '')
      expect(without).not.toBe(MIGRATION)
      await expect(db.exec(without)).rejects.toThrow()
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers where is_test_data`)).toBe(6)
    })
  }, 600_000)

  it('names only existing enabled BEFORE DELETE triggers as guards', async () => {
    expect(GUARDS.length).toBe(18)
    for (const guard of GUARDS) {
      const [table, name] = guard.split(':')
      expect(await count(template, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'
        and (tgtype & 2) <> 0 and (tgtype & 8) <> 0`, [table, name]), guard).toBe(1)
    }
  })

  it('never uses session_replication_role or CASCADE DDL', () => {
    const code = MIGRATION.replace(/--.*$/gm, '')
    expect(code).not.toMatch(/session_replication_role/i)
    expect(code).not.toMatch(/\bCASCADE\b/i)
  })
})
