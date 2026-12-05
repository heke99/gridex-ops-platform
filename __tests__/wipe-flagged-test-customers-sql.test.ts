// Behaviour tests for supabase/migrations/20261207120000_wipe_flagged_test_customers.sql against the
// complete GEN export (every table, FK, trigger and function). The migration text runs verbatim.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261207120000_wipe_flagged_test_customers.sql', 'utf8')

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
  await seed(db, 'public.customer_invoices', { company_id: company, customer_id: customer, pdf_path: `companies/${company}/invoices/${customer}.pdf`, metadata: { bucket: 'customer-invoices' }, invoice_reference: `INV-${customer}` })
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
    // Other tenant: company-level rows (no customers) that must stay untouched.
    await seed(template, 'public.data_quality_issues', { company_id: OTHER, entity_id: OTHER_ENTITY })
    await seed(template, 'public.domain_events', { company_id: OTHER, aggregate_id: OTHER_ENTITY, event_type: 'company.updated', aggregate_type: 'company' })
    await seed(template, 'public.audit_logs', { company_id: OTHER, entity_type: 'company', entity_id: OTHER_ENTITY, action: 'company.updated',
      old_values: { email: 'other@example.test', phone: '+4671' }, system_actor: 'fixture', actor_type: 'system' })
    await template.query(`insert into storage.objects (bucket_id, name) values ('customer-documents', $1)`, [`${OTHER}/keep.pdf`])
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

  it('removes all 8 listed customers (6 flagged, 2 owner-confirmed) with sites, metering points and children', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      const other = await otherSnapshot(db)
      const auditBefore = await count(db, `select 1 from audit_logs`)
      const [result] = (await db.exec(MIGRATION)).filter((r) => r.rows.length)
      expect(result.rows[0]).toMatchObject({ gridex_wipe_flagged_test_customers_v1: { noop: false, customers: 8, deleted: { storage_orphans_queued: 2 } } })
      expect(await count(db, `select 1 from customers`)).toBe(0)
      expect(await count(db, `select 1 from customer_sites`)).toBe(0)
      expect(await count(db, `select 1 from metering_points`)).toBe(0)
      for (const table of ['customer_contracts', 'customer_legal_acceptances', 'customer_addresses', 'customer_billing_profile_revisions',
        'normalized_metering_values', 'customer_portal_api_access_logs', 'platform_usage_events', 'powers_of_attorney', 'customer_invoices']) {
        expect(await count(db, `select 1 from ${table} where customer_id = any($1)`, [ids]), table).toBe(0)
      }
      expect(await count(db, `select 1 from domain_events where subject_customer_id = any($1) or aggregate_id = any($2)`, [ids, ids])).toBe(0)
      expect(await count(db, `select 1 from data_quality_issues where entity_id::text = any($1)`, [ids])).toBe(0)
      // Owner-confirmed unflagged customers were marked via the system actor first.
      const confirmed = (await db.query<Record<string, unknown>>(`select entity_id, actor_user_id, actor_type, system_actor, metadata from audit_logs
        where action = 'customer.test_data_confirmed' order by entity_id`)).rows
      expect(confirmed.map((row) => row.entity_id)).toEqual([...UNFLAGGED].sort())
      for (const row of confirmed) {
        expect(row).toMatchObject({ actor_user_id: null, actor_type: 'system', system_actor: 'migration:20261207120000_wipe_flagged_test_customers',
          metadata: { reason: 'owner_confirmed_test_data', confirmed: '2026-12-05' } })
      }
      // Other tenant untouched (rows and storage), companies kept.
      const otherAfter = await otherSnapshot(db)
      expect(otherAfter.dq).toEqual(other.dq)
      expect(otherAfter.de).toEqual(other.de)
      expect(otherAfter.audit).toEqual(other.audit)
      expect(otherAfter.objects).toEqual(other.objects)
      expect(await count(db, `select 1 from companies`)).toBe(4)
      // Guards re-enabled, no trigger state changed.
      expect(await triggerStates(db)).toEqual(before)
      for (const guard of GUARDS) {
        const [table, name] = guard.split(':')
        expect(await count(db, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'`, [table, name]), guard).toBe(1)
      }
      // Audit kept and unmasked (owner decision: no masking); receipts via the system actor.
      expect(await count(db, `select 1 from audit_logs where action = 'customer.created' and entity_id = any($1) and new_values ? 'email'`, [ids])).toBe(8)
      expect(await count(db, `select 1 from audit_logs where entity_id = any($1) and old_values ->> 'personal_number' = '199001019802'`, [ids])).toBe(8)
      expect(await count(db, `select 1 from masterdata_audit_log where old_data ->> 'address_line_1' = 'Gatan 1'`)).toBe(8)
      expect(await count(db, `select 1 from audit_logs`)).toBeGreaterThan(auditBefore)
      const sanctioned = (await db.query<Record<string, unknown>>(`select actor_user_id, actor_type, system_actor, metadata from audit_logs
        where action = 'customer.deleted_test' and entity_id = $1`, [SANCTIONED])).rows
      expect(sanctioned).toHaveLength(1)
      expect(sanctioned[0]).toMatchObject({ actor_user_id: null, actor_type: 'system', system_actor: 'migration:20261207120000_wipe_flagged_test_customers',
        metadata: { reason: 'owner_approved_test_data_wipe', approved: '2026-12-04', migration: '20261207120000_wipe_flagged_test_customers', actor_type: 'system' } })
      expect(await count(db, `select 1 from audit_logs where action = 'customer.test_wipe_purged'`)).toBe(8)
      expect(await count(db, `select 1 from audit_logs where action like 'customer.test_wipe%' and (actor_user_id is not null or actor_type <> 'system'
        or metadata ->> 'reason' is distinct from 'owner_approved_test_data_wipe')`)).toBe(0)
      // Storage queued (rows' objects + orphans), never deleted from SQL.
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where status = 'pending'`)).toBe(26)
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where bucket = 'customer-invoices' and storage_path like 'companies/%/invoices/%.pdf'`)).toBe(8)
      expect((await db.query<{ storage_path: string }>(`select storage_path from gridex_private.customer_test_wipe_storage_queue_v1
        where source_table = 'storage.objects:orphan' order by 1`)).rows.map((row) => row.storage_path)).toEqual(ORPHANS)
      expect(await count(db, `select 1 from storage.objects where bucket_id = 'customer-contract-documents'`)).toBe(10)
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

  it('aborts and restores every trigger when a row in the deletion set belongs to another company', async () => {
    await inTransaction(async (db) => {
      const before = await triggerStates(db)
      await db.exec(`set session_replication_role = replica;
        update customer_addresses set company_id = '${OTHER}' where customer_id = '423929a5-8ab5-468b-add4-8d107380ee29';
        set session_replication_role = origin; savepoint s`)
      await expect(db.exec(MIGRATION)).rejects.toThrow(/test_customer_wipe_foreign_(company_row|owner_reference)/)
      await db.exec('rollback to savepoint s')
      expect(await triggerStates(db)).toEqual(before)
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

  it('PII masking stays off; when switched on it masks only the wiped ids and keeps rows, actions, timestamps and ids', async () => {
    expect(MIGRATION).toMatch(/p_mask_audit_pii => false\n\);/)
    await inTransaction(async (db) => {
      const before = (await db.query<{ id: string; action: string; created_at: string }>(`select id, action, created_at::text from audit_logs where entity_id = any($1) order by id`, [ids])).rows
      const other = await otherSnapshot(db)
      const on = MIGRATION.replace('p_mask_audit_pii => false\n);', 'p_mask_audit_pii => true\n);')
      expect(on).not.toBe(MIGRATION)
      await db.exec(on)
      const after = (await db.query<{ id: string; action: string; created_at: string }>(`select id, action, created_at::text from audit_logs where entity_id = any($1) order by id`, [ids])).rows
      expect(after.filter((row) => before.some((b) => b.id === row.id))).toEqual(before)
      const updated = (await db.query<{ old_values: Record<string, unknown>; new_values: Record<string, unknown>; entity_id: string }>(
        `select entity_id, old_values, new_values from audit_logs where action = 'customer.updated' and entity_id = any($1)`, [ids])).rows
      expect(updated).toHaveLength(8)
      for (const row of updated) {
        expect(row.old_values).toMatchObject({ id: row.entity_id, status: 'draft', first_name: '[maskerad]', last_name: '[maskerad]',
          personal_number: '[maskerad]', email: '[maskerad]', phone: '[maskerad]', contact: { phone: '[maskerad]', customer_id: row.entity_id } })
        expect(row.new_values).toMatchObject({ id: row.entity_id, status: 'active', billing_street: '[maskerad]', billing_postal_code: '[maskerad]', billing_city: '[maskerad]' })
      }
      expect(await count(db, `select 1 from audit_logs where action = 'customer.deleted_test' and old_values ->> 'personal_number' = '[maskerad]' and old_values ->> 'id' = $1`, [SANCTIONED])).toBe(1)
      const md = (await db.query<{ old_data: Record<string, unknown>; new_data: Record<string, unknown> }>(`select old_data, new_data from masterdata_audit_log`)).rows
      expect(md).toHaveLength(8)
      for (const row of md) {
        expect(row.old_data).toMatchObject({ address_line_1: '[maskerad]', postal_code: '[maskerad]', city: '[maskerad]', contact_name: '[maskerad]', phone: '[maskerad]' })
        expect(row.new_data).toMatchObject({ address_line_1: '[maskerad]', grid_area_code: 'ABC' })
        expect(typeof row.old_data.id).toBe('string')
      }
      expect((await otherSnapshot(db)).audit).toEqual(other.audit)
    })
  }, 600_000)

  it('needs the named guards: without one the delete is refused with the guard\'s own error', async () => {
    await inTransaction(async (db) => {
      await db.exec('savepoint s')
      const without = MIGRATION.replace("    'public.customer_legal_acceptances:zz_record_retention_target',\n", '')
      expect(without).not.toBe(MIGRATION)
      await expect(db.exec(without)).rejects.toThrow(/customer_record_native_class_retention_required/)
      await db.exec('rollback to savepoint s')
      expect(await count(db, `select 1 from customers`)).toBe(8)
    })
  }, 600_000)

  it('names only existing enabled BEFORE DELETE triggers as guards', async () => {
    expect(GUARDS.length).toBe(20)
    for (const guard of GUARDS) {
      const [table, name] = guard.split(':')
      expect(await count(template, `select 1 from pg_trigger where tgrelid = $1::regclass and tgname = $2 and tgenabled = 'O'
        and (tgtype & 2) <> 0 and (tgtype & 8) <> 0`, [table, name]), guard).toBe(1)
    }
  })

  it('storage job functions: verify before mark, retries, idempotent, system-actor audit, service role only', async () => {
    await inTransaction(async (db) => {
      await db.exec(MIGRATION)
      await db.exec(`set local request.jwt.claims = '{"role":"service_role"}'; set local role service_role`)
      const claimed = (await db.query<{ c: Array<{ objectId: string; bucket: string; path: string }> }>(
        `select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c
      expect(claimed).toHaveLength(26)
      expect(Object.keys(claimed[0]).sort()).toEqual(['bucket', 'objectId', 'path'])
      await db.exec('reset role')
      // The orphans and contract files are still in storage.objects; pretend the remover deleted all but one.
      const present = claimed.find((o) => o.bucket === 'customer-contract-documents')!
      await db.query(`delete from storage.objects where not (bucket_id = $1 and name = $2) and bucket_id = 'customer-contract-documents'`, [present.bucket, present.path])
      await db.exec('set local role service_role')
      const failedId = claimed.find((o) => o.objectId !== present.objectId)!.objectId
      const missingId = claimed.find((o) => o.objectId !== present.objectId && o.objectId !== failedId)!.objectId
      const results = claimed.map((o) => ({ objectId: o.objectId, outcome: o.objectId === failedId ? 'failed' : o.objectId === missingId ? 'missing' : 'removed',
        ...(o.objectId === failedId ? { errorCode: 'storage_remove_failed' } : {}) }))
      const first = (await db.query<{ r: Record<string, number> }>(`select public.gridex_confirm_customer_test_wipe_storage_v1($1::jsonb) as r`, [JSON.stringify(results)])).rows[0].r
      expect(first).toMatchObject({ removed: 23, missing: 1, failed: 2, still_present: 1, skipped: 0 })
      const again = (await db.query<{ r: Record<string, number> }>(`select public.gridex_confirm_customer_test_wipe_storage_v1($1::jsonb) as r`, [JSON.stringify(results)])).rows[0].r
      expect(again).toMatchObject({ skipped: 24, failed: 2 })
      const retry = (await db.query<{ c: Array<{ objectId: string }> }>(`select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c
      expect(retry.map((o) => o.objectId).sort()).toEqual([present.objectId, failedId].sort())
      await db.exec('reset role')
      expect(await count(db, `select 1 from gridex_private.customer_test_wipe_storage_queue_v1 where id = $1 and status = 'failed' and last_error = 'storage_object_still_present' and attempts = 2`, [present.objectId])).toBe(1)
      await db.query(`update gridex_private.customer_test_wipe_storage_queue_v1 set attempts = 5 where id = $1`, [present.objectId])
      expect((await db.query<{ c: unknown[] }>(`select public.gridex_claim_customer_test_wipe_storage_v1(500) as c`)).rows[0].c).toHaveLength(1)
      expect(await count(db, `select 1 from audit_logs where action = 'customer_test_wipe.storage_confirmed' and actor_user_id is null and actor_type = 'system'
        and system_actor = 'gridex_customer_test_wipe_storage_job' and not (metadata ? 'path') and not (metadata ? 'bucket')`)).toBe(2)
      await db.exec(`savepoint s; set local request.jwt.claims = '{"role":"authenticated"}'; set local role authenticated`)
      await expect(db.query(`select public.gridex_claim_customer_test_wipe_storage_v1(10)`)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    })
  }, 600_000)

  it('never uses session_replication_role or CASCADE DDL', () => {
    const code = MIGRATION.replace(/--.*$/gm, '')
    expect(code).not.toMatch(/session_replication_role/i)
    expect(code).not.toMatch(/\bCASCADE\b/i)
  })
})
