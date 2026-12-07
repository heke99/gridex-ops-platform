// Gallring av härledda kunddata (customer_monthly_metrics, normalized_metering_values,
// customer_case_attachments): kör de riktiga migrationerna 20261205100000 och
// 20261205100100 i PGlite över faktisk DDL från supabase/schema.sql och den
// faktiska audit19-hjälparen på main (92049c39, rekonstruerad från fixture +
// 20261201160200 + 20261202061100).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const capture = readFileSync('__tests__/fixtures/audit19-move-out-pre-api60.sql', 'utf8')
const purgeMigration = readFileSync('supabase/migrations/20261205100000_customer_derived_data_purge.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261205100100_audit19_qualify_customer_data_purge_consumers.sql', 'utf8')
const helper = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
const purge = 'public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)'
const setter = 'public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,text,integer,text)'
const outcome = 'public.gridex_customer_data_purge_file_outcome_v1(uuid,uuid,uuid,text,text)'
const classifier = 'public.gridex_set_case_attachment_retention_class_v1(uuid,uuid,uuid,text,date,date,text,uuid,text)'
const archiver = 'public.gridex_record_case_attachment_archive_copy_v1(uuid,uuid,uuid,text,text)'
const erasureForward = readFileSync('supabase/migrations/20261205100200_erasure_support_attachments_shared_retention_check.sql', 'utf8')
  .replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')
const classificationForward = readFileSync('supabase/migrations/20261205100300_customer_data_purge_tenant_classification.sql', 'utf8')
  .replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')
const erasureCases = readFileSync('supabase/migrations/20261203020020_customer_gdpr_erasure_cases.sql', 'utf8')
const erasureFourEyes = readFileSync('supabase/migrations/20261203020030_customer_erasure_four_eyes.sql', 'utf8')
const helperMainHash = '92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
const helperAfterHash = '41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'
const writer = 'public.ediel_review_decision_evidence_retention_v1'
const action = 'ediel.retention.decision_original_reviewed'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const cust = (n: number) => `c0000000-0000-4000-8000-00000000000${n}`
const caseId = (n: number) => `ca000000-0000-4000-8000-00000000000${n}`
const rec = (n: number) => `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

let db: PGlite
const hash = (v: string) => createHash('sha256').update(v).digest('hex')
function definition(sql: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = new RegExp(`^CREATE(?: OR REPLACE)? FUNCTION ${escaped}\\(`, 'im').exec(sql)
  if (!start) throw new Error('Missing actual function: ' + name)
  const rest = sql.slice(start.index)
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(rest)
  if (!delimiter) throw new Error('Missing function delimiter')
  const end = rest.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length)
  return rest.slice(0, end + delimiter[1].length + 1)
}
const checked = new Set(['public.customer_monthly_metrics', 'public.normalized_metering_values', 'public.customer_case_attachments',
  'public.customer_cases', 'public.audit_logs', 'public.customer_processing_restrictions'])
function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw new Error('Missing actual table: ' + name)
  const ddl = schema.slice(start, schema.indexOf('\n);', start) + 3)
  // Fixture-only: drop generated columns and constraints that call unrelated helpers.
  const lines = ddl.split('\n').filter(l => !(checked.has(name) ? false : /^\s+CONSTRAINT /.test(l)) && !/GENERATED ALWAYS|\b(public|private|gridex_[a-z_]+)\.[a-z_0-9]+\(/.test(l))
  return lines.join('\n').replace(/,(\s*\n\);)$/, '$1')
}
function block(tag: string) {
  const start = forward.indexOf(`DO $${tag}$`)
  const end = forward.indexOf(`$${tag}$;`, start + tag.length + 5)
  if (start < 0 || end < 0) throw new Error('Missing forward block ' + tag)
  return forward.slice(start, end + tag.length + 3)
}
function mainHelper() {
  return definition(capture, 'gridex_ediel_retention.audit19_source_contract_v1')
    .replace('"public.gridex_submit_customer_move_out_v1":"73d3c38f0cc53a4e8b11ccdae2d676666dcff528f83c5129cbdb5c07058078e8"',
      '"public.gridex_submit_customer_move_out_v1":"15cdf0d450a75302953e13f09f792b7bae989d9fa2ca34a51593a48c5c2d8568"')
    .replace('"public.gridex_publish_contract_channel":"e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47"',
      '"public.gridex_publish_contract_channel":"07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049"')
}
async function source(signature: string) {
  return (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [signature])).rows[0].prosrc
}
async function qualify() {
  return (await db.query<{ r: { writerFunction: string } }>('select gridex_ediel_retention.audit19_source_contract_v1($1) r', [action])).rows[0].r
}
async function applyForward() {
  await db.exec(block('audit19_purge_preflight'))
  const snap = /CREATE TEMPORARY TABLE gridex_audit19_purge_function_scope\b[\s\S]*?;/.exec(forward)
  await db.exec(snap![0])
  await db.exec(block('audit19_purge_slot'))
  await db.exec(block('audit19_purge_profiles_preserved'))
}
async function count(sql: string) {
  return Number((await db.query<{ n: number }>(`select count(*)::int n from ${sql}`)).rows[0].n)
}
async function fingerprint() {
  const tables = ['public.customer_monthly_metrics', 'public.normalized_metering_values', 'public.customer_case_attachments',
    'public.audit_logs', 'public.customer_data_purge_storage_queue', 'storage.objects']
  const out: Record<string, string> = {}
  for (const t of tables) {
    out[t] = (await db.query<{ h: string }>(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`)).rows[0].h
  }
  return out
}
type Dry = { mode: string; summary: unknown[]; records: { category: string; record_id: string; decision: string; reason_codes: string[] }[] }
async function run(company: string, dryRun: boolean, categories = ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) {
  await db.exec('set local role service_role')
  try {
    return (await db.query<{ r: Dry & { summary: { category: string; purged: number }[] } }>(
      `select public.gridex_purge_customer_derived_data_v1($1,$2,$3::text[],$4) r`, [company, actor, categories, dryRun])).rows[0].r
  } finally { await db.exec('reset role') }
}
async function setPolicy(company: string, category: string, months: number, role: string | null = null) {
  await db.exec('set local role service_role')
  // On error the role is discarded with the rolled-back transaction/savepoint.
  await db.query(`select public.gridex_set_customer_data_purge_policy_v1($1,$2,$3,$4,$5,$6)`, [company, actor, category, role, months, 'TEST-DECISION-1'])
  await db.exec('reset role')
}
async function svc<T>(sql: string, params: unknown[] = []) {
  await db.exec('set local role service_role')
  const r = (await db.query<{ r: T }>(sql, params)).rows[0].r
  await db.exec('reset role')
  return r
}
const classifyAttachment = (company: string, id: string, cls: string, event: string | null, fy: string | null, voucher: string | null) =>
  svc<{ retention_class: string }>(`select public.gridex_set_case_attachment_retention_class_v1($1,$2,$3,$4,$5::date,$6::date,$7,null,$8) r`,
    [company, actor, id, cls, event, fy, voucher, 'Granskad bilaga enligt ägarbeslut'])
const reasons = (r: Dry, id: string) => r.records.find(x => x.record_id === id)?.reason_codes

describe('customer derived data purge (owner decision 2026-12-04)', () => {
  beforeAll(async () => {
    expect(createHash('sha256').update(/\bAS\s+\$[^$]*\$([\s\S]*)\$[^$]*\$;\s*$/.exec(mainHelper())![1]).digest('hex')).toBe(helperMainHash)
    db = new PGlite()
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create role gridex_ediel_retention_owner nologin noinherit bypassrls;
      create schema gridex_ediel_retention authorization gridex_ediel_retention_owner;
      create schema gridex_billing_source; create schema gridex_e66_intake; create schema gridex_e66_metering_stage;
      create schema storage; create table storage.objects (bucket_id text not null, name text not null, id uuid not null default gen_random_uuid(),
        updated_at timestamptz not null default now(), metadata jsonb, primary key (bucket_id, name));
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      grant usage on schema public to service_role;`)
    for (const name of ['public.companies', 'public.company_memberships', 'public.customers', 'public.customer_processing_restrictions',
      'public.customer_invoices', 'public.customer_monthly_metrics', 'public.normalized_metering_values', 'public.customer_documents',
      'public.customer_cases', 'public.customer_case_attachments', 'public.billing_underlay_items', 'public.billing_adjustment_cases',
      'gridex_billing_source.correction_journal', 'gridex_e66_intake.mixed_billing_correction_holds', 'gridex_e66_metering_stage.effects',
      'public.audit_logs', 'gridex_ediel_retention.audit19_approvals_v1', 'gridex_ediel_retention.decision_evidence_policies']) {
      await db.exec(table(name))
      // Fixture-only: unrelated NOT NULL columns of supporting tables are relaxed.
      if (!checked.has(name)) await db.exec(`do $$declare c text;begin for c in select attname from pg_attribute
        where attrelid='${name}'::regclass and attnum>0 and not attisdropped and attnotnull and attname<>'id' loop
        execute format('alter table ${name} alter column %I drop not null',c);end loop;end$$`)
    }
    for (const name of ['public.gridex_normalize_audit_context_v1', 'public.gridex_guard_history_truncate_v1',
      'gridex_ediel_retention.audit19_guard_v1', writer]) await db.exec(definition(schema, name))
    await db.exec(mainHelper())
    await db.exec(`alter function ${helper} owner to gridex_ediel_retention_owner;
      revoke all on function ${helper} from public,anon,authenticated,service_role;`)
    for (const name of ['audit19_owner_delete_guard_v1', 'audit_logs_normalize_context_v1', 'audit19_a9_guard_v1']) {
      const trigger = new RegExp(`^CREATE TRIGGER ${name} .*;$`, 'm').exec(schema)
      if (!trigger) throw new Error('Missing actual trigger: ' + name)
      await db.exec(trigger[0])
    }
    const truncate = /^CREATE TRIGGER gridex_history_truncate_guard .* ON public\.audit_logs .*;$/m.exec(schema)
    if (!truncate) throw new Error('Missing actual audit truncate trigger')
    await db.exec(truncate[0])
    await db.exec(purgeMigration)
    await db.exec(`insert into public.companies (id, name) values ('${A}','A'),('${B}','B');
      insert into public.company_memberships (company_id, user_id, status, is_active) values ('${A}','${actor}','active',true),('${B}','${actor}','active',true);`)
    for (const [n, company, hold] of [[1, A, false], [2, A, true], [3, A, false], [4, A, false], [5, B, false]] as const) {
      await db.exec(`insert into public.customers (id, company_id, legal_hold) values ('${cust(n)}','${company}',${hold})`)
    }
    await db.exec(`insert into public.customer_processing_restrictions (company_id, customer_id, reference, status, gridex_role, request_channel,
        reason_code, reason, categories, operations, effective_from, reassessment_responsible, reassessment_due, applied_by)
      values ('${A}','${cust(3)}','GDPR18-20261201-ABCDEF01','active','controller','customer','legal_claims_of_subject',
        'Kunden har aviserat rättsligt anspråk','{support_attachments}','{communications}',now(),'${actor}',current_date+30,'${actor}');
      insert into public.customer_invoices (company_id, customer_id, status, period_start, period_end)
      values ('${A}','${cust(4)}','draft','2015-01-01','2015-01-31');`)
    const metric = (id: number, c: number, company: string, month: string) =>
      `insert into public.customer_monthly_metrics (id, company_id, customer_id, month) values ('${rec(id)}','${company}','${cust(c)}','${month}');`
    await db.exec(metric(1, 1, A, '2014-01-01') + metric(2, 2, A, '2014-01-01') + metric(3, 3, A, '2014-01-01')
      + metric(4, 4, A, '2015-01-01') + metric(5, 1, A, '2025-01-01') + metric(6, 5, B, '2014-01-01'))
    const nmv = (id: number, c: number, company: string, status: string, end = '2014-01-02') =>
      `insert into public.normalized_metering_values (id, company_id, customer_id, metering_point_id, period_start, period_end, quantity_kwh, source_type, billing_status)
       values ('${rec(id)}','${company}','${cust(c)}',gen_random_uuid(),'2014-01-01','${end}',1,'test','${status}');`
    const underlay = (id: number, reconstructable: boolean) =>
      `insert into public.billing_underlay_items (company_id, billing_underlay_id, source_normalized_metering_value_id, quantity, snapshot_line_hash)
       values ('${A}',gen_random_uuid(),'${rec(id)}',1,${reconstructable ? `'${'b'.repeat(64)}'` : 'null'});`
    await db.exec(nmv(11, 1, A, 'credited') + nmv(12, 1, A, 'pending_match') + nmv(13, 1, A, 'credited') + nmv(14, 1, A, 'credited')
      + nmv(15, 1, A, 'credited') + nmv(16, 4, A, 'invoiced') + nmv(17, 5, B, 'credited') + nmv(18, 1, A, 'credited', '2025-06-01')
      + underlay(11, true) + underlay(13, true) + underlay(14, true) + underlay(15, false) + underlay(18, true))
    await db.exec(`insert into public.billing_adjustment_cases (company_id, environment, source_normalized_metering_value_id, reason, status)
        values ('${A}','production','${rec(13)}','rättelse','detected');
      insert into gridex_e66_metering_stage.effects (normalized_id) values ('${rec(14)}');`)
    const kase = (n: number, c: number, company: string, type: string, closed: string | null, contract = false) =>
      `insert into public.customer_cases (id, company_id, customer_id, title, case_type, status, closed_at, customer_contract_id)
       values ('${caseId(n)}','${company}','${cust(c)}','T','${type}','${closed ? 'closed' : 'open'}',${closed ? `'${closed}'` : 'null'},${contract ? 'gen_random_uuid()' : 'null'});`
    await db.exec(kase(1, 1, A, 'other', '2014-01-01') + kase(2, 1, A, 'other', '2014-01-01', true) + kase(3, 1, A, 'withdrawal', '2014-01-01')
      + kase(4, 1, A, 'dual_invoice_concern', '2024-06-01') + kase(5, 5, B, 'other', '2014-01-01') + kase(6, 1, A, 'missing_authorization', '2014-01-01')
      + kase(7, 1, A, 'sales_misunderstanding', '2014-01-01') + kase(8, 1, A, 'other', null) + kase(9, 1, A, 'other', '2026-06-01'))
    const att = (id: number, c: number, company: string, k: number) =>
      `insert into public.customer_case_attachments (id, company_id, customer_id, customer_case_id, public_reference, file_name, byte_size, sha256,
        storage_path, visibility, uploaded_by_kind, created_at)
       values ('${rec(id)}','${company}','${cust(c)}','${caseId(k)}','support_attachment_${'x'.repeat(14)}${id}','secret-name.pdf',10,'${'a'.repeat(64)}',
        '${company}/${id}.pdf','internal','staff','2013-01-01');
       insert into storage.objects values ('support-case-attachments','${company}/${id}.pdf');`
    await db.exec(att(21, 1, A, 1) + att(22, 1, A, 2) + att(23, 1, A, 3) + att(24, 1, A, 4) + att(25, 5, B, 5)
      + att(26, 1, A, 6) + att(27, 1, A, 7) + att(28, 1, A, 8) + att(29, 1, A, 9))
  }, 120_000)
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db.close() })

  it('seeds the owner-decided defaults (24/36/12 months) with their source', async () => {
    const rows = (await db.query<{ category: string; retention_months: number; source: string }>(
      `select category, retention_months, source from public.customer_data_purge_policies where company_id is null order by category`)).rows
    expect(rows.map(r => [r.category, r.retention_months])).toEqual([
      ['customer_case_attachments', 12], ['customer_monthly_metrics', 24], ['normalized_metering_values', 36]])
    expect(rows.every(r => r.source.startsWith('owner decision 2026-12-04'))).toBe(true)
  })

  it('fails closed with no_decided_retention_period when no policy row exists', async () => {
    await db.exec('delete from public.customer_data_purge_policies')
    const r = await run(A, true)
    expect(r.records.every(x => x.reason_codes[0] === 'no_decided_retention_period')).toBe(true)
  })

  it('lists purgeable records and blocks each exception with its reason code', async () => {
    const r = await run(A, true)
    expect(reasons(r, rec(1))).toEqual([])
    expect(reasons(r, rec(2))).toEqual(['legal_hold'])
    expect(reasons(r, rec(3))).toEqual(['processing_restriction_active'])
    expect(reasons(r, rec(4))).toEqual(['pending_invoicing'])
    expect(reasons(r, rec(5))).toEqual(['within_retention_period'])
    expect(reasons(r, rec(11))).toEqual([])
    expect(reasons(r, rec(12))).toEqual(['pending_invoicing'])
    expect(reasons(r, rec(13))).toEqual(['correction_basis'])
    expect(reasons(r, rec(14))).toEqual(['statutory_reporting_basis'])
    expect(reasons(r, rec(15))).toEqual(['invoice_not_reconstructable'])
    expect(reasons(r, rec(16))).toEqual(['invoice_not_reconstructable'])
    expect(reasons(r, rec(18))).toEqual(['within_retention_period'])
    expect(reasons(r, rec(21))).toEqual([])
    expect(reasons(r, rec(22))).toEqual(['contract_evidence'])
    expect(reasons(r, rec(23))).toEqual(['contract_evidence'])
    expect(reasons(r, rec(24))).toEqual(['unclassified_possible_bookkeeping_link'])
    expect(reasons(r, rec(26))).toEqual(['power_of_attorney_evidence'])
    expect(reasons(r, rec(27))).toEqual(['dispute_evidence'])
    expect(reasons(r, rec(28))).toEqual(['case_not_closed', 'within_retention_period'])
    expect(reasons(r, rec(29))).toEqual(['within_retention_period'])
  })

  it('classifies a contract-evidence attachment in an ordinary case by function', async () => {
    const r = await run(A, true, ['customer_case_attachments'])
    expect(reasons(r, rec(22))).toEqual(['contract_evidence'])
  })

  it('computes the BFL end from the fiscal year (incl. non-calendar) and conservatively without it', async () => {
    const end = async (e: string | null, fy: string | null) => (await db.query<{ d: string | null }>(
      `select public.gridex_bookkeeping_retention_end_v1($1::date, $2::date)::text d`, [e, fy])).rows[0].d
    expect(await end('2024-03-01', '2024-12-31')).toBe('2031-12-31') // calendar fiscal year
    expect(await end('2024-03-01', '2024-06-30')).toBe('2031-12-31') // FY 2023-07..2024-06 ends 2024
    expect(await end('2024-08-01', '2025-06-30')).toBe('2032-12-31') // FY 2024-07..2025-06 ends 2025
    expect(await end('2024-08-01', null)).toBe('2033-12-31') // unknown FY: latest end 2026-02
    expect(await end(null, null)).toBeNull()
  })

  describe('per-attachment retention class', () => {
    const classify = (company: string, id: string, cls: string, event: string | null = null, fy: string | null = null) =>
      classifyAttachment(company, id, cls, event, fy, cls === 'accounting_information' ? 'V-TEST-1' : null)
    const attReasons = async (id: string) => reasons(await run(A, true, ['customer_case_attachments']), id)

    it.each([
      ['contract_evidence', ['contract_evidence']],
      ['power_of_attorney', ['power_of_attorney_evidence']],
      ['dispute_material', ['dispute_evidence']],
      ['ordinary_work', []],
      ['unclassified', []],
    ])('class %s on an ordinary attachment gives %j', async (cls, expected) => {
      await classify(A, rec(21), cls)
      expect(await attReasons(rec(21))).toEqual(expected)
    })
    it('accounting_information is kept to the BFL end of the linked fiscal year, then follows the ordinary rule', async () => {
      await classify(A, rec(21), 'accounting_information', '2024-03-01', '2024-06-30')
      expect(await attReasons(rec(21))).toEqual(['accounting_information'])
      await classify(A, rec(21), 'accounting_information', '2015-01-10', '2015-06-30')
      expect(await attReasons(rec(21))).toEqual([])
    })
    it('accounting_information without a linked bookkeeping date is blocked', async () => {
      await classify(A, rec(21), 'accounting_information')
      expect(await attReasons(rec(21))).toEqual(['accounting_information_missing_event_date'])
    })
    it('an explicit class decides regardless of case type; signals only block unclassified attachments', async () => {
      expect(await attReasons(rec(24))).toEqual(['unclassified_possible_bookkeeping_link'])
      await classify(A, rec(24), 'unclassified')
      expect(await attReasons(rec(24))).toEqual(['unclassified_possible_bookkeeping_link'])
      await classify(A, rec(24), 'ordinary_work')
      expect(await attReasons(rec(24))).toEqual([])
    })
    it.each([
      ['billing review flag', `update public.customer_cases set billing_manual_review=true where id='${caseId(1)}'`],
      ['invoice link in case metadata', `update public.customer_cases set metadata='{"invoice_id":"x"}' where id='${caseId(1)}'`],
      ['credit/re-invoicing adjustment during the case', `insert into public.customer_invoices (id, company_id, customer_id, status) values ('${rec(90)}','${A}','${cust(1)}','credited');
        insert into public.billing_adjustment_cases (company_id, original_invoice_id, status, created_at) values ('${A}','${rec(90)}','completed','2013-06-01');
        update public.customer_cases set created_at='2013-01-01' where id='${caseId(1)}'`],
    ])('signal (%s) blocks an unclassified attachment until classified', async (_label, sql) => {
      expect(await attReasons(rec(21))).toEqual([])
      await db.exec(sql)
      expect(await attReasons(rec(21))).toEqual(['unclassified_possible_bookkeeping_link'])
      await classify(A, rec(21), 'ordinary_work')
      expect(await attReasons(rec(21))).toEqual([])
    })
    it('the classifier is privileged, tenant scoped, validated and audited', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('savepoint s')
        await db.exec(`set local role ${role}`)
        await expect(db.query(`select public.gridex_set_case_attachment_retention_class_v1('${A}','${actor}','${rec(21)}','ordinary_work',null,null,null,null,'xxxxxxxxxxxx')`)).rejects.toThrow(/permission denied/)
        await db.exec('rollback to savepoint s')
        await db.exec(`set local role ${role}`)
        await expect(db.query('select * from public.customer_case_attachment_retention_classes')).rejects.toThrow(/permission denied/)
        await db.exec('rollback to savepoint s')
      }
      await db.exec('savepoint s')
      await expect(classify(B, rec(21), 'ordinary_work')).rejects.toThrow(/customer_data_purge_attachment_not_found/)
      await db.exec('rollback to savepoint s')
      await expect(classify(A, rec(21), 'accounting_information', '2024-03-01', '2026-03-01')).rejects.toThrow(/fiscal_year/)
      await db.exec('rollback to savepoint s')
      await expect(classify(A, rec(21), 'ordinary_work', '2024-03-01')).rejects.toThrow(/dates_only_accounting/)
      await db.exec('rollback to savepoint s')
      await expect(classifyAttachment(A, rec(21), 'accounting_information', '2024-03-01', null, null)).rejects.toThrow(/accounting_voucher/)
      await db.exec('rollback to savepoint s')
      await classify(A, rec(21), 'accounting_information', '2024-03-01', '2024-06-30')
      const audit = (await db.query<{ company_id: string; metadata: Record<string, unknown> }>(
        `select company_id, metadata from public.audit_logs where action='customer_data.attachment_retention_classified' and entity_id='${rec(21)}'`)).rows
      expect(audit).toHaveLength(1)
      expect(audit[0].company_id).toBe(A)
      expect(audit[0].metadata).toMatchObject({ retention_class: 'accounting_information', previous_retention_class: null })
    })
  })

  it('longest applicable policy wins (company and actor role); shorter than default is rejected', async () => {
    await expect(setPolicy(A, 'customer_case_attachments', 6)).rejects.toThrow(/customer_data_purge_override_shorter_than_default/)
    await db.exec('rollback; begin')
    await setPolicy(A, 'customer_case_attachments', 600, 'grid_owner')
    expect(reasons(await run(A, true, ['customer_case_attachments']), rec(21))).toEqual([]) // role does not match
    await db.exec(`update public.companies set actor_role='grid_owner' where id='${A}'`)
    expect(reasons(await run(A, true, ['customer_case_attachments']), rec(21))).toEqual(['within_retention_period'])
    await db.exec(`update public.companies set actor_role=null where id='${A}'`)
    await setPolicy(A, 'customer_case_attachments', 600)
    expect(reasons(await run(A, true, ['customer_case_attachments']), rec(21))).toEqual(['within_retention_period'])
    expect(reasons(await run(B, true, ['customer_case_attachments']), rec(25))).toEqual([])
  })

  it('only the privileged path can set policy or run; clients cannot read or write', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [`select public.gridex_set_customer_data_purge_policy_v1('${A}','${actor}','customer_monthly_metrics',null,48,'x')`,
        `select public.gridex_purge_customer_derived_data_v1('${A}','${actor}','{customer_monthly_metrics}',true)`,
        `select public.gridex_customer_data_purge_file_outcome_v1('${A}','${actor}','${rec(1)}','deleted',null)`,
        'select * from public.customer_data_purge_policies', 'select * from public.customer_data_purge_storage_queue']) {
        await db.exec('savepoint s')
        await db.exec(`set local role ${role}`)
        await expect(db.query(sql)).rejects.toThrow(/permission denied/)
        await db.exec('rollback to savepoint s')
      }
    }
    await db.exec('set local role service_role')
    await expect(db.query(`insert into public.customer_data_purge_policies (category, retention_months, basis, source)
      values ('customer_monthly_metrics',1,'end_of_statistics_month','xyz')`)).rejects.toThrow(/permission denied/)
  })

  it('never returns or touches another tenant', async () => {
    const dry = await run(A, true)
    for (const id of [6, 17, 25]) expect(dry.records.map(x => x.record_id)).not.toContain(rec(id))
    const countB = async () => await count(`public.customer_monthly_metrics where company_id='${B}'`)
      + await count(`public.normalized_metering_values where company_id='${B}'`) + await count(`public.customer_data_purge_storage_queue where company_id='${B}'`)
    const before = await countB()
    await run(A, false)
    expect(await countB()).toBe(before)
  })

  it('dry-run changes nothing and writes no audit rows', async () => {
    const before = await fingerprint()
    expect((await run(A, true)).mode).toBe('dry_run')
    expect(await fingerprint()).toEqual(before)
  })

  it('execute deletes eligible metrics/values, queues attachment files (row kept), audits and is idempotent', async () => {
    const r = await run(A, false)
    expect(r.summary).toEqual([
      { category: 'customer_monthly_metrics', purged: 1 },
      { category: 'normalized_metering_values', purged: 1 },
      { category: 'customer_case_attachments', queued: 1 },
    ])
    expect(await count(`public.customer_monthly_metrics where id='${rec(1)}'`)).toBe(0)
    expect(await count(`public.normalized_metering_values where id='${rec(11)}'`)).toBe(0)
    expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(1)
    expect(await count(`public.customer_data_purge_storage_queue where source_id='${rec(21)}' and status='pending'`)).toBe(1)
    expect(await count(`public.audit_logs where action in ('customer_data.purged','customer_data.file_purge_queued') and company_id='${A}'`)).toBe(3)
    const again = await run(A, false)
    expect(again.summary).toEqual([
      { category: 'customer_monthly_metrics', purged: 0 },
      { category: 'normalized_metering_values', purged: 0 },
      { category: 'customer_case_attachments', queued: 0 },
    ])
    expect(await count(`public.audit_logs where action in ('customer_data.purged','customer_data.file_purge_queued')`)).toBe(3)
  })

  it('execute rejects an actor that is not an active member of the company', async () => {
    await db.exec(`update public.company_memberships set status='inactive', is_active=false where company_id='${A}'`)
    await db.exec('set local role service_role')
    await expect(db.query(`select public.gridex_purge_customer_derived_data_v1('${A}','${actor}','{customer_monthly_metrics}',false)`))
      .rejects.toThrow(/customer_data_purge_actor_not_company_member/)
  })

  it('existing audit rows are preserved by a purge', async () => {
    await db.exec(`insert into public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action) values ('${A}','${actor}','x','1','existing.event')`)
    await run(A, false)
    expect(await count(`public.audit_logs where action='existing.event'`)).toBe(1)
  })

  describe('file deletion job (database side)', () => {
    async function queued() {
      await run(A, false, ['customer_case_attachments'])
      return (await db.query<{ id: string }>(`select id from public.customer_data_purge_storage_queue where source_id='${rec(21)}'`)).rows[0].id
    }
    const recheck = (company: string, id: string) =>
      svc<{ decision: string; reason_codes: string[] }>(`select public.gridex_customer_data_purge_file_recheck_v1($1,$2) r`, [company, id])
    const mark = (company: string, id: string, o: string, code: string | null = null) =>
      svc<{ status: string }>(`select public.gridex_customer_data_purge_file_outcome_v1($1,$2,$3,$4,$5) r`, [company, actor, id, o, code])

    it('rechecks rules at delete time and blocks a newly held record', async () => {
      const id = await queued()
      expect((await recheck(A, id)).decision).toBe('allowed')
      await db.exec(`update public.customers set legal_hold=true where id='${cust(1)}'`)
      expect(await recheck(A, id)).toEqual({ decision: 'blocked', reason_codes: ['legal_hold'] })
      expect((await mark(A, id, 'blocked')).status).toBe('blocked')
      expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(1)
    })
    it('blocks when another record still references the same stored object', async () => {
      const id = await queued()
      await db.exec(`insert into public.customer_documents (company_id, storage_bucket, file_path) values ('${A}','support-case-attachments','${A}/21.pdf')`)
      expect((await recheck(A, id)).reason_codes).toContain('active_reference')
    })
    it('never marks deleted while the object still exists in storage', async () => {
      const id = await queued()
      await db.exec('savepoint s')
      await expect(mark(A, id, 'deleted')).rejects.toThrow(/customer_data_purge_file_not_verified_deleted/)
      await db.exec('rollback to savepoint s')
      expect(await count(`public.customer_data_purge_storage_queue where id='${id}' and status='pending'`)).toBe(1)
      expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(1)
    })
    it('marks deleted after verified removal, deletes the row, audits without content, and is idempotent', async () => {
      const id = await queued()
      await db.exec(`delete from storage.objects where name='${A}/21.pdf'`)
      expect((await mark(A, id, 'deleted')).status).toBe('deleted')
      expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(0)
      const audit = (await db.query<{ metadata: Record<string, unknown> }>(
        `select metadata from public.audit_logs where action='customer_data.file_deleted' and entity_id='${id}'`)).rows
      expect(audit).toHaveLength(1)
      const text = JSON.stringify(audit[0].metadata)
      expect(text).not.toContain(`${A}/21.pdf`)
      expect(text).not.toContain('secret-name')
      expect(audit[0].metadata.path_sha256).toBe(hash(`${A}/21.pdf`))
      expect(await mark(A, id, 'deleted')).toMatchObject({ status: 'deleted' })
      expect(await count(`public.audit_logs where action='customer_data.file_deleted'`)).toBe(1)
    })
    it('records transient failures as retryable with attempts and a sanitized code', async () => {
      const id = await queued()
      expect((await mark(A, id, 'transient_failure', 'storage_http_503')).status).toBe('failed')
      expect(await count(`public.customer_data_purge_storage_queue where id='${id}' and attempts=1 and last_error_code='storage_http_503'`)).toBe(1)
      await db.exec('savepoint s')
      await expect(mark(A, id, 'transient_failure', 'Path A/21.pdf')).rejects.toThrow(/customer_data_purge_invalid_arguments/)
      await db.exec('rollback to savepoint s')
    })
    const claim = (company: string, id: string) =>
      svc<{ decision: string; reason_codes: string[] }>(`select public.gridex_customer_data_purge_file_claim_v1($1,$2,60) r`, [company, id])
    it('claims under row lock with a lease; a second worker is refused; expired lease is reclaimable', async () => {
      const id = await queued()
      expect((await claim(A, id)).decision).toBe('allowed')
      expect(await count(`public.customer_data_purge_storage_queue where id='${id}' and status='deleting' and lease_expires_at > now()`)).toBe(1)
      expect(await claim(A, id)).toEqual({ decision: 'blocked', reason_codes: ['claimed_by_other_worker'] })
      await db.exec(`update public.customer_data_purge_storage_queue set lease_expires_at = now() - interval '1 second' where id='${id}'`)
      expect((await claim(A, id)).decision).toBe('allowed')
    })
    it('claim rechecks rules and does not lease a newly held record', async () => {
      const id = await queued()
      await db.exec(`update public.customers set legal_hold=true where id='${cust(1)}'`)
      expect(await claim(A, id)).toEqual({ decision: 'blocked', reason_codes: ['legal_hold'] })
      expect(await count(`public.customer_data_purge_storage_queue where id='${id}' and status='pending'`)).toBe(1)
    })
    it('raises an operator-visible audit event when a block appeared after the claimed deletion', async () => {
      const id = await queued()
      expect((await claim(A, id)).decision).toBe('allowed')
      await db.exec(`delete from storage.objects where name='${A}/21.pdf'`)
      await db.exec(`update public.customer_cases set status='open', closed_at=null where id='${caseId(1)}'`) // reopened in the window
      expect((await mark(A, id, 'deleted')).status).toBe('blocked')
      expect(await count(`public.audit_logs where action='customer_data.file_deleted_after_block' and entity_id='${id}'`)).toBe(1)
      expect(await count(`public.customer_data_purge_storage_queue where id='${id}' and last_error_code='deleted_after_block'`)).toBe(1)
      expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(1)
    })
    it('is tenant scoped: another company cannot recheck or mark the item', async () => {
      const id = await queued()
      expect((await recheck(B, id)).reason_codes).toEqual(['queue_item_not_found'])
      await expect(mark(B, id, 'deleted')).rejects.toThrow(/customer_data_purge_queue_item_not_found/)
    })
  })

  describe('shared per-attachment retention check: purge job, GDPR erasure and re-apply after restore', () => {
    // Closed case of type `other` (case 1): (a) rec(30) supports a booked refund (voucher V-2025-0042,
    // fiscal year 2025 = calendar year), (b) rec(21) is an ordinary screenshot.
    const refund = rec(30)
    const screenshot = rec(21)
    const erasureCase = 'e0000000-0000-4000-8000-000000000001'
    async function scenario() {
      await db.exec(`insert into public.customer_case_attachments (id, company_id, customer_id, customer_case_id, public_reference, file_name,
          byte_size, sha256, storage_path, visibility, uploaded_by_kind, created_at)
        values ('${refund}','${A}','${cust(1)}','${caseId(1)}','support_attachment_refundrefund0030','refund.pdf',10,'${'c'.repeat(64)}',
          '${A}/30.pdf','internal','staff','2013-01-01');
        insert into storage.objects values ('support-case-attachments','${A}/30.pdf');`)
      await classifyAttachment(A, refund, 'accounting_information', '2025-03-10', '2025-12-31', 'V-2025-0042')
    }
    async function loadErasure() {
      await db.exec(`create schema if not exists auth;
        create or replace function auth.role() returns text language sql as $$ select 'service_role'::text $$;
        create or replace function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql as $$ select true $$;`)
      for (const name of ['public.customer_erasure_storage_objects', 'public.customer_erasure_ledger', 'public.customer_addresses',
        'public.customer_contacts', 'public.customer_portal_accounts', 'public.customer_portal_identities', 'public.customer_internal_notes',
        'public.customer_readiness_snapshots']) {
        await db.exec(table(name))
      }
      for (const name of ['public.gridex_customer_erasure_assert_actor_v1', 'public.gridex_customer_erasure_audit_v1',
        'public.gridex_customer_erasure_document_class_v1', 'public.gridex_customer_erasure_apply_v1',
        'public.gridex_customer_erasure_violations_v1']) await db.exec(definition(erasureCases, name))
      for (const name of ['public.gridex_customer_erasure_scope_v1', 'public.gridex_reapply_customer_erasure_v1']) {
        await db.exec(definition(erasureFourEyes, name).replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION'))
      }
      await db.exec(`revoke all on function public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[]) from public,anon,authenticated,service_role;
        revoke all on function public.gridex_customer_erasure_violations_v1(uuid,uuid) from public,anon,authenticated,service_role;
        revoke all on function public.gridex_customer_erasure_scope_v1(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;`)
    }
    const present = (id: string) => count(`public.customer_case_attachments where id='${id}'`)
    const voucher = async () => (await db.query<{ attachment_id: string; retain_until: string; support_copy_present: boolean; archive_path: string | null; archive_present: boolean | null }>(
      `select attachment_id, retain_until::text, support_copy_present, archive_path, archive_present from public.gridex_find_case_attachments_by_voucher_v1($1,'V-2025-0042')`, [A])).rows
    const apply = () => db.query(`select public.gridex_customer_erasure_apply_v1($1,$2,$3,$4,'{support_attachments}')`, [A, cust(1), actor, erasureCase])
    const archivePath = `${A}/bfl/2025/V-2025-0042.pdf`
    // The archive object in the system-controlled archive bucket (size = support copy's byte_size).
    const putArchive = (path = archivePath, size = 10) => db.exec(`insert into storage.objects (bucket_id, name, metadata)
      values ('customer-attachment-archive','${path}','{"size":${size}}')`)
    // sha = the hash server code computed from the downloaded archive object.
    const archive = (sha: string, path = archivePath, company = A) =>
      svc(`select public.gridex_record_case_attachment_archive_copy_v1($1,$2,$3,$4,$5) r`, [company, actor, refund, path, sha])
    const rejects = async (call: () => Promise<unknown>, error: RegExp) => {
      await db.exec('savepoint s')
      await expect(call()).rejects.toThrow(error)
      await db.exec('rollback to savepoint s')
    }
    const refundKept = async () => {
      expect(reasons(await run(A, true, ['customer_case_attachments']), refund)).toEqual(['accounting_information'])
      await loadErasure()
      await db.exec(erasureForward)
      await apply()
      expect(await present(refund)).toBe(1)
    }

    it('reproduces the predecessor: the old erasure apply deletes the accounting attachment too', async () => {
      await scenario()
      await loadErasure()
      await apply()
      expect(await present(refund)).toBe(0)
    })
    it('purge job: (a) retained to the end of the correct fiscal year and findable via the voucher, (b) eligible', async () => {
      await scenario()
      const r = await run(A, true, ['customer_case_attachments'])
      expect(reasons(r, refund)).toEqual(['accounting_information'])
      expect(reasons(r, screenshot)).toEqual([])
      expect(await voucher()).toEqual([{ attachment_id: refund, retain_until: '2032-12-31', support_copy_present: true, archive_path: null, archive_present: false }])
      await run(A, false, ['customer_case_attachments'])
      expect(await count(`public.customer_data_purge_storage_queue where source_id='${refund}'`)).toBe(0)
      expect(await count(`public.customer_data_purge_storage_queue where source_id='${screenshot}'`)).toBe(1)
    })
    it('GDPR erasure: (a) retained with reason and retain_until on the case, (b) deleted and queued', async () => {
      await scenario()
      await loadErasure()
      await db.exec(erasureForward)
      await apply()
      expect(await present(refund)).toBe(1)
      expect(await present(screenshot)).toBe(0)
      expect(await count(`public.customer_erasure_storage_objects where source_id='${screenshot}' and case_id='${erasureCase}'`)).toBe(1)
      expect(await count(`public.customer_erasure_storage_objects where source_id='${refund}'`)).toBe(0)
      const kept = (await db.query<{ reason_codes: string[]; retain_until: string }>(
        `select reason_codes, retain_until::text from public.customer_erasure_attachment_retentions where case_id=$1 and attachment_id=$2`, [erasureCase, refund])).rows
      expect(kept).toEqual([{ reason_codes: ['retained_accounting_information'], retain_until: '2032-12-31' }])
      expect((await voucher())[0]).toMatchObject({ attachment_id: refund, support_copy_present: true })
    })
    it('classification forward: five tables classified, retention key scoped by company, erasure re-apply still upserts one row', async () => {
      await scenario()
      await loadErasure()
      await db.exec(erasureForward)
      if ((await db.query<{ r: string | null }>("select to_regclass('public.platform_table_classification')::text r")).rows[0].r === null) {
        await db.exec(table('public.platform_table_classification'))
        // pg_dump emits the primary key separately; it is the ON CONFLICT target of the forward.
        await db.exec('alter table public.platform_table_classification add primary key (table_name)')
      }
      await db.exec(classificationForward)
      const kinds = (await db.query<{ table_name: string; kind: string; null_company_meaning: string | null }>(
        `select table_name, kind, null_company_meaning from public.platform_table_classification where classified_by='migration:customer_data_purge' order by table_name`)).rows
      expect(kinds.map(k => [k.table_name, k.kind])).toEqual([
        ['customer_case_attachment_archive_copies', 'tenant'], ['customer_case_attachment_retention_classes', 'tenant'],
        ['customer_data_purge_policies', 'mixed'], ['customer_data_purge_storage_queue', 'tenant'], ['customer_erasure_attachment_retentions', 'tenant']])
      expect(kinds.find(k => k.kind === 'mixed')?.null_company_meaning).toMatch(/platform default/)
      const keys = (await db.query<{ d: string }>(`select pg_get_constraintdef(oid) d from pg_constraint
        where conrelid='public.customer_erasure_attachment_retentions'::regclass and contype='u'`)).rows.map(r => r.d)
      expect(keys).toEqual(['UNIQUE (company_id, case_id, attachment_id)'])
      expect(hash(await source('public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])')))
        .toBe('5b111c7e07e9f18bb77efb4500aa341018fc6e8283d8ce2acadce3591c087f00')
      await apply()
      await apply()
      expect(await count(`public.customer_erasure_attachment_retentions where attachment_id='${refund}' and company_id='${A}'`)).toBe(1)
      expect(await present(screenshot)).toBe(0)
      // Re-running refuses: the predecessor body and key no longer match (fail closed).
      await expect(db.exec(classificationForward)).rejects.toThrow(/purge_classification_exact_predecessor_required/)
    })
    it('re-apply after restore: (a) stays retained and is not a violation, (b) is erased again', async () => {
      await scenario()
      await loadErasure()
      await db.exec(erasureForward)
      await db.exec(`insert into public.customer_erasure_ledger (company_id, customer_id, case_id, case_reference, categories, executed_at, executed_by, source)
        values ('${A}','${cust(1)}','${erasureCase}','GDPR-20261201-ABCDEF01','{support_attachments}',now(),'${actor}','execution')`)
      const first = (await db.query<{ r: { reapplied: string[] } }>(`select public.gridex_reapply_customer_erasure_v1($1,$2,$3) r`, [A, cust(1), actor])).rows[0].r
      expect(first.reapplied).toEqual(['support_attachments'])
      expect(await present(refund)).toBe(1)
      expect(await present(screenshot)).toBe(0)
      const again = (await db.query<{ r: { reapplied: string[] } }>(`select public.gridex_reapply_customer_erasure_v1($1,$2,$3) r`, [A, cust(1), actor])).rows[0].r
      expect(again.reapplied).toEqual([])
      expect(await count(`public.customer_erasure_attachment_retentions where attachment_id='${refund}'
        and reason_codes = '{retained_accounting_information}'`)).toBe(1)
    })
    it('unclassified attachment with a bookkeeping signal is retained by erasure pending classification', async () => {
      await scenario()
      await loadErasure()
      await db.exec(erasureForward)
      await db.exec(`update public.customer_cases set billing_manual_review=true where id='${caseId(1)}'`)
      await apply()
      expect(await present(screenshot)).toBe(1)
      expect(await count(`public.customer_erasure_attachment_retentions where attachment_id='${screenshot}'
        and reason_codes = '{retained_unclassified_possible_bookkeeping_link}'`)).toBe(1)
    })
    it('verified archive copy: the support copy may be removed by purge and erasure; the archive stays findable via the voucher', async () => {
      await scenario()
      await putArchive()
      await archive('c'.repeat(64))
      expect(reasons(await run(A, true, ['customer_case_attachments']), refund)).toEqual([])
      await loadErasure()
      await db.exec(erasureForward)
      await apply()
      expect(await present(refund)).toBe(0)
      expect(await voucher()).toEqual([{ attachment_id: refund, retain_until: '2032-12-31', support_copy_present: false,
        archive_path: archivePath, archive_present: true }])
      const audit = (await db.query<{ metadata: Record<string, unknown> }>(
        `select metadata from public.audit_logs where action='customer_data.attachment_archive_copy_verified' and entity_id='${refund}'`)).rows
      expect(audit).toHaveLength(1)
      expect(JSON.stringify(audit[0].metadata)).not.toContain('V-2025-0042')
    })
    it('mismatching archive copy is rejected and the support copy is kept', async () => {
      await scenario()
      await putArchive()
      await rejects(() => archive('d'.repeat(64)), /customer_data_purge_archive_copy_hash_mismatch/)
      await refundKept()
    })
    it('archive record with no stored object is rejected; a forged archive row without an object keeps the support copy', async () => {
      await scenario()
      await rejects(() => archive('c'.repeat(64)), /customer_data_purge_archive_object_missing/)
      // Same path in another bucket does not count.
      await db.exec(`insert into storage.objects (bucket_id, name, metadata) values ('support-case-attachments','${archivePath}','{"size":10}')`)
      await rejects(() => archive('c'.repeat(64)), /customer_data_purge_archive_object_missing/)
      await db.exec(`insert into public.customer_case_attachment_archive_copies (attachment_id, company_id, archive_bucket, archive_path,
          storage_object_id, object_updated_at, content_sha256, verified_by)
        values ('${refund}','${A}','customer-attachment-archive','${archivePath}',gen_random_uuid(),now(),'${'c'.repeat(64)}','${actor}')`)
      await refundKept()
    })
    it('archive object with a different size than the support copy is rejected', async () => {
      await scenario()
      await putArchive(archivePath, 11)
      await rejects(() => archive('c'.repeat(64)), /customer_data_purge_archive_copy_size_mismatch/)
      await refundKept()
    })
    it('archive deleted after verification: purge, file recheck and erasure keep the support copy', async () => {
      await scenario()
      await putArchive()
      await archive('c'.repeat(64))
      await run(A, false, ['customer_case_attachments'])
      const q = (await db.query<{ id: string }>(`select id from public.customer_data_purge_storage_queue where source_id='${refund}'`)).rows[0].id
      await db.exec(`delete from storage.objects where bucket_id='customer-attachment-archive'`)
      const recheck = (await db.query<{ r: { decision: string; reason_codes: string[] } }>(
        `select public.gridex_customer_data_purge_file_recheck_v1($1,$2) r`, [A, q])).rows[0].r
      expect(recheck).toEqual({ decision: 'blocked', reason_codes: ['accounting_information'] })
      expect((await voucher())[0]).toMatchObject({ archive_path: archivePath, archive_present: false })
      await refundKept()
    })
    it('archive object replaced after verification (new object id/updated_at) no longer counts', async () => {
      await scenario()
      await putArchive()
      await archive('c'.repeat(64))
      await db.exec(`update storage.objects set id=gen_random_uuid(), updated_at=now()+interval '1 minute' where bucket_id='customer-attachment-archive'`)
      await refundKept()
    })
    it('cross-tenant archive path is rejected', async () => {
      await scenario()
      const foreign = `${B}/bfl/2025/V-2025-0042.pdf`
      await putArchive(foreign)
      await rejects(() => archive('c'.repeat(64), foreign), /customer_data_purge_archive_path_outside_company/)
      await rejects(() => archive('c'.repeat(64), `${A}/../${B}/bfl/2025/V-2025-0042.pdf`), /customer_data_purge_archive_path_outside_company/)
      await refundKept()
    })
    it('an archive copy recorded for a since-changed support file no longer counts as verified', async () => {
      await scenario()
      await putArchive()
      await archive('c'.repeat(64))
      await db.exec(`update public.customer_case_attachments set sha256='${'e'.repeat(64)}' where id='${refund}'`)
      expect(reasons(await run(A, true, ['customer_case_attachments']), refund)).toEqual(['accounting_information'])
    })
    it('is tenant scoped: another company cannot see, classify, archive or erase the attachment', async () => {
      await scenario()
      expect((await db.query<{ d: { reason_codes: string[] } }>(`select public.gridex_case_attachment_retention_decision_v1($1,$2,'erasure') d`,
        [B, refund])).rows[0].d.reason_codes).toEqual(['attachment_not_found'])
      expect((await db.query(`select * from public.gridex_find_case_attachments_by_voucher_v1($1,'V-2025-0042')`, [B])).rows).toEqual([])
      await db.exec('savepoint s')
      await expect(svc(`select public.gridex_record_case_attachment_archive_copy_v1($1,$2,$3,$4,$5) r`, [B, actor, refund, `${B}/x.pdf`, 'c'.repeat(64)]))
        .rejects.toThrow(/customer_data_purge_attachment_not_found/)
      await db.exec('rollback to savepoint s')
      await loadErasure()
      await db.exec(erasureForward)
      await db.query(`select public.gridex_customer_erasure_apply_v1($1,$2,$3,$4,'{support_attachments}')`, [B, cust(1), actor, erasureCase])
      expect(await present(refund)).toBe(1)
      expect(await present(screenshot)).toBe(1)
    })
    it('refuses to replace an erasure function whose body was changed without authorization', async () => {
      await loadErasure()
      const signature = 'public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'
      const old = await source(signature)
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [signature])).rows[0].d
      await db.exec(ddl.replace(old, () => old + '\n-- unauthorized change\n'))
      await expect(db.exec(erasureForward)).rejects.toThrow(/erasure_attachment_retention_exact_predecessor_required/)
    })
    it('detects an unauthorized change to the erasure functions after the forward (exact pinned bodies)', async () => {
      await loadErasure()
      await db.exec(erasureForward)
      const signature = 'public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])'
      const old = await source(signature)
      expect(hash(old)).toBe('0387c137c3d30bcbd69987a82d7403bfc6c4928c21a21e4611cdf12d0253a826')
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [signature])).rows[0].d
      await db.exec(ddl.replace(old, () => old.replace("->> 'decision' = 'eligible'", "->> 'decision' IS NOT NULL")))
      expect(hash(await source(signature))).not.toBe('0387c137c3d30bcbd69987a82d7403bfc6c4928c21a21e4611cdf12d0253a826')
      // Re-running the forward refuses to treat the tampered body as a qualified predecessor.
      await expect(db.exec(erasureForward.replace(/CREATE TABLE public\.customer_erasure_attachment_retentions[\s\S]*?GRANT SELECT[^;]*;/, '')))
        .rejects.toThrow(/erasure_attachment_retention_exact_predecessor_required/)
    })
    it('approval plan scope lists only what will be erased and shows retained attachments; unchanged when nothing is retained', async () => {
      await loadErasure()
      const scope = async (customer: string) => (await db.query<{ r: Record<string, Record<string, unknown>> }>(
        `select public.gridex_customer_erasure_scope_v1($1,$2,'{"erasable":["support_attachments"]}'::jsonb,null) r`, [A, customer])).rows[0].r
      const beforeNoRetained = await scope(cust(3)) // customer without attachments
      await scenario()
      await db.exec(erasureForward)
      expect(await scope(cust(3))).toEqual(beforeNoRetained)
      const after = ((await scope(cust(1))).objects as Record<string, unknown>).support_attachments as { customer_case_attachments: string[]; customer_case_attachments_retained: { id: string; reasonCodes: string[]; retainUntil: string }[] }
      expect(after.customer_case_attachments).toContain(screenshot)
      expect(after.customer_case_attachments).not.toContain(refund)
      expect(after.customer_case_attachments_retained).toContainEqual({ id: refund, reasonCodes: ['accounting_information'], retainUntil: '2032-12-31' })
    })
    it('leaves erasure of other categories unchanged (only the support_attachments segment differs)', async () => {
      await loadErasure()
      const before = await source('public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])')
      await db.exec(erasureForward)
      const after = await source('public.gridex_customer_erasure_apply_v1(uuid,uuid,uuid,uuid,text[])')
      const strip = (b: string) => b.slice(0, b.indexOf("IF 'support_attachments'")) + b.slice(b.indexOf("IF 'supporting_documents'"))
      expect(strip(after)).toBe(strip(before))
    })
  })

  describe('audit19 integrity covers the purge writers', () => {
    it('reproduces: before qualification the helper rejects the new audit writers', async () => {
      await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    })
    it('qualifies exactly the five new writers and keeps the retention writer contract', async () => {
      await applyForward()
      expect(hash(await source(helper))).toBe(helperAfterHash)
      expect((await qualify()).writerFunction).toBe(writer)
    })
    it.each([purge, setter, outcome, classifier, archiver])('detects an unauthorized change to %s after qualification', async signature => {
      await applyForward()
      const old = await source(signature)
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [signature])).rows[0].d
      await db.exec(ddl.replace(old, () => old + '\n-- unauthorized change\n'))
      await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    })
    it('refuses to install over a widened grant (fail closed)', async () => {
      await db.exec(`grant execute on function ${outcome} to authenticated`)
      await expect(db.exec(block('audit19_purge_preflight'))).rejects.toMatchObject({ code: '42501' })
    })
    it('refuses an already-qualified helper (no silent rebase)', async () => {
      await applyForward()
      await expect(db.exec(block('audit19_purge_preflight'))).rejects.toMatchObject({ code: '42501' })
    })
  })

  // finding: retention review 2a "Batchgräns" (20261208300000): högst p_limit rader per
  // kategori och anrop, more_remaining, appen loopar. Helper chain 41ae39d2 -> 3b85cfa6 is
  // rebuilt from the actual slot blocks of the intermediate audit19 migrations.
  describe('batch limit per category and call (20261208300000)', () => {
    const batch = readFileSync('supabase/migrations/20261208300000_retention_purge_batch_limit.sql', 'utf8')
    const limited = 'public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean,integer)'
    const helperBeforeBatch = '3b85cfa69337f011d232a97079179bd1adc5b9dee4114dd65c7fecac847fc7f6'
    const helperAfterBatch = '68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67'
    const slots: [string, string][] = [
      ['20261206090000_audit19_qualify_unregistered_audit_writers.sql', 'audit19_unreg_slot'],
      ['20261206090100_audit19_requalify_changed_customer_writers.sql', 'audit19_requal_slot'],
      ['20261207100300_audit19_requalify_p4_critical_row_change.sql', 'audit19_p4_actor_slot'],
      ['20261207110100_audit19_qualify_portal_retention_consumers.sql', 'audit19_portal_retention_slot'],
      ['20261207200200_audit19_requalify_erasure_plan_writer.sql', 'audit19_requal_slot'],
    ]
    const doBlock = (sql: string, tag: string) => {
      const start = sql.indexOf(`DO $${tag}$`)
      const end = sql.indexOf(`$${tag}$;`, start + tag.length + 5)
      if (start < 0 || end < 0) throw new Error('Missing block ' + tag)
      return sql.slice(start, end + tag.length + 3)
    }
    // The migration body between the DB05 install scope and restore (both need the hosted role profile).
    const batchBody = batch.slice(batch.indexOf('DO $purge_batch_preflight$'), batch.indexOf('-- DB05_INSTALL_OWNER_RESTORE_BEGIN'))
    async function toPredecessorHelper() {
      await applyForward()
      for (const [file, tag] of slots) await db.exec(doBlock(readFileSync(`supabase/migrations/${file}`, 'utf8'), tag))
      expect(hash(await source(helper))).toBe(helperBeforeBatch)
    }
    async function applyBatch() {
      await toPredecessorHelper()
      await db.exec(batchBody)
    }
    type Exec = { mode: string; limit: number; more_remaining: boolean; run_id: string
      summary: { category: string; purged?: number; queued?: number; more_remaining: boolean }[] }
    async function runLimited(company: string, limit: number | null, categories = ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) {
      await db.exec('set local role service_role')
      try {
        return (await db.query<{ r: Exec }>(`select public.gridex_purge_customer_derived_data_v1($1,$2,$3::text[],false,$4) r`,
          [company, actor, categories, limit])).rows[0].r
      } finally { await db.exec('reset role') }
    }
    // Five eligible metrics (rec 1 + 40..43), four eligible values (rec 11 + 50..52) and four
    // eligible attachments (rec 21 + 60..62); a legal hold value for customer 2 stays blocked.
    async function seedMore() {
      let sql = ''
      for (const n of [40, 41, 42, 43]) sql += `insert into public.customer_monthly_metrics (id, company_id, customer_id, month) values ('${rec(n)}','${A}','${cust(1)}','2014-0${n - 38}-01');`
      for (const [n, c] of [[50, 1], [51, 1], [52, 1], [53, 2]]) {
        sql += `insert into public.normalized_metering_values (id, company_id, customer_id, metering_point_id, period_start, period_end, quantity_kwh, source_type, billing_status)
          values ('${rec(n)}','${A}','${cust(c)}',gen_random_uuid(),'2014-01-01','2014-01-02',1,'test','credited');
          insert into public.billing_underlay_items (company_id, billing_underlay_id, source_normalized_metering_value_id, quantity, snapshot_line_hash)
          values ('${A}',gen_random_uuid(),'${rec(n)}',1,'${'b'.repeat(64)}');`
      }
      for (const n of [60, 61, 62]) {
        sql += `insert into public.customer_case_attachments (id, company_id, customer_id, customer_case_id, public_reference, file_name, byte_size, sha256,
            storage_path, visibility, uploaded_by_kind, created_at)
          values ('${rec(n)}','${A}','${cust(1)}','${caseId(1)}','support_attachment_${'x'.repeat(14)}${n}','f.pdf',10,'${'a'.repeat(64)}',
            '${A}/${n}.pdf','internal','staff','2013-01-01');
          insert into storage.objects values ('support-case-attachments','${A}/${n}.pdf');`
      }
      await db.exec(sql)
    }
    beforeAll(async () => {
      await db.exec(table('public.metering_value_sources'))
    })

    it('replaces exactly one function, keeps definer/search_path/owner/grants and requalifies audit19', async () => {
      await applyBatch()
      expect(hash(await source(helper))).toBe(helperAfterBatch)
      expect((await qualify()).writerFunction).toBe(writer)
      expect((await db.query<{ r: string | null }>(`select to_regprocedure($1)::text r`, [purge])).rows[0].r).toBeNull()
      const fn = (await db.query<{ owner: string; secdef: boolean; config: string[]; anon: boolean; auth: boolean; svc: boolean; n: number }>(
        `select pg_get_userbyid(p.proowner) owner, p.prosecdef secdef, p.proconfig config,
           has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
           has_function_privilege('service_role', p.oid, 'EXECUTE') svc,
           (select count(*)::int from pg_proc q where q.proname = p.proname) n
         from pg_proc p where p.oid = $1::regprocedure`, [limited])).rows[0]
      expect(fn).toEqual({ owner: 'postgres', secdef: true, config: ['search_path=""'], anon: false, auth: false, svc: true, n: 1 })
      const indexes = (await db.query<{ i: string }>(`select indexrelid::regclass::text i from pg_index where indexrelid::regclass::text = any($1)`,
        [['gridex_billing_source.correction_journal_new_normalized_value_id_idx', 'gridex_billing_source.correction_journal_previous_normalized_value_id_idx',
          'gridex_e66_intake.mixed_billing_correction_holds_new_normalized_value_id_idx', 'gridex_e66_intake.mixed_billing_correction_holds_previous_normalized_value_id_idx',
          'gridex_e66_metering_stage.effects_normalized_id_idx', 'metering_value_sources_normalized_metering_value_id_idx', 'billing_adjustment_cases_company_source_nmv_idx']])).rows
      expect(indexes).toHaveLength(7)
    })

    it('fails closed over a widened grant or a changed predecessor body', async () => {
      await toPredecessorHelper()
      await db.exec('savepoint s')
      await db.exec(`grant execute on function ${purge} to authenticated`)
      await expect(db.exec(batchBody)).rejects.toThrow(/purge_batch_exact_predecessor_source_owner_acl_header_required/)
      await db.exec('rollback to savepoint s')
      const old = await source(purge)
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [purge])).rows[0].d
      await db.exec(ddl.replace(old, () => old + '\n-- changed\n'))
      await expect(db.exec(batchBody)).rejects.toThrow(/purge_batch_exact_predecessor_source_owner_acl_header_required/)
    })

    it('limits rows per category and call, reports more_remaining and continues on the next call', async () => {
      await applyBatch()
      await seedMore()
      const first = await runLimited(A, 2)
      expect(first).toMatchObject({ mode: 'execute', limit: 2, more_remaining: true })
      expect(first.summary).toEqual([
        { category: 'customer_monthly_metrics', purged: 2, more_remaining: true },
        { category: 'normalized_metering_values', purged: 2, more_remaining: true },
        { category: 'customer_case_attachments', queued: 2, more_remaining: true },
      ])
      // Ascending record_id order: the lowest ids go first.
      expect(await count(`public.customer_monthly_metrics where id in ('${rec(1)}','${rec(40)}')`)).toBe(0)
      expect(await count(`public.customer_monthly_metrics where id in ('${rec(41)}','${rec(42)}','${rec(43)}')`)).toBe(3)
      const second = await runLimited(A, 2)
      expect(second.summary).toEqual([
        { category: 'customer_monthly_metrics', purged: 2, more_remaining: true },
        { category: 'normalized_metering_values', purged: 2, more_remaining: false },
        { category: 'customer_case_attachments', queued: 2, more_remaining: false },
      ])
      expect(second.more_remaining).toBe(true)
      const third = await runLimited(A, 2)
      expect(third.summary).toEqual([
        { category: 'customer_monthly_metrics', purged: 1, more_remaining: false },
        { category: 'normalized_metering_values', purged: 0, more_remaining: false },
        { category: 'customer_case_attachments', queued: 0, more_remaining: false },
      ])
      expect(third.more_remaining).toBe(false)
      expect(await count(`public.customer_monthly_metrics where id in ('${rec(1)}','${rec(40)}','${rec(41)}','${rec(42)}','${rec(43)}')`)).toBe(0)
      expect(await count(`public.normalized_metering_values where id in ('${rec(11)}','${rec(50)}','${rec(51)}','${rec(52)}')`)).toBe(0)
      expect(await count(`public.customer_data_purge_storage_queue where company_id='${A}' and source_id in ('${rec(21)}','${rec(60)}','${rec(61)}','${rec(62)}')`)).toBe(4)
      // One audit row per category and call with affected > 0; counts are per batch.
      const audits = (await db.query<{ n: number }>(`select (metadata->>'count')::int n from public.audit_logs
        where company_id='${A}' and action in ('customer_data.purged','customer_data.file_purge_queued')`)).rows
      expect(audits).toHaveLength(7)
      expect(audits.reduce((sum, a) => sum + a.n, 0)).toBe(13)
      expect(audits.every(a => a.n <= 2)).toBe(true)
    })

    it('keeps legal hold and every other block excluded across all batches, and never touches another tenant', async () => {
      await applyBatch()
      await seedMore()
      const countB = () => count(`public.customer_monthly_metrics where company_id='${B}'`)
      const beforeB = await countB()
      let calls = 0
      while ((await runLimited(A, 1)).more_remaining) if (++calls > 10) throw new Error('loop did not converge')
      expect(await count(`public.customer_monthly_metrics where id in ('${rec(2)}','${rec(3)}','${rec(4)}','${rec(5)}')`)).toBe(4)
      expect(await count(`public.normalized_metering_values where id in ('${rec(12)}','${rec(13)}','${rec(14)}','${rec(15)}','${rec(16)}','${rec(18)}','${rec(53)}')`)).toBe(7)
      expect(await count(`public.customer_data_purge_storage_queue where source_id in ('${rec(22)}','${rec(24)}','${rec(28)}','${rec(29)}')`)).toBe(0)
      expect(await countB()).toBe(beforeB)
      expect(await count(`public.customer_data_purge_storage_queue where company_id='${B}'`)).toBe(0)
    })

    it('does not stall on attachments already in the file queue', async () => {
      await applyBatch()
      await seedMore()
      expect((await runLimited(A, 5000, ['customer_case_attachments'])).summary)
        .toEqual([{ category: 'customer_case_attachments', queued: 4, more_remaining: false }])
      expect(await runLimited(A, 1, ['customer_case_attachments']))
        .toMatchObject({ more_remaining: false, summary: [{ category: 'customer_case_attachments', queued: 0, more_remaining: false }] })
    })

    it('defaults to 5000 for the four-argument call and rejects a limit outside 1..50000', async () => {
      await applyBatch()
      const r = await run(A, false) as unknown as Exec
      expect(r).toMatchObject({ limit: 5000, more_remaining: false })
      expect(r.summary.map(s => s.purged ?? s.queued)).toEqual([1, 1, 1])
      for (const bad of [0, -1, 50001, null]) {
        await db.exec('savepoint s')
        await db.exec('set local role service_role')
        await expect(db.query(`select public.gridex_purge_customer_derived_data_v1($1,$2,'{customer_monthly_metrics}',false,$3)`, [A, actor, bad]))
          .rejects.toThrow(/customer_data_purge_invalid_arguments/)
        await db.exec('rollback to savepoint s')
      }
    })

    it('dry-run is unchanged: read-only, unlimited, same keys', async () => {
      await applyBatch()
      await seedMore()
      const before = await fingerprint()
      const r = await run(A, true)
      expect(Object.keys(r).sort()).toEqual(['company_id', 'mode', 'records', 'summary'])
      expect(r.records.filter(x => x.decision === 'would_purge')).toHaveLength(13)
      expect(await fingerprint()).toEqual(before)
    })
  })
})
