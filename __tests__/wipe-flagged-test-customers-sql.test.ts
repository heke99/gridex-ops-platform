// Behaviour tests for supabase/migrations/20261207700000_wipe_flagged_test_customers.sql against the
// complete GEN export (every table, FK, trigger and function). The migration text runs verbatim.
// Owner decision 2026-12-06: delete everything, leave nothing in any audit table, do not mask.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261207700000_wipe_flagged_test_customers.sql', 'utf8')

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
  // Owner decision 2026-12-05: confirmed test data although is_test_data = false.
  '35a680a6-1e36-4a80-8dbb-7f1a730ef994': B3AD,
  'ed7bcf3b-7406-4414-a42d-e87f5d7ac60d': CC88,
}
const SANCTIONED = '0afaf6aa-2680-490f-96de-13b5830bbbfd'
const UNFLAGGED = ['35a680a6-1e36-4a80-8dbb-7f1a730ef994', 'ed7bcf3b-7406-4414-a42d-e87f5d7ac60d']
const OUTSIDE = 'aa120000-0000-4000-8000-0000000000c1'
const OTHER_ENTITY = 'aa120000-0000-4000-8000-0000000000e1'
const ORPHANS = [`${B3AD}/orphan-1.pdf`, `${B3AD}/orphan-2.pdf`]
const GUARDS = [...MIGRATION.matchAll(/^ {4}'([a-z_]+\.[a-z_]+:[a-z_0-9]+)',?$/gm)].map((m) => m[1])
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

// Prod håller metering_points.metering_point_id NOT NULL och unikt per bolag: varje kunds mätpunkt
// får sitt eget id, och fakturan bär partnerns fakturareferens (NOT NULL i prod).
let meterSequence = 0

async function customerGraph(db: PGlite, customer: string, company: string, flagged: boolean) {
  const site = uuid()
  const point = uuid()
  const contract = uuid()
  await seed(db, 'public.customers', { id: customer, company_id: company, is_test_data: flagged, first_name: 'Test', last_name: 'Person', email: `${customer}@example.test`, personal_number: `1990010198${(++uuidCounter % 100).toString().padStart(2, '0')}` })
  await seed(db, 'public.customer_sites', { id: site, company_id: company, customer_id: customer })
  await seed(db, 'public.metering_points', { id: point, company_id: company, customer_id: customer, site_id: site,
    metering_point_id: `7359990000${String(++meterSequence).padStart(8, '0')}` })
  await seed(db, 'public.customer_contracts', { id: contract, company_id: company, customer_id: customer, customer_site_id: site })
  await seed(db, 'public.customer_legal_acceptances', { company_id: company, customer_id: customer, acceptance_type: 'terms', source: 'website' })
  await seed(db, 'public.customer_addresses', { company_id: company, customer_id: customer, street_1: 'Testgatan 1' })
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
  await db.query(`insert into storage.objects (bucket_id, name) values ('customer-contract-documents', $1)`, [`${company}/${contract}.pdf`])
  await seed(db, 'public.audit_logs', { company_id: company, entity_type: 'customer', entity_id: customer, action: 'customer.created', new_values: { email: `${customer}@example.test` }, system_actor: 'fixture', actor_type: 'system' })
  await seed(db, 'public.audit_logs', { company_id: company, entity_type: 'customer', entity_id: customer, action: 'customer.updated',
    old_values: { id: customer, company_id: company, first_name: 'Test', last_name: 'Person', personal_number: '199001019802', email: 'a@example.test',
      phone: '+46700000000', status: 'draft', contact: { phone: '+46700000001', customer_id: customer } },
    new_values: { id: customer, status: 'active', billing_street: 'Gatan 1', billing_postal_code: '11122', billing_city: 'Stad' }, system_actor: 'fixture', actor_type: 'system' })
  await db.query(`insert into public.masterdata_audit_log (entity_type, entity_id, action, old_data, new_data)
    values ('customer_site', $1, 'update', $2, $3)`, [site,
    JSON.stringify({ id: site, customer_id: customer, address_line_1: 'Gatan 1', postal_code: '11122', city: 'Stad', contact_name: 'Test Person', phone: '+4670' }),
    JSON.stringify({ id: site, customer_id: customer, address_line_1: 'Gatan 2', grid_area_code: 'ABC' })])
  await seed(db, 'public.customer_invoices', { company_id: company, customer_id: customer, pdf_path: `companies/${company}/invoices/${customer}.pdf`, metadata: { bucket: 'customer-invoices' }, invoice_reference: `INV-${customer}`, partner_invoice_reference: `INV-${customer}` })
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
  // Production validates function bodies at CREATE time; never let the fixture be more lenient.
  await db.exec('set local check_function_bodies = on')
  return db
}

describe('wipe test customers migration (all 8 listed customers)', () => {
  beforeAll(async () => {
    template = await createFullCanonicalDatabase()
    // Production registers every correction-process producer table; the ALWAYS capture trigger requires it.
    await template.exec(`insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
    // Production retention catalog rows (fact journal; legal acceptances, whose guard's own refusal is asserted below).
    await template.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    await template.exec(`insert into gridex_ediel_retention.record_class_catalog values ('legal_acceptance_personal_snapshot',
      'customer_legal_acceptances', 'ediel.retention.legal_history', 'redact_legal_acceptance_personal', '{}')`)
    // masterdata_audit_log exists only in production (no CREATE in the chain); its production definition.
    await template.exec(`create table public.masterdata_audit_log (id uuid primary key default gen_random_uuid(), entity_type text,
      entity_id uuid, action text, performed_by uuid, old_data jsonb, new_data jsonb, created_at timestamptz default now())`)
    await template.exec(`set session_replication_role = replica`)
    for (const [id, name] of [[B3AD, 'b3ad'], [C1858, '1858 test'], [CC88, 'cc88'], [OTHER, 'other tenant']]) {
      await seed(template, 'public.companies', { id, name })
    }
    for (const [id, company] of Object.entries(TARGETS)) await customerGraph(template, id, company, !UNFLAGGED.includes(id))
    // Other tenant: company-level rows (no customers) that must stay untouched, incl. audit rows.
    await seed(template, 'public.data_quality_issues', { company_id: OTHER, entity_id: OTHER_ENTITY })
    await seed(template, 'public.domain_events', { company_id: OTHER, aggregate_id: OTHER_ENTITY, event_type: 'company.updated', aggregate_type: 'company' })
    await seed(template, 'public.audit_logs', { company_id: OTHER, entity_type: 'company', entity_id: OTHER_ENTITY, action: 'company.updated',
      old_values: { email: 'other@example.test', phone: '+4671' }, system_actor: 'fixture', actor_type: 'system' })
    await template.query(`insert into storage.objects (bucket_id, name) values ('customer-documents', $1)`, [`${OTHER}/keep.pdf`])
    // Other tenant's correction-process facts (with a gap) must survive the purge untouched.
    const otherFact = (await template.query<{ id: number }>(`insert into gridex_correction_process.facts
      (table_name, row_id, operation, company_id, old_fact, new_fact, facts_hash)
      values ('customer_sites', $1, 'DELETE', $2, $3, null, 'other') returning id`,
    [OTHER_ENTITY, OTHER, JSON.stringify({ id: OTHER_ENTITY, company_id: OTHER })])).rows[0].id
    await template.query(`insert into gridex_correction_process.gaps (fact_id, reason, old_scope) values ($1, 'unbound_company', $2)`,
      [otherFact, JSON.stringify({ id: OTHER_ENTITY })])
    // Owner decision 2026-12-05: orphan contract files without a database row (test company prefix).
    for (const path of ORPHANS) await template.query(`insert into storage.objects (bucket_id, name) values ('customer-contract-documents', $1)`, [path])
    await template.exec(`set session_replication_role = origin`)
  }, 600_000)

  async function inTransaction<T>(fn: (db: PGlite) => Promise<T>) {
    const db = await freshFixture()
    try { return await fn(db) } finally { await db.exec('rollback') }
  }
  const ids = Object.keys(TARGETS)
  const otherSnapshot = async (db: PGlite) => ({
    dq: (await db.query(`select * from data_quality_issues where company_id = $1 order by id`, [OTHER])).rows,
    de: (await db.query(`select * from domain_events where company_id = $1 order by id`, [OTHER])).rows,
    audit: (await db.query(`select * from audit_logs where entity_id = $1 order by id`, [OTHER_ENTITY])).rows,
    objects: (await db.query(`select * from storage.objects order by bucket_id, name`)).rows,
  })

  it('removes all 8 listed customers with their children and leaves no audit trace anywhere', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      const other = await otherSnapshot(db)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      const payload = result.rows[0].gridex_wipe_flagged_test_customers_v1 as Record<string, unknown>
      expect(payload).toMatchObject({ noop: false, customers: 8, deleted: { storage_orphans_queued: 2 } })
      expect(await count(db, `select 1 from customers`)).toBe(0)
      expect(await count(db, `select 1 from customer_sites`)).toBe(0)
      expect(await count(db, `select 1 from metering_points`)).toBe(0)
      for (const table of ['customer_contracts', 'customer_legal_acceptances', 'customer_addresses', 'customer_billing_profile_revisions',
        'normalized_metering_values', 'customer_portal_api_access_logs', 'platform_usage_events', 'powers_of_attorney', 'customer_invoices']) {
        expect(await count(db, `select 1 from ${table} where customer_id = any($1)`, [ids]), table).toBe(0)
      }
      expect(await count(db, `select 1 from domain_events where subject_customer_id = any($1) or aggregate_id = any($2)`, [ids, ids])).toBe(0)
      expect(await count(db, `select 1 from data_quality_issues where entity_id::text = any($1)`, [ids])).toBe(0)

      // No audit trace for the target set: old rows, trigger-written rows and the sanctioned row are gone.
      expect(await count(db, `select 1 from audit_logs where entity_id = any($1)`, [ids])).toBe(0)
      expect(await count(db, `select 1 from audit_logs where action in
        ('customer.test_data_confirmed', 'customer.test_wipe_purged', 'customer.test_wipe_completed', 'customer.deleted_test')`)).toBe(0)
      // Only the other tenant's audit row survives, untouched; nothing attributed to a real person.
      expect(await count(db, `select 1 from audit_logs`)).toBe(1)
      expect(await count(db, `select 1 from audit_logs where actor_user_id is not null`)).toBe(0)
      // masterdata and the correction-process fact journal hold no target rows either.
      expect(await count(db, `select 1 from masterdata_audit_log`)).toBe(0)
      expect(await count(db, `select 1 from gridex_correction_process.facts where company_id is distinct from $1`, [OTHER])).toBe(0)

      // Other tenant untouched (rows and storage), companies kept.
      const otherAfter = await otherSnapshot(db)
      expect(otherAfter.dq).toEqual(other.dq)
      expect(otherAfter.de).toEqual(other.de)
      expect(otherAfter.audit).toEqual(other.audit)
      expect(otherAfter.objects).toEqual(other.objects)
      expect(await count(db, `select 1 from companies`)).toBe(4)

      // Guards re-enabled, no trigger state changed, FORCE RLS restored.
      expect(await triggerStates(db)).toEqual(before)
      for (const guard of GUARDS) {
        const [table, name] = guard.split(':')
        expect(await count(db, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'`, [table, name]), guard).toBe(1)
      }
      expect(await count(db, `select 1 from pg_class where oid = 'gridex_correction_process.facts'::regclass and relforcerowsecurity`)).toBe(1)

      // Storage queued (rows' objects + orphans), never deleted from SQL.
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where status = 'pending'`)).toBe(26)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where bucket = 'customer-invoices' and storage_path like 'companies/%/invoices/%.pdf'`)).toBe(8)
      expect((await db.query<{ storage_path: string }>(`select storage_path from gridex_private.customer_test_wipe_storage_queue_v1
        where source_table = 'storage.objects:orphan' order by 1`)).rows.map((row) => row.storage_path)).toEqual(ORPHANS)
      expect(await count(db, `select 1 from storage.objects where bucket_id = 'customer-contract-documents'`)).toBe(10)
    })
  }, 600_000)

  it('creates every function with check_function_bodies = on (as production) before any temp table exists', async () => {
    await inTransaction(async (db) => {
      expect((await db.query<{ v: string }>(`select current_setting('check_function_bodies') as v`)).rows[0].v).toBe('on')
      expect(await count(db, `select 1 from pg_class where relname in ('wipe_key', 'wipe_rows', 'wipe_audit') and relpersistence = 't'`)).toBe(0)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
    })
  }, 600_000)

  it('is idempotent: a rerun with no customers left is a no-op', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      const audit = await count(db, `select 1 from audit_logs`)
      const queue = await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: true, reason: 'no_customers' } })
      expect(await count(db, `select 1 from audit_logs`)).toBe(audit)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)).toBe(queue)
    })
  }, 600_000)

  it('is a no-op when none of the listed customers exists, whatever other customers exist (staging, replay)', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      await db.exec(`set session_replication_role = replica`)
      await seed(db, 'public.customers', { id: OUTSIDE, company_id: OTHER, is_test_data: false })
      await db.exec(`set session_replication_role = origin`)
      const before = (await db.query(`select * from customers order by id`)).rows
      const audit = await count(db, `select 1 from audit_logs`)
      const queue = await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: true, reason: 'no_listed_customers_present' } })
      expect((await db.query(`select * from customers order by id`)).rows).toEqual(before)
      expect(await count(db, `select 1 from audit_logs`)).toBe(audit)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)).toBe(queue)
    })
  }, 600_000)

  it('still aborts when one listed customer exists together with an unlisted one', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica`)
      await db.query(`delete from customers where id <> $1 and id = any($2)`, [C423, Object.keys(TARGETS)])
      await seed(db, 'public.customers', { id: OUTSIDE, company_id: OTHER, is_test_data: true })
      await db.exec(`set session_replication_role = origin; savepoint s`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_unlisted_customer_exists/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(2)
    })
  }, 600_000)

  it('aborts when any customer outside the list exists, before changing anything', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica`)
      await seed(db, 'public.customers', { id: OUTSIDE, company_id: OTHER, is_test_data: true })
      await db.exec(`set session_replication_role = origin; savepoint s`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_unlisted_customer_exists/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers where is_test_data`)).toBe(7)
    })
  }, 600_000)

  it('aborts when a listed customer is missing (count must be exactly 8)', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica; delete from customers where id = '${UNFLAGGED[1]}'; set session_replication_role = origin`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_target_count_mismatch/)
    })
  }, 600_000)

  it('aborts when a listed customer is in another company', async () => {
    await inTransaction(async (db) => {
      await db.exec(`set session_replication_role = replica; update customers set company_id = '${CC88}' where id = '${SANCTIONED}'; set session_replication_role = origin`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_company_mismatch/)
    })
  }, 600_000)

  it('aborts and restores every trigger and FORCE flag when a row in the deletion set belongs to another company', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      await db.exec(`set session_replication_role = replica;
        update customer_addresses set company_id = '${OTHER}' where customer_id = '423929a5-8ab5-468b-add4-8d107380ee29';
        set session_replication_role = origin; savepoint s`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_foreign_(company_row|owner_reference)/)
      await db.exec('rollback to savepoint s')
      expect(await triggerStates(db)).toEqual(before)
      expect(await count(db, `select 1 from pg_class where oid = 'gridex_correction_process.facts'::regclass and relforcerowsecurity`)).toBe(1)
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('aborts when an orphan contract file cannot be attributed to a test company prefix', async () => {
    await inTransaction(async (db) => {
      await db.query(`insert into storage.objects (bucket_id, name) values ('customer-contract-documents', $1)`, [`${OTHER}/stray.pdf`])
      await db.exec('savepoint s')
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_orphan_unattributed/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('does not queue contract files still referenced by a remaining row', async () => {
    await inTransaction(async (db) => {
      // A remaining (non-customer) row that references a path under a test company prefix keeps that object.
      await db.query(`insert into storage.objects (bucket_id, name) values ('customer-contract-documents', $1)`, [`${B3AD}/kept.pdf`])
      await db.exec(`create table public.zz_fixture_path_refs (id uuid primary key default gen_random_uuid(), storage_path text)`)
      await db.query(`insert into public.zz_fixture_path_refs (storage_path) values ($1)`, [`${B3AD}/kept.pdf`])
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where storage_path = $1`, [`${B3AD}/kept.pdf`])).toBe(0)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where source_table = 'storage.objects:orphan'`)).toBe(2)
    })
  }, 600_000)

  it('refuses a non-owner role', async () => {
    await inTransaction(async (db) => {
      await db.exec(`grant usage on schema gridex_private to service_role; grant create on schema gridex_private to service_role; set role service_role`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_owner_required|permission denied|must be owner/)
    })
  }, 600_000)

  it('aborts if any wiped id is still present anywhere at the final verification', async () => {
    await inTransaction(async (db) => {
      // A row outside the FK/non-FK graph whose reference column still holds a wiped customer id must abort the run.
      await db.exec(`create table public.zz_stray_ref (id uuid primary key default gen_random_uuid(), entity_id text, blob jsonb)`)
      await db.query(`insert into public.zz_stray_ref (entity_id, blob) values ($1, $2)`, [SANCTIONED, JSON.stringify({ seen: SANCTIONED })])
      await db.exec('savepoint s')
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_reference_remaining/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('re-enables guards on a table with pending deferred trigger events (no 55006)', async () => {
    await inTransaction(async (db) => {
      // A deferred constraint trigger queues an event per deleted row; ALTER TABLE ... ENABLE TRIGGER on
      // that table must not run while events are pending (production dry run failed with 55006).
      await db.exec(`create function public.zz_fixture_deferred_noop() returns trigger language plpgsql as $$ begin return null; end $$;
        create constraint trigger zz_fixture_deferred after delete on public.customer_addresses
          deferrable initially deferred for each row execute function public.zz_fixture_deferred_noop()`)
      const before = await triggerStates(db)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
      expect(await count(db, `select 1 from customer_addresses`)).toBe(0)
      expect(await triggerStates(db)).toEqual(before)
      expect(await count(db, `select 1 from pg_class where oid = 'gridex_correction_process.facts'::regclass and relforcerowsecurity`)).toBe(1)
    })
  }, 600_000)

  /** Plants fixture rows in a released savepoint: they get a subtransaction xid, so the purge's
   *  own-transaction (xmin) rule cannot be what removes them. */
  async function plant(db: PGlite, fn: () => Promise<void>) {
    await db.exec(`savepoint fx; set session_replication_role = replica`)
    await fn()
    await db.exec(`set session_replication_role = origin; release savepoint fx`)
  }
  const C423 = '423929a5-8ab5-468b-add4-8d107380ee29'

  it('deletes a RESTRICT foreign-key cycle inside the deletion set in one statement', async () => {
    await inTransaction(async (db) => {
      const poa = uuid()
      const snapshot = uuid()
      const site = (await db.query<{ id: string }>(`select id from customer_sites where customer_id = $1`, [C423])).rows[0].id
      await plant(db, async () => {
        // Power of attorney reached only through the site (no customer_id): the bulk customer delete cascades the
        // snapshot but not the power of attorney, and each RESTRICTs the other's delete.
        // As in production, the sanctioned customer has no power of attorney (its delete function requires that).
        await db.query(`delete from public.powers_of_attorney where customer_id = $1`, [SANCTIONED])
        // En fullmakt utan customer_id är en historisk rad som prods NOT NULL (r443) inte längre tar
        // emot; som company_id-fallen nedan modelleras den i transaktionen.
        await db.exec('alter table public.powers_of_attorney alter column customer_id drop not null')
        await seed(db, 'public.powers_of_attorney', { id: poa, company_id: B3AD, customer_id: null, customer_site_id: site })
        await seed(db, 'public.customer_onboarding_legal_snapshots', { id: snapshot, company_id: B3AD, customer_id: C423, power_of_attorney_id: poa })
        await db.query(`update public.powers_of_attorney set legal_snapshot_id = $1 where id = $2`, [snapshot, poa])
      })
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
      expect(await count(db, `select 1 from customer_onboarding_legal_snapshots where id = $1`, [snapshot])).toBe(0)
      expect(await count(db, `select 1 from powers_of_attorney where id = $1`, [poa])).toBe(0)
    })
  }, 600_000)

  it('removes an audit row written by a trigger inside a subtransaction (EXCEPTION block) by id/jsonb match', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create function public.zz_fixture_audit_on_delete() returns trigger language plpgsql as $$ begin
          insert into public.audit_logs (company_id, entity_type, entity_id, action, system_actor, actor_type, metadata)
          values (old.company_id, 'customer_address', old.id::text, 'customer_address.deleted', 'fixture', 'system',
            jsonb_build_object('customer_id', old.customer_id));
          return old; end $$;
        create trigger zz_fixture_audit_on_delete after delete on public.customer_addresses
          for each row execute function public.zz_fixture_audit_on_delete()`)
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs where action = 'customer_address.deleted'`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs`)).toBe(1)
    })
  }, 600_000)

  it('removes an id-less audit row written by a trigger in a subtransaction of this run (xmin rule), not planted ones', async () => {
    await inTransaction(async (db) => {
      await plant(db, async () => {
        await seed(db, 'public.audit_logs', { company_id: null, entity_type: 'fixture_planted', entity_id: 'n/a', action: 'fixture.planted',
          system_actor: 'fixture', actor_type: 'system' })
      })
      await db.exec(`create function public.zz_fixture_idless_audit() returns trigger language plpgsql as $$ begin
          insert into public.audit_logs (company_id, entity_type, entity_id, action, system_actor, actor_type)
          values (null, 'fixture_idless', 'n/a', 'fixture.idless', 'fixture', 'system');
          return old; end $$;
        create trigger zz_fixture_idless_audit after delete on public.customer_addresses
          for each row execute function public.zz_fixture_idless_audit()`)
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs where action = 'fixture.idless'`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs where action = 'fixture.planted'`)).toBe(1)
    })
  }, 600_000)

  it('removes audit rows for a deleted row with a non-id single-column key, and for composite-key rows via their root id', async () => {
    await inTransaction(async (db) => {
      const seq = uuid()
      const key = uuid()
      await db.exec(`create table public.zz_fixture_composite (customer_id uuid not null references public.customers(id),
          seq uuid not null, primary key (customer_id, seq));
        create table public.zz_fixture_natural (natural_key uuid primary key, customer_id uuid not null references public.customers(id))`)
      await plant(db, async () => {
        await db.query(`insert into public.zz_fixture_composite values ($1, $2)`, [C423, seq])
        await db.query(`insert into public.zz_fixture_natural values ($1, $2)`, [key, C423])
        // Composite keys are not row identities; their audit rows are caught through the root-id component.
        await seed(db, 'public.audit_logs', { company_id: B3AD, entity_type: 'fixture_composite', entity_id: seq, action: 'fixture.composite',
          new_values: { customer_id: C423, seq }, system_actor: 'fixture', actor_type: 'system' })
        await seed(db, 'public.audit_logs', { company_id: B3AD, entity_type: 'fixture_natural', entity_id: 'n/a', resource_id: key.toUpperCase(),
          action: 'fixture.natural', system_actor: 'fixture', actor_type: 'system' })
      })
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs where action in ('fixture.composite', 'fixture.natural')`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs`)).toBe(1)
    })
  }, 600_000)

  it('deletes gaps and witnesses that reference purged target facts, and keeps other-tenant facts untouched', async () => {
    await inTransaction(async (db) => {
      const otherFacts = async () => ({
        facts: (await db.query(`select * from gridex_correction_process.facts where company_id = $1 order by id`, [OTHER])).rows,
        gaps: (await db.query(`select g.* from gridex_correction_process.gaps g join gridex_correction_process.facts f on f.id = g.fact_id
          where f.company_id = $1 order by g.fact_id`, [OTHER])).rows,
      })
      const before = await otherFacts()
      expect(before.facts).toHaveLength(1)
      expect(before.gaps).toHaveLength(1)
      let factId = 0
      await plant(db, async () => {
        factId = (await db.query<{ id: number }>(`insert into gridex_correction_process.facts
          (table_name, row_id, operation, company_id, old_fact, new_fact, facts_hash)
          values ('customer_sites', $1, 'UPDATE', $2, $3, $3, 'target') returning id`,
        [uuid(), B3AD, JSON.stringify({ customer_id: C423 })])).rows[0].id
        await db.query(`insert into gridex_correction_process.gaps (fact_id, reason, old_scope) values ($1, 'company_changed', $2)`,
          [factId, JSON.stringify({ customer_id: C423 })])
        await db.query(`insert into gridex_correction_process.witnesses (fact_id, company_id, facts_hash) values ($1, $2, 'target')`, [factId, B3AD])
      })
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from gridex_correction_process.facts where id = $1`, [factId])).toBe(0)
      expect(await count(db, `select 1 from gridex_correction_process.gaps where fact_id = $1`, [factId])).toBe(0)
      expect(await count(db, `select 1 from gridex_correction_process.witnesses where fact_id = $1`, [factId])).toBe(0)
      expect(await otherFacts()).toEqual(before)
    })
  }, 600_000)

  it('final verification is case-insensitive: an upper-case wiped id still aborts', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create table public.zz_stray_upper (id uuid primary key default gen_random_uuid(), entity_id text)`)
      await db.query(`insert into public.zz_stray_upper (entity_id) values ($1)`, [SANCTIONED.toUpperCase()])
      await db.exec('savepoint s')
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_reference_remaining/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('purges target audit rows that mention a root id only inside jsonb, in any letter case, in one scan', async () => {
    await inTransaction(async (db) => {
      await plant(db, async () => {
        await seed(db, 'public.audit_logs', { company_id: B3AD, entity_type: 'note', entity_id: 'free-text', action: 'note.added',
          metadata: { nested: [{ ref: `x-${SANCTIONED.toUpperCase()}-y` }] }, system_actor: 'fixture', actor_type: 'system' })
        await db.query(`insert into public.masterdata_audit_log (entity_type, entity_id, action, new_data) values ('note', $1, 'update', $2)`,
          [uuid(), JSON.stringify({ text: `see ${C423.toUpperCase()}` })])
      })
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs where action = 'note.added'`)).toBe(0)
      expect(await count(db, `select 1 from masterdata_audit_log`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs`)).toBe(1)
    })
  }, 600_000)

  it('a composite key component without FK (message id) does not pull in or flag unrelated rows', async () => {
    await inTransaction(async (db) => {
      const message = uuid()
      await db.exec(`create table public.zz_fixture_supply_end (customer_id uuid not null references public.customers(id),
          source_message_id uuid not null, primary key (customer_id, source_message_id));
        create table public.zz_fixture_messages (id uuid primary key, company_id uuid);
        create table public.zz_fixture_message_refs (id uuid primary key default gen_random_uuid(), company_id uuid, source_message_id uuid)`)
      await plant(db, async () => {
        await db.query(`insert into public.zz_fixture_supply_end values ($1, $2)`, [C423, message])
        await db.query(`insert into public.zz_fixture_messages values ($1, $2)`, [message, B3AD])
        await db.query(`insert into public.zz_fixture_message_refs (company_id, source_message_id) values ($1, $2)`, [B3AD, message])
        await seed(db, 'public.audit_logs', { company_id: B3AD, entity_type: 'market_message', entity_id: message, action: 'message.received', system_actor: 'fixture', actor_type: 'system' })
      })
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
      expect(await count(db, `select 1 from public.zz_fixture_supply_end`)).toBe(0)
      expect(await count(db, `select 1 from public.zz_fixture_messages where id = $1`, [message])).toBe(1)
      expect(await count(db, `select 1 from public.zz_fixture_message_refs where source_message_id = $1`, [message])).toBe(1)
      expect(await count(db, `select 1 from audit_logs where action = 'message.received'`)).toBe(1)
    })
  }, 600_000)

  it('a borrowed identity (PK = message id with FK to a message outside the set) does not flag other rows', async () => {
    await inTransaction(async (db) => {
      const message = uuid()
      await db.exec(`create table public.zz_fixture_messages (id uuid primary key, company_id uuid);
        create table public.zz_fixture_transitions (source_message_id uuid primary key references public.zz_fixture_messages(id),
          customer_id uuid not null references public.customers(id));
        create table public.zz_fixture_message_refs (id uuid primary key default gen_random_uuid(), company_id uuid, source_message_id uuid)`)
      await plant(db, async () => {
        await db.query(`insert into public.zz_fixture_messages values ($1, $2)`, [message, B3AD])
        await db.query(`insert into public.zz_fixture_transitions values ($1, $2)`, [message, C423])
        await db.query(`insert into public.zz_fixture_message_refs (company_id, source_message_id) values ($1, $2)`, [B3AD, message])
      })
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
      expect(await count(db, `select 1 from public.zz_fixture_transitions`)).toBe(0)
      expect(await count(db, `select 1 from public.zz_fixture_messages where id = $1`, [message])).toBe(1)
      expect(await count(db, `select 1 from public.zz_fixture_message_refs where source_message_id = $1`, [message])).toBe(1)
    })
  }, 600_000)

  it('deletes domain_events whose text aggregate_id is the id of a deleted contract', async () => {
    await inTransaction(async (db) => {
      const contract = (await db.query<{ id: string }>(`select id from customer_contracts where customer_id = $1`, [C423])).rows[0].id
      const event = uuid()
      await plant(db, async () => {
        await seed(db, 'public.domain_events', { id: event, company_id: B3AD, aggregate_id: contract.toUpperCase(), event_type: 'contract.signed', aggregate_type: 'customer_contract' })
      })
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from domain_events where id = $1`, [event])).toBe(0)
    })
  }, 600_000)

  it('deletes mirrored domain_events/event_outbox rows sharing ids with deleted canonical events; other tenants stay', async () => {
    await inTransaction(async (db) => {
      const contract = (await db.query<{ id: string }>(`select id from customer_contracts where customer_id = $1`, [C423])).rows[0].id
      const event = uuid()
      const outbox = uuid()
      const otherEvent = uuid()
      await plant(db, async () => {
        await seed(db, 'public.canonical_domain_events', { id: event, company_id: B3AD, aggregate_type: 'customer_contract', aggregate_id: contract, event_type: 'contract.signed', idempotency_key: uuid() })
        await seed(db, 'public.canonical_event_outbox', { id: outbox, company_id: B3AD, domain_event_id: event })
        await seed(db, 'public.domain_events', { id: event, company_id: B3AD, aggregate_id: contract, event_type: 'contract.signed', aggregate_type: 'customer_contract' })
        await seed(db, 'public.event_outbox', { id: outbox, company_id: B3AD, domain_event_id: event, destination_type: 'internal' })
        await seed(db, 'public.domain_events', { id: otherEvent, company_id: OTHER, aggregate_id: OTHER_ENTITY, event_type: 'company.updated', aggregate_type: 'company' })
        await seed(db, 'public.event_outbox', { company_id: OTHER, domain_event_id: otherEvent, destination_type: 'internal' })
      })
      const otherBefore = {
        de: (await db.query(`select * from domain_events where id = $1`, [otherEvent])).rows,
        eo: (await db.query(`select * from event_outbox where domain_event_id = $1`, [otherEvent])).rows,
      }
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from canonical_domain_events where id = $1`, [event])).toBe(0)
      expect(await count(db, `select 1 from canonical_event_outbox where id = $1`, [outbox])).toBe(0)
      expect(await count(db, `select 1 from domain_events where id = $1`, [event])).toBe(0)
      expect(await count(db, `select 1 from event_outbox where id = $1 or domain_event_id = $2`, [outbox, event])).toBe(0)
      expect((await db.query(`select * from domain_events where id = $1`, [otherEvent])).rows).toEqual(otherBefore.de)
      expect((await db.query(`select * from event_outbox where domain_event_id = $1`, [otherEvent])).rows).toEqual(otherBefore.eo)
    })
  }, 600_000)

  it('deletes canonical domain events whose aggregate_id is a key of any deleted row (not only roots)', async () => {
    await inTransaction(async (db) => {
      const contract = (await db.query<{ id: string }>(`select id from customer_contracts where customer_id = $1`, [C423])).rows[0].id
      const keep = uuid()
      await plant(db, async () => {
        await seed(db, 'public.canonical_domain_events', { company_id: B3AD, aggregate_type: 'customer_contract', aggregate_id: contract, event_type: 'contract.signed', idempotency_key: uuid() })
        await seed(db, 'public.canonical_domain_events', { id: keep, company_id: OTHER, aggregate_type: 'company', aggregate_id: OTHER_ENTITY, event_type: 'company.updated', idempotency_key: uuid() })
      })
      const before = (await db.query(`select * from canonical_domain_events where id = $1`, [keep])).rows
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from canonical_domain_events where aggregate_id = $1`, [contract])).toBe(0)
      expect((await db.query(`select * from canonical_domain_events where id = $1`, [keep])).rows).toEqual(before)
    })
  }, 600_000)

  it('pre-check lists every unknown uuid reference outside the deletion set (counts only) before deleting', async () => {
    await inTransaction(async (db) => {
      const contract = (await db.query<{ id: string }>(`select id from customer_contracts where customer_id = $1`, [C423])).rows[0].id
      await db.exec(`create table public.zz_unknown_a (id uuid primary key default gen_random_uuid(), company_id uuid, ref uuid);
        create table public.zz_unknown_b (id uuid primary key default gen_random_uuid(), company_id uuid, other_id uuid)`)
      await db.query(`insert into public.zz_unknown_a (company_id, ref) values ($1, $2)`, [B3AD, contract])
      await db.query(`insert into public.zz_unknown_b (company_id, other_id) values ($1, $2), ($1, $3)`, [B3AD, SANCTIONED, C423])
      await db.exec('savepoint s')
      const error = await db.exec(MIGRATION).then(() => null, (e: Error) => e.message)
      await db.exec('rollback to savepoint s')
      expect(error).toMatch(/^test_customer_wipe_unknown_references /)
      // Diagnostics name the deleted source relation whose identity was hit (target.column<-source=count).
      expect(error).toContain('public.zz_unknown_a.ref<-public.customer_contracts=1')
      expect(error).toContain('public.zz_unknown_b.other_id<-public.customers=2')
      for (const id of [contract, SANCTIONED, C423]) expect(error).not.toContain(id)
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('final verification collects every remaining reference and lists them with counts only', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create table public.zz_rem_a (id uuid primary key default gen_random_uuid(), entity_id text);
        create table public.zz_rem_b (id uuid primary key default gen_random_uuid(), entity_id text)`)
      await db.query(`insert into public.zz_rem_a (entity_id) values ($1)`, [SANCTIONED])
      await db.query(`insert into public.zz_rem_b (entity_id) values ($1), ($2)`, [C423, C423.toUpperCase()])
      await db.exec('savepoint s')
      const error = await db.exec(MIGRATION).then(() => null, (e: Error) => e.message)
      await db.exec('rollback to savepoint s')
      expect(error).toMatch(/^test_customer_wipe_reference_remaining /)
      expect(error).toContain('public.zz_rem_a.entity_id=1')
      expect(error).toContain('public.zz_rem_b.entity_id=2')
      for (const id of [SANCTIONED, C423]) expect(error?.toLowerCase()).not.toContain(id)
    })
  }, 600_000)

  it('skips global tables without tenant/reference columns (e.g. geodata) in the final verification', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create table public.zz_global_geodata (id uuid primary key default gen_random_uuid(), label text, feature jsonb)`)
      await db.query(`insert into public.zz_global_geodata (label, feature) values ($1, $2)`, [SANCTIONED, JSON.stringify({ near: SANCTIONED })])
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8 } })
      expect(await count(db, `select 1 from public.zz_global_geodata`)).toBe(1)
    })
  }, 600_000)

  it('still aborts on a remaining root id in a uuid column or in jsonb, in audit and referenced tables', async () => {
    await inTransaction(async (db) => {
      const cases: Array<{ name: string; plant: () => Promise<unknown>; error: RegExp }> = [
        { name: 'audit uuid column (other tenant)', error: /test_customer_wipe_(reference_remaining|foreign_company_audit_row)/,
          plant: () => seed(db, 'public.canonical_audit_events', { company_id: OTHER, aggregate_id: SANCTIONED, event_type: 'x', aggregate_type: 'customer', idempotency_key: uuid() }) },
        { name: 'audit jsonb (other tenant)', error: /test_customer_wipe_(reference_remaining|foreign_company_audit_row)/,
          plant: () => seed(db, 'public.audit_logs', { company_id: OTHER, entity_type: 'company', entity_id: OTHER_ENTITY, action: 'company.note',
            new_values: { mentions: SANCTIONED.toUpperCase() }, system_actor: 'fixture', actor_type: 'system' }) },
        { name: 'jsonb in a deletion-set table (other tenant row)', error: /test_customer_wipe_reference_remaining/,
          plant: () => seed(db, 'public.domain_events', { company_id: OTHER, aggregate_id: OTHER_ENTITY, event_type: 'company.note', aggregate_type: 'company',
            payload: { customer: SANCTIONED } }) },
        { name: 'uuid reference column without FK', error: /test_customer_wipe_unknown_references/,
          plant: async () => {
            await db.exec(`create table public.zz_ref_uuid (id uuid primary key default gen_random_uuid(), customer_id uuid)`)
            await db.query(`insert into public.zz_ref_uuid (customer_id) values ($1)`, [SANCTIONED])
          } },
      ]
      for (const c of cases) {
        await db.exec('savepoint c')
        await plant(db, async () => { await c.plant() })
        await expect(db.exec(MIGRATION), c.name).rejects.toThrow(c.error)
        await db.exec('rollback to savepoint c')
        expect(await count(db, `select 1 from customers`), c.name).toBe(8)
      }
    })
  }, 600_000)

  it('names only existing enabled BEFORE DELETE triggers as guards', async () => {
    expect(GUARDS.length).toBe(27)
    for (const guard of GUARDS) {
      const [table, name] = guard.split(':')
      expect(await count(template, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'
        and (tgtype & 2) <> 0 and (tgtype & 8) <> 0`, [table, name]), guard).toBe(1)
    }
  })

  it('needs the named guards: without one the delete is refused with the guard\'s own error', async () => {
    await inTransaction(async (db) => {
      await db.exec('savepoint s')
      const without = MIGRATION.replace("    'public.customer_legal_acceptances:zz_record_retention_target',\n", '')
      expect(without).not.toBe(MIGRATION)
      // The guard's own error, prefixed with the blocked table and trigger.
      const error = await db.exec(without).then(() => null, (e: Error) => e.message)
      expect(error).toMatch(/customer_record_native_class_retention_required/)
      expect(error).toMatch(/test_customer_wipe_delete_blocked .*public\.customer_legal_acceptances:zz_record_retention_target/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('needs the facts guards: without the append-only guard the fact-journal purge is refused', async () => {
    await inTransaction(async (db) => {
      await db.exec('savepoint s')
      const without = MIGRATION.replace("    'gridex_correction_process.facts:immutable',\n", '')
      expect(without).not.toBe(MIGRATION)
      const error = await db.exec(without).then(() => null, (e: Error) => e.message)
      expect(error).toMatch(/correction_process_append_only/)
      expect(error).toMatch(/test_customer_wipe_delete_blocked .*gridex_correction_process\.facts:immutable/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('storage confirm deletes the queue row, verifies before deleting, retries, is idempotent and writes no audit', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      await db.exec(`set local request.jwt.claims = '{"role":"service_role"}'; set local role service_role`)
      const claimed = (await db.query<{ c: Array<{ objectId: string; bucket: string; path: string }> }>(
        `select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c
      expect(claimed).toHaveLength(26)
      expect(Object.keys(claimed[0]).sort()).toEqual(['bucket', 'objectId', 'path'])
      await db.exec('reset role')
      // Pretend the remover deleted every object in storage except one contract document (still present).
      const present = claimed.find((o) => o.bucket === 'customer-contract-documents')!
      await db.query(`delete from storage.objects where bucket_id = 'customer-contract-documents' and name <> $1`, [present.path])
      await db.exec('set local role service_role')
      const missingId = claimed.find((o) => o.objectId !== present.objectId)!.objectId
      const results = claimed.map((o) => ({ objectId: o.objectId, outcome: o.objectId === missingId ? 'missing' : 'removed' }))
      const first = (await db.query<{ r: Record<string, number> }>(`select public.gridex_confirm_customer_test_wipe_storage_v1($1::jsonb) as r`, [JSON.stringify(results)])).rows[0].r
      // present was sent 'removed' but is still in storage, so it flips to failed/still_present.
      expect(first).toMatchObject({ removed: 24, missing: 1, failed: 1, still_present: 1, skipped: 0 })
      await db.exec('reset role')
      // removed + missing rows deleted from the queue; only the failed still-present row remains.
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1`)).toBe(1)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where id = $1 and status = 'failed'
        and last_error = 'storage_object_still_present' and attempts = 1`, [present.objectId])).toBe(1)
      // Idempotent: a repeat skips the deleted rows and re-fails the still-present one.
      await db.exec('set local role service_role')
      const again = (await db.query<{ r: Record<string, number> }>(`select public.gridex_confirm_customer_test_wipe_storage_v1($1::jsonb) as r`, [JSON.stringify(results)])).rows[0].r
      expect(again).toMatchObject({ skipped: 25, failed: 1, still_present: 1, removed: 0, missing: 0 })
      const retry = (await db.query<{ c: Array<{ objectId: string }> }>(`select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c
      expect(retry.map((o) => o.objectId)).toEqual([present.objectId])
      await db.exec('reset role')
      // No audit row is ever written by the storage confirm step.
      expect(await count(db, `select 1 from audit_logs where action = 'customer_test_wipe.storage_confirmed'`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs`)).toBe(1)
      await db.query(`update gridex_private.customer_test_wipe_storage_queue_v1 set attempts = 5 where id = $1`, [present.objectId])
      await db.exec('set local role service_role')
      expect((await db.query<{ c: unknown[] }>(`select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c).toHaveLength(0)
      await db.exec(`savepoint s; set local request.jwt.claims = '{"role":"authenticated"}'; set local role authenticated`)
      await expect(db.query(`select public.gridex_claim_customer_test_wipe_storage_v1(10)`)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    })
  }, 600_000)

  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  type PgError = { message: string; code?: string; detail?: string; hint?: string }
  const failure = (db: PGlite, sql: string) => db.exec(sql).then(() => null, (e: PgError) => e)
  const expectNoValues = (error: PgError | null, code: string) => {
    expect(error).not.toBeNull()
    expect(error!.code).toBe(code)
    for (const text of [error!.message, error!.detail ?? '', error!.hint ?? '']) expect(text).not.toMatch(UUID_RE)
  }

  it('re-raises a 23503 in the fallback path with its SQLSTATE and no ids, detail or hint', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create function public.zz_fixture_fk_raise() returns trigger language plpgsql as $$ begin
          raise exception using errcode = '23503', message = 'fk blocked ' || old.id, detail = old.customer_id::text, hint = old.id::text,
            constraint = 'zz_fixture_fk', table = 'customer_addresses', schema = 'public';
        end $$;
        create trigger zz_fixture_fk_raise before delete on public.customer_addresses for each row execute function public.zz_fixture_fk_raise();
        savepoint s`)
      const error = await failure(db, MIGRATION)
      await db.exec('rollback to savepoint s')
      expectNoValues(error, '23503')
      expect(error!.message).toMatch(/test_customer_wipe_delete_blocked/)
      expect(error!.message).toMatch(/zz_fixture_fk/)
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('re-raises a 23514 from a non-disabled check trigger with its SQLSTATE, table and trigger but no ids', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create function public.zz_fixture_check_raise() returns trigger language plpgsql as $$ begin
          raise exception using errcode = '23514', message = 'check failed for ' || old.id, detail = old.id::text, hint = old.customer_id::text,
            constraint = 'zz_fixture_check', table = 'customer_addresses', schema = 'public';
        end $$;
        create trigger zz_fixture_check_raise before delete on public.customer_addresses for each row execute function public.zz_fixture_check_raise();
        savepoint s`)
      const error = await failure(db, MIGRATION)
      await db.exec('rollback to savepoint s')
      expectNoValues(error, '23514')
      expect(error!.message).toMatch(/public\.customer_addresses:zz_fixture_check_raise/)
      expect(error!.message).toMatch(/zz_fixture_check/)
    })
  }, 600_000)

  it('re-raises any error outside the delete path with its SQLSTATE and no ids, detail or hint', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create function public.zz_fixture_update_raise() returns trigger language plpgsql as $$ begin
          raise exception using errcode = 'P0001', message = 'refused ' || new.id || ': "' || new.company_id || '"', detail = new.id::text, hint = new.id::text;
        end $$;
        create trigger zz_fixture_update_raise before update on public.customers for each row execute function public.zz_fixture_update_raise();
        savepoint s`)
      const error = await failure(db, MIGRATION)
      await db.exec('rollback to savepoint s')
      expectNoValues(error, 'P0001')
      expect(error!.message).toMatch(/public\.customers:zz_fixture_update_raise/)
    })
  }, 600_000)

  it('returns only counts (and the run id), never customer, site or metering point ids', async () => {
    await inTransaction(async (db) => {
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      const payload = { ...(result.rows[0].gridex_wipe_flagged_test_customers_v1 as Record<string, unknown>) }
      expect(payload).not.toHaveProperty('customer_ids')
      expect(payload).not.toHaveProperty('site_ids')
      expect(payload).not.toHaveProperty('metering_point_ids')
      delete payload.run_id
      expect(JSON.stringify(payload)).not.toMatch(UUID_RE)
    })
  }, 600_000)

  it('aborts when a row in the deletion set has a foreign company in any *_company_id column', async () => {
    await inTransaction(async (db) => {
      await db.exec(`create table public.zz_fixture_transfer (id uuid primary key, customer_id uuid not null references public.customers(id),
          source_company_id uuid, target_company_id uuid)`)
      await db.query(`insert into public.zz_fixture_transfer values ($1, $2, $3, $4)`, [uuid(), C423, B3AD, OTHER])
      await db.exec('savepoint s')
      const error = await failure(db, MIGRATION)
      await db.exec('rollback to savepoint s')
      expect(error?.message).toMatch(/test_customer_wipe_foreign_company_row public\.zz_fixture_transfer/)
      expect(error?.message).not.toMatch(UUID_RE)
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('does not queue a storage object that a remaining row still references; counts it as shared', async () => {
    await inTransaction(async (db) => {
      const doc = (await db.query<{ storage_path: string }>(`select d.storage_path from customer_contract_documents d
        join customer_contracts c on c.id = d.customer_contract_id where c.customer_id = $1 limit 1`, [C423])).rows[0]
      await db.exec(`create table public.zz_fixture_shared_files (id uuid primary key, file_path text not null)`)
      await db.query(`insert into public.zz_fixture_shared_files values ($1, $2)`, [uuid(), doc.storage_path])
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      const payload = result.rows[0].gridex_wipe_flagged_test_customers_v1 as { deleted: Record<string, number> }
      expect(payload.deleted.storage_shared_skipped).toBe(1)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where storage_path = $1`, [doc.storage_path])).toBe(0)
      expect(await count(db, `select 1 from zz_fixture_shared_files`)).toBe(1)
    })
  }, 600_000)

  describe('storage queue conditions (isolated)', () => {
    const QUEUE = 'gridex_private.customer_test_wipe_storage_queue_v1'
    const POA_CUSTOMER = '423929a5-8ab5-468b-add4-8d107380ee29'
    const queued = (db: PGlite, path: string) => count(db, `select 1 from ${QUEUE} where storage_path = $1`, [path])
    // powers_of_attorney.company_id is nulled so the row carries a path but no company_id of its own.
    async function poaPath(db: PGlite, path: string, company: string | null) {
      await db.query(`update powers_of_attorney set document_path = $1, company_id = $2 where customer_id = $3`, [path, company, POA_CUSTOMER])
    }
    const run = async (db: PGlite) =>
      ((await db.exec(MIGRATION)).filter((r) => r.rows.length)[0].rows[0].gridex_wipe_flagged_test_customers_v1 as { deleted: Record<string, number> })

    it('queues an object whose path carries a target company prefix (no company_id on the row)', async () => {
      await inTransaction(async (db) => {
        await db.exec('alter table powers_of_attorney alter column company_id drop not null')
        await poaPath(db, `${B3AD}/poa-prefix.pdf`, null)
        await run(db)
        expect(await queued(db, `${B3AD}/poa-prefix.pdf`)).toBe(1)
      })
    }, 600_000)

    it('does not queue an object with neither a target prefix nor a target company_id, even if a deleted row points at it', async () => {
      await inTransaction(async (db) => {
        await db.exec('alter table powers_of_attorney alter column company_id drop not null')
        await poaPath(db, `${OTHER}/poa-foreign.pdf`, null)
        await db.query(`insert into storage.objects (bucket_id, name) values ('customer-documents', $1)`, [`${OTHER}/poa-foreign.pdf`])
        await run(db)
        expect(await queued(db, `${OTHER}/poa-foreign.pdf`)).toBe(0)
        expect(await count(db, `select 1 from storage.objects where name = $1`, [`${OTHER}/poa-foreign.pdf`])).toBe(1)
      })
    }, 600_000)

    it('queues an object by the row company_id alone when the path has no target prefix', async () => {
      await inTransaction(async (db) => {
        await poaPath(db, `legacy/poa-by-company.pdf`, B3AD)
        await run(db)
        expect(await queued(db, `legacy/poa-by-company.pdf`)).toBe(1)
      })
    }, 600_000)

    it('skips an object also referenced by another company, counted as storage_shared_skipped', async () => {
      await inTransaction(async (db) => {
        await poaPath(db, `${B3AD}/poa-shared-company.pdf`, B3AD)
        await db.exec(`create table public.zz_fixture_other_company_files (id uuid primary key, company_id uuid not null, file_path text not null)`)
        await db.query(`insert into public.zz_fixture_other_company_files values ($1, $2, $3)`, [uuid(), OTHER, `${B3AD}/poa-shared-company.pdf`])
        const payload = await run(db)
        expect(payload.deleted.storage_shared_skipped).toBe(1)
        expect(await queued(db, `${B3AD}/poa-shared-company.pdf`)).toBe(0)
      })
    }, 600_000)

    it('skips an object also referenced by a remaining row of another table, but keeps an unrelated one queued', async () => {
      await inTransaction(async (db) => {
        await poaPath(db, `${B3AD}/poa-shared-remaining.pdf`, B3AD)
        // Any customer outside the 8 listed would abort the run, so the remaining referrer is a plain table.
        await db.exec(`create table public.zz_fixture_remaining_files (id uuid primary key, storage_key text not null)`)
        await db.query(`insert into public.zz_fixture_remaining_files values ($1, $2)`, [uuid(), `${B3AD}/poa-shared-remaining.pdf`])
        const payload = await run(db)
        expect(payload.deleted.storage_shared_skipped).toBe(1)
        expect(await queued(db, `${B3AD}/poa-shared-remaining.pdf`)).toBe(0)
        expect(await count(db, `select 1 from ${QUEUE} where source_table = 'public.customer_invoices'`)).toBe(8)
      })
    }, 600_000)
  })

  it('matches non-uuid text key values only on audit rows of the target companies, not on company-less rows', async () => {
    await inTransaction(async (db) => {
      const code = 'ZZTEXTKEY-0001'
      await db.exec(`create table public.zz_fixture_textkey (code text primary key, customer_id uuid not null references public.customers(id))`)
      await plant(db, async () => {
        await db.query(`insert into public.zz_fixture_textkey values ($1, $2)`, [code, C423])
        await seed(db, 'public.audit_logs', { company_id: B3AD, entity_type: 'fixture_textkey', entity_id: 'n/a', resource_id: code,
          action: 'fixture.textkey.target', system_actor: 'fixture', actor_type: 'system' })
        await seed(db, 'public.audit_logs', { company_id: null, entity_type: 'fixture_textkey', entity_id: 'n/a', resource_id: code,
          action: 'fixture.textkey.global', system_actor: 'fixture', actor_type: 'system' })
      })
      await db.exec(MIGRATION)
      expect(await count(db, `select 1 from audit_logs where action = 'fixture.textkey.target'`)).toBe(0)
      expect(await count(db, `select 1 from audit_logs where action = 'fixture.textkey.global'`)).toBe(1)
    })
  }, 600_000)

  it('storage RPCs check the caller by session user or JWT role, not the SECURITY DEFINER owner', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'zz_fixture_caller') then create role zz_fixture_caller; end if; end $$;
        grant execute on function public.gridex_claim_customer_test_wipe_storage_v1(integer) to zz_fixture_caller;
        grant execute on function public.gridex_confirm_customer_test_wipe_storage_v1(jsonb) to zz_fixture_caller;
        savepoint s; set local request.jwt.claims = '{"role":"authenticated"}'; set local session authorization zz_fixture_caller`)
      await expect(db.query(`select public.gridex_claim_customer_test_wipe_storage_v1(10)`)).rejects.toThrow(/customer_test_wipe_storage_service_role_required/)
      await db.exec('rollback to savepoint s')
      await db.exec(`savepoint s; set local request.jwt.claims = '{"role":"authenticated"}'; set local session authorization zz_fixture_caller`)
      await expect(db.query(`select public.gridex_confirm_customer_test_wipe_storage_v1($1::jsonb)`,
        [JSON.stringify([{ objectId: uuid(), outcome: 'removed' }])])).rejects.toThrow(/customer_test_wipe_storage_service_role_required/)
      await db.exec('rollback to savepoint s')
      await db.exec(`savepoint s; set local request.jwt.claims = '{"role":"service_role"}'; set local session authorization zz_fixture_caller`)
      expect((await db.query<{ c: unknown[] }>(`select public.gridex_claim_customer_test_wipe_storage_v1(10) as c`)).rows[0].c.length).toBeGreaterThan(0)
      await db.exec('rollback to savepoint s')
    })
  }, 600_000)

  it('never uses session_replication_role or CASCADE DDL', () => {
    const code = MIGRATION.replace(/--.*$/gm, '')
    expect(code).not.toMatch(/session_replication_role/i)
    expect(code).not.toMatch(/\bCASCADE\b/i)
  })
})
