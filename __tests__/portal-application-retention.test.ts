// Lagringsmodell för portalinloggningar och webb-/onboardingansökningar (ägarbeslut
// steg 3, 2026-12-04; perioder/karens/avisering/ersättning 2026-12-05): kör de riktiga migrationerna 20261207110000 och 20261207110100
// i PGlite över faktisk DDL från supabase/schema.sql och den faktiska
// audit19-hjälparen på main (7075868e, rekonstruerad från fixture +
// 20261201160200 + 20261202061100 + #1289:s 20261205100100 + #1291:s 20261206090000/090100).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const capture = readFileSync('__tests__/fixtures/audit19-move-out-pre-api60.sql', 'utf8')
const model = readFileSync('supabase/migrations/20261207110000_portal_application_retention_model.sql', 'utf8')
  // DB05 install-owner scope (role membership) is exercised by CI's clean replay, not pglite.
  .replace(/-- DB05_INSTALL_OWNER_SCOPE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_SCOPE_END\n/, '')
  .replace(/-- DB05_INSTALL_OWNER_RESTORE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_RESTORE_END\n/, '')
const forward = readFileSync('supabase/migrations/20261207110100_audit19_qualify_portal_retention_consumers.sql', 'utf8')
const helper = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
const setter = 'public.gridex_set_portal_application_retention_policy_v1(uuid,uuid,text,integer,text)'
const closer = 'public.gridex_close_ceased_portal_access_v1(uuid,uuid,boolean)'
const reopener = 'public.gridex_reopen_portal_access_v1(uuid,uuid,uuid,text)'
const notifier = 'public.gridex_record_portal_access_closure_notice_v1(uuid,uuid,uuid,uuid)'
const purger = 'public.gridex_purge_portal_application_records_v1(uuid,uuid,boolean)'
const writers = [setter, notifier, closer, reopener, purger]
const helperMainHash = '7075868e336cba380091c97b6ea4765f3d4e18ac744bb15b2181977baf7c0ded'
const helperAfterHash = /IS DISTINCT FROM '([a-f0-9]{64})'\n THEN RAISE EXCEPTION 'audit19_portal_retention_function_metadata/.exec(forward)![1]
const writer = 'public.ediel_review_decision_evidence_retention_v1'
const action = 'ediel.retention.decision_original_reviewed'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const outsider = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const cust = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const rec = (n: number) => `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

let db: PGlite
const sha = (v: string) => createHash('sha256').update(v).digest('hex')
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
const checked = new Set(['public.customer_portal_accounts', 'public.customer_portal_identities', 'public.audit_logs',
  'public.customer_processing_restrictions'])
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
const purgeForward = readFileSync('supabase/migrations/20261205100100_audit19_qualify_customer_data_purge_consumers.sql', 'utf8')
function purgeConstant(name: string) {
  const match = new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(purgeForward)
  if (!match) throw new Error('Missing purge forward constant: ' + name)
  return match[1].replace(/''/g, "'")
}
const unregisteredForward = readFileSync('supabase/migrations/20261206090000_audit19_qualify_unregistered_audit_writers.sql', 'utf8')
const requalifyForward = readFileSync('supabase/migrations/20261206090100_audit19_requalify_changed_customer_writers.sql', 'utf8')
const p4Forward = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
function constantOf(sql: string, name: string) {
  const match = new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(sql)
  if (!match) throw new Error('Missing forward constant: ' + name)
  return match[1].replace(/''/g, "'")
}
// The capture may already carry this PR's narrow DELETE exception; rebuild the exact predecessor guard
// (the migration then re-applies it under its own hash-anchored precheck).
const guardOldBranch = " IF TG_OP='DELETE' THEN RAISE EXCEPTION 'customer_record_native_class_retention_required';"
const guardNewBranch = " IF TG_OP='DELETE' THEN IF public.gridex_portal_retention_guarded_delete_allowed_v1(TG_TABLE_NAME,to_jsonb(old)) THEN RETURN old;END IF;RAISE EXCEPTION 'customer_record_native_class_retention_required';"
function guardPredecessor() {
  const captured = definition(schema, 'gridex_ediel_retention.record_target_guard_v1')
  if (captured.split(guardNewBranch).length === 2) return captured.replace(guardNewBranch, () => guardOldBranch)
  if (captured.split(guardOldBranch).length !== 2) throw new Error('guard predecessor anchor missing')
  return captured
}
function mainHelper() {
  return definition(capture, 'gridex_ediel_retention.audit19_source_contract_v1')
    .replace('"public.gridex_submit_customer_move_out_v1":"73d3c38f0cc53a4e8b11ccdae2d676666dcff528f83c5129cbdb5c07058078e8"',
      '"public.gridex_submit_customer_move_out_v1":"15cdf0d450a75302953e13f09f792b7bae989d9fa2ca34a51593a48c5c2d8568"')
    .replace('"public.gridex_publish_contract_channel":"e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47"',
      '"public.gridex_publish_contract_channel":"07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049"')
    // #1289's merged forward 20261205100100 (92049c39 -> 41ae39d2): append exactly its constants.
    .replace(purgeConstant('contracts_end'), () => purgeConstant('contracts_add'))
    .replace(purgeConstant('signatures_end'), () => purgeConstant('signatures_add'))
    // #1291's merged forwards 20261206090000 (41ae39d2 -> c7b52c76) and 20261206090100 (-> a6cde9c6).
    .replace(constantOf(unregisteredForward, 'contracts_end'), () => constantOf(unregisteredForward, 'contracts_add'))
    .replace(constantOf(unregisteredForward, 'signatures_end'), () => constantOf(unregisteredForward, 'signatures_add'))
    .replace(constantOf(requalifyForward, 'old_pin_0'), () => constantOf(requalifyForward, 'new_pin_0'))
    .replace(constantOf(requalifyForward, 'old_pin_1'), () => constantOf(requalifyForward, 'new_pin_1'))
    // #1294's merged P4 forward 20261207100300 (a6cde9c6 -> 7075868e).
    .replace(constantOf(p4Forward, 'old_pin'), () => constantOf(p4Forward, 'new_pin'))
}
async function source(signature: string) {
  return (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [signature])).rows[0].prosrc
}
async function applyForward() {
  await db.exec(block('audit19_portal_retention_preflight'))
  const snap = /CREATE TEMPORARY TABLE gridex_audit19_portal_retention_function_scope\b[\s\S]*?;/.exec(forward)
  await db.exec(snap![0])
  await db.exec(block('audit19_portal_retention_slot'))
  await db.exec(block('audit19_portal_retention_profiles_preserved'))
}
async function svc<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint svc; set local role service_role')
  try {
    const r = (await db.query<{ r: T }>(sql, params)).rows[0].r
    await db.exec('reset role; release savepoint svc')
    return r
  } catch (e) { await db.exec('rollback to savepoint svc; reset role'); throw e }
}
type Row = { source_table: string; record_id: string; category: string; decision: string; reason_codes: string[] }
async function classify(company: string) {
  return (await db.query<Row>('select * from public.gridex_portal_application_retention_classify_v1($1)', [company])).rows
}
const find = (rows: Row[], id: string) => rows.find(r => r.record_id === id)
type Stage = { customer_id: string; stage: string; reason_codes: string[]; notice_id: string | null }
async function stages(company: string) {
  return (await db.query<Stage>('select * from public.gridex_portal_access_closure_status_v1($1)', [company])).rows
}
const stageOf = async (company: string, n: number) => (await stages(company)).find(s => s.customer_id === cust(n))
const log = (n: number) => `e0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
async function outbox(n: number, customer: number, status: string, sentAgo: string | null, type = 'portal.access_closure_notice') {
  await db.exec(`insert into public.tenant_email_outbox (company_id, customer_id, communication_log_id, email_type, to_email, subject, html_body, status, sent_at)
    values ('${A}','${cust(customer)}','${log(n)}','${type}','k@example.test','Avisering','<p>x</p>','${status}',${sentAgo ? `now() - interval '${sentAgo}'` : 'null'})`)
}
const notice = (customer: number, n: number) =>
  svc<{ notice_id: string; duplicate: boolean }>(`select ${notifier.replace(/\(.*/, '')}($1,$2,$3,$4) r`, [A, actor, cust(customer), log(n)])
const close = (company = A, who: string | null = actor) =>
  svc<{ accounts_closed: number; identities_disabled: number }>(`select ${closer.replace(/\(.*/, '')}($1,$2,false) r`, [company, who])
const purge = (dryRun: boolean, who: string | null = actor) =>
  svc<{ mode: string; summary: { source_table: string; outcome: string; records: number }[] }>(
    `select ${purger.replace(/\(.*/, '')}($1,$2,$3) r`, [A, who, dryRun])
const outcome = (r: { summary: { source_table: string; outcome: string; records: number }[] }, t: string, o: string) =>
  r.summary.find(x => x.source_table === t && x.outcome === o)?.records ?? 0
async function fingerprint() {
  const out: Record<string, string> = {}
  for (const t of ['public.customer_portal_accounts', 'public.customer_portal_identities', 'public.customer_portal_api_access_logs',
    'public.customer_portal_events', 'public.customer_portal_claims', 'public.website_customer_applications',
    'public.customer_onboarding_applications', 'public.customer_onboarding_legal_snapshots', 'public.customer_contract_signature_requests',
    'public.customer_contract_documents', 'public.audit_logs', 'public.customer_portal_access_closures',
    'public.customer_portal_access_closure_notices', 'storage.objects']) {
    out[t] = (await db.query<{ h: string }>(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`)).rows[0].h
  }
  return out
}

describe('portal/application retention model (owner decisions 2026-12-04/05)', () => {
  beforeAll(async () => {
    expect(sha(/\bAS\s+\$[^$]*\$([\s\S]*)\$[^$]*\$;\s*$/.exec(mainHelper())![1])).toBe(helperMainHash)
    db = new PGlite()
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create role gridex_ediel_retention_owner nologin noinherit bypassrls;
      create schema gridex_ediel_retention authorization gridex_ediel_retention_owner;
      create schema storage; create table storage.objects (bucket_id text not null, name text not null, id uuid not null default gen_random_uuid(),
        primary key (bucket_id, name));
      grant usage on schema public to service_role;`)
    for (const name of ['public.companies', 'public.company_memberships', 'public.customers', 'public.customer_processing_restrictions',
      'public.customer_contracts', 'public.customer_supply_periods', 'public.customer_invoices', 'public.customer_cases',
      'public.customer_erasure_ledger', 'public.customer_portal_accounts', 'public.customer_portal_identities',
      'public.customer_portal_api_access_logs', 'public.customer_portal_events', 'public.customer_portal_claims',
      'public.website_customer_applications', 'public.customer_onboarding_applications', 'public.customer_onboarding_legal_snapshots',
      'public.customer_contract_signature_requests', 'public.customer_contract_documents', 'public.tenant_email_outbox',
      'public.platform_table_classification',
      'public.audit_logs', 'gridex_ediel_retention.audit19_approvals_v1', 'gridex_ediel_retention.decision_evidence_policies',
      'gridex_ediel_retention.record_class_catalog', 'gridex_ediel_retention.record_tombstones']) {
      await db.exec(table(name))
      // Fixture-only: unrelated NOT NULL columns of supporting tables are relaxed.
      if (!checked.has(name)) await db.exec(`do $$declare c text;begin for c in select attname from pg_attribute
        where attrelid='${name}'::regclass and attnum>0 and not attisdropped and attnotnull and attname<>'id' loop
        execute format('alter table ${name} alter column %I drop not null',c);end loop;end$$`)
    }
    await db.exec(`alter table public.website_customer_applications add primary key (id);
      alter table public.customer_onboarding_applications add primary key (id);
      alter table public.platform_table_classification add primary key (table_name);
      create table public.fixture_quote_ref (application_id uuid references public.customer_onboarding_applications(id));`)
    for (const name of ['public.gridex_normalize_audit_context_v1', 'public.gridex_guard_history_truncate_v1',
      'gridex_ediel_retention.audit19_guard_v1', 'public.gridex_customer_erasure_guard_v1',
      'public.gridex_guard_merged_portal_customer_write', writer]) await db.exec(definition(schema, name))
    await db.exec(guardPredecessor())
    // Actual record-class guard on the three protected portal tables, owned as in production.
    await db.exec(`alter table gridex_ediel_retention.record_class_catalog owner to gridex_ediel_retention_owner;
      alter table gridex_ediel_retention.record_tombstones owner to gridex_ediel_retention_owner;
      alter function gridex_ediel_retention.record_target_guard_v1() owner to gridex_ediel_retention_owner;
      insert into gridex_ediel_retention.record_class_catalog (retention_class, source_table, permission_key, operation, redaction) values
        ('portal_api_access_log','customer_portal_api_access_logs','k','redact','{}'),
        ('portal_event','customer_portal_events','k','redact','{}'),
        ('contract_signature_request','customer_contract_signature_requests','k','redact','{}');`)
    for (const t of ['customer_portal_api_access_logs', 'customer_portal_events', 'customer_contract_signature_requests']) {
      const trigger = new RegExp(`^CREATE TRIGGER zz_record_retention_target .* ON public\\.${t} .*;$`, 'm').exec(schema)
      if (!trigger) throw new Error('Missing actual guard trigger on ' + t)
      await db.exec(trigger[0])
    }
    await db.exec(mainHelper())
    await db.exec(`alter function ${helper} owner to gridex_ediel_retention_owner;
      revoke all on function ${helper} from public,anon,authenticated,service_role;`)
    const triggers = ['audit19_owner_delete_guard_v1', 'audit_logs_normalize_context_v1', 'audit19_a9_guard_v1',
      'zzz_customer_erasure_guard ON public.customer_portal_accounts', 'zzz_customer_erasure_guard ON public.customer_portal_identities',
      'guard_merged_portal_customer_write BEFORE INSERT OR UPDATE OF company_id, customer_id ON public.customer_portal_accounts',
      'guard_merged_portal_customer_write BEFORE INSERT OR UPDATE OF company_id, customer_id ON public.customer_portal_identities']
    for (const t of triggers) {
      const [name, ...rest] = t.split(' ')
      const re = new RegExp(`^CREATE TRIGGER ${name} .*${rest.join(' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*;$`, 'm')
      const trigger = re.exec(schema)
      if (!trigger) throw new Error('Missing actual trigger: ' + t)
      await db.exec(trigger[0])
    }
    const truncate = /^CREATE TRIGGER gridex_history_truncate_guard .* ON public\.audit_logs .*;$/m.exec(schema)
    await db.exec(truncate![0])
    await db.exec(model)

    await db.exec(`insert into public.companies (id, name) values ('${A}','A'),('${B}','B');
      insert into public.company_memberships (company_id, user_id, status, is_active) values ('${A}','${actor}','active',true),('${B}','${actor}','active',true);`)
    // A: 1 avslutad (karens passerad), 2 aktiv (avtal), 3 avslutad med öppen faktura, 4 utan slutsignal,
    //    5 hold, 6 begränsning, 7 sammanslagen, 9 avslutad men slutfaktura för 30 dagar sedan. B: 8.
    for (const [n, company, status, hold] of [[1, A, 'terminated', false], [2, A, 'active', false], [3, A, 'terminated', false],
      [4, A, 'draft', false], [5, A, 'active', true], [6, A, 'active', false], [7, A, 'terminated', false], [8, B, 'terminated', false],
      [9, A, 'terminated', false]] as const) {
      await db.exec(`insert into public.customers (id, company_id, status, legal_hold) values ('${cust(n)}','${company}','${status}',${hold})`)
    }
    await db.exec(`insert into public.customer_contracts (id, company_id, customer_id, status, signed_at, ends_at, termination_notice_date) values
        ('${rec(90)}','${A}','${cust(2)}','active',now() - interval '1 year',null,null),
        ('${rec(91)}','${A}','${cust(1)}','terminated',now() - interval '3 years', now() - interval '1 year', current_date - 400),
        ('${rec(92)}','${A}','${cust(4)}','draft',null,null,null),
        ('${rec(93)}','${A}','${cust(9)}','terminated',now() - interval '3 years', now() - interval '200 days', current_date - 300);
      insert into public.customer_supply_periods (company_id, customer_id, start_date, end_date, status) values
        ('${A}','${cust(1)}','2020-01-01','2025-01-01','ended');
      insert into public.customer_invoices (company_id, customer_id, status, issued_at) values
        ('${A}','${cust(3)}','overdue', now() - interval '1 year'),
        ('${A}','${cust(9)}','paid', now() - interval '30 days');
      insert into public.customer_processing_restrictions (company_id, customer_id, reference, status, gridex_role, request_channel,
        reason_code, reason, categories, operations, effective_from, reassessment_responsible, reassessment_due, applied_by)
      values ('${A}','${cust(6)}','GDPR18-20261201-ABCDEF01','active','controller','customer','legal_claims_of_subject',
        'Kunden har aviserat rättsligt anspråk','{support_attachments}','{communications}',now(),'${actor}',current_date+30,'${actor}');`)
    const account = (id: number, n: number, company = A) =>
      `insert into public.customer_portal_accounts (id, company_id, customer_id, status, is_active, match_method) values ('${rec(id)}','${company}','${cust(n)}','active',true,'gridex_web_auth_user_auto_link');`
    const identity = (id: number, n: number, company = A) =>
      `insert into public.customer_portal_identities (id, company_id, customer_id, provider, status, match_strength) values ('${rec(id)}','${company}','${cust(n)}','external','active','strong');`
    await db.exec(account(1, 1) + identity(2, 1) + account(3, 2) + account(4, 3) + account(5, 4) + account(6, 8, B) + identity(7, 8, B)
      + account(9, 9) + account(8, 7))
    await db.exec(`update public.customers set merged_into_customer_id='${cust(2)}' where id='${cust(7)}';`)
    await db.exec(`insert into public.customer_portal_api_access_logs (id, company_id, customer_id, route, action, created_at) values
        ('${rec(20)}','${A}','${cust(1)}','/login','login', now() - interval '13 months'),
        ('${rec(21)}','${A}','${cust(5)}','/login','login', now() - interval '5 years'),
        ('${rec(22)}','${A}','${cust(6)}','/login','login', now() - interval '5 years'),
        ('${rec(23)}','${A}','${cust(1)}','/login','login', now() - interval '11 months'),
        ('${rec(24)}','${B}','${cust(8)}','/login','login', now() - interval '5 years');
      insert into public.customer_portal_events (id, company_id, customer_id, event_type, event_status, created_at) values
        ('${rec(25)}','${A}','${cust(1)}','login','ok', now() - interval '5 years');
      insert into public.customer_portal_claims (id, company_id, customer_id, user_id, status, created_at) values
        ('${rec(26)}','${A}','${cust(1)}','${actor}','rejected', now() - interval '5 years');`)
    await db.exec(`insert into public.website_customer_applications (id, company_id, customer_id, contract_id, status, created_at, updated_at) values
        ('${rec(30)}','${A}','${cust(1)}',null,'cancelled', now() - interval '3 months', now() - interval '3 months'),
        ('${rec(31)}','${A}','${cust(4)}','${rec(92)}','needs_information', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(32)}','${A}','${cust(2)}','${rec(90)}','completed', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(33)}','${A}','${cust(5)}',null,'rejected', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(34)}','${A}','${cust(1)}',null,'rejected', now() - interval '1 month', now() - interval '1 month'),
        ('${rec(37)}','${A}','${cust(2)}',null,'needs_information', now() - interval '2 years', now() - interval '2 years'),
        ('${rec(38)}','${A}','${cust(2)}',null,'needs_information', now() - interval '1 day', now() - interval '1 day');
      insert into public.customer_onboarding_applications (id, company_id, customer_id, contract_id, status, created_at, updated_at) values
        ('${rec(35)}','${A}','${cust(2)}','${rec(90)}','committed', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(36)}','${A}','${cust(4)}',null,'abandoned', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(55)}','${A}','${cust(5)}',null,'started', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(56)}','${A}','${cust(4)}',null,'draft', now() - interval '1 month', now() - interval '1 month'),
        ('${rec(57)}','${A}','${cust(4)}',null,'draft', now() - interval '3 years', now() - interval '3 years');
      insert into public.customer_onboarding_legal_snapshots (id, company_id, customer_id, contract_id, content_hash) values
        ('${rec(40)}','${A}','${cust(2)}','${rec(90)}','${'c'.repeat(64)}');
      insert into public.customer_contract_signature_requests (id, company_id, customer_id, customer_contract_id, expires_at, used_at, revoked_at) values
        ('${rec(41)}','${A}','${cust(2)}','${rec(90)}', now() - interval '2 years', now() - interval '2 years', null),
        ('${rec(42)}','${A}','${cust(4)}','${rec(92)}', now() - interval '3 months', null, null),
        ('${rec(43)}','${A}','${cust(4)}','${rec(92)}', now() + interval '2 days', null, null),
        ('${rec(46)}','${A}','${cust(2)}','${rec(90)}', now() + interval '2 days', null, now() - interval '1 day'),
        ('${rec(47)}','${A}','${cust(2)}','${rec(90)}', now() + interval '2 days', null, null);
      insert into public.customer_contract_documents (id, company_id, customer_contract_id, storage_bucket, storage_path) values
        ('${rec(44)}','${A}','${rec(90)}','customer-contract-documents','${A}/c.pdf'),
        ('${rec(45)}','${A}','${rec(91)}','customer-contract-documents','${A}/gone.pdf');
      insert into storage.objects (bucket_id, name) values ('customer-contract-documents','${A}/c.pdf');`)
  }, 120_000)
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db.close() })

  it('seeds owner periods (b) 12 and (c) 2 months; (d) always retained and not configurable', async () => {
    const rows = (await db.query<{ category: string; retention_months: number | null; basis: string; source: string }>(
      'select category, retention_months, basis, source from public.portal_application_retention_policies order by category')).rows
    expect(rows.map(r => [r.category, r.retention_months, r.basis])).toEqual([
      ['abandoned_draft', 2, 'last_activity'], ['login_history', 12, 'event_time'], ['submitted_or_signed', null, 'always_retained']])
    expect(rows.filter(r => r.category !== 'submitted_or_signed').every(r => r.source === 'owner decision 2026-12-05')).toBe(true)
    await expect(db.exec(`update public.portal_application_retention_policies set retention_months=12 where category='submitted_or_signed'`))
      .rejects.toThrow(/signed_always_retained/)
  })

  it('classifies the new tables for tenant isolation (F-6) and scopes unique keys by company (F-8/F-10)', async () => {
    const rows = (await db.query<{ table_name: string; kind: string }>(
      `select table_name, kind from public.platform_table_classification order by table_name`)).rows
    expect(rows).toEqual([{ table_name: 'customer_portal_access_closure_notices', kind: 'tenant' },
      { table_name: 'customer_portal_access_closures', kind: 'tenant' }, { table_name: 'portal_application_retention_policies', kind: 'mixed' }])
    const keys = (await db.query<{ def: string }>(`select pg_get_indexdef(indexrelid) def from pg_index
      where indisunique and indrelid in ('public.customer_portal_access_closures'::regclass,'public.customer_portal_access_closure_notices'::regclass) and not indisprimary`)).rows
    expect(keys.length).toBe(2)
    expect(keys.every(k => /\(company_id,/.test(k.def))).toBe(true)
  })

  it('a pure draft linked to an active/signed or locked contract without signed_at is kept as (d)', async () => {
    await db.exec(`insert into public.customer_contracts (id, company_id, customer_id, status, signed_at, locked_at) values
        ('${rec(96)}','${A}','${cust(4)}','active', null, null),
        ('${rec(97)}','${A}','${cust(4)}','draft', null, now() - interval '1 year');
      insert into public.customer_onboarding_applications (id, company_id, customer_id, contract_id, status, created_at, updated_at) values
        ('${rec(58)}','${A}','${cust(4)}','${rec(96)}','draft', now() - interval '3 years', now() - interval '3 years'),
        ('${rec(59)}','${A}','${cust(4)}','${rec(97)}','draft', now() - interval '3 years', now() - interval '3 years');`)
    const r = await classify(A)
    for (const id of [58, 59]) {
      expect(find(r, rec(id))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['linked_signed_contract_evidence'] })
    }
  })

  it('fails closed with no_decided_retention_period when the policy rows are missing', async () => {
    await db.exec(`delete from public.portal_application_retention_policies where category <> 'submitted_or_signed'`)
    const r = await classify(A)
    expect(find(r, rec(20))?.reason_codes).toEqual(['no_decided_retention_period'])
    expect(find(r, rec(36))?.reason_codes).toEqual(['no_decided_retention_period'])
    expect(find(r, rec(42))?.reason_codes).toEqual(['no_decided_retention_period'])
  })

  it('classifies every record into (a)/(b)/(c)/(d) with reason codes and GDPR exemptions', async () => {
    const r = await classify(A)
    expect(find(r, rec(1))).toMatchObject({ category: 'account_access', decision: 'retain', reason_codes: ['account_access_record', 'access_ceased_closable'] })
    expect(find(r, rec(3))?.reason_codes).toEqual(['account_access_record', 'access_open'])
    expect(find(r, rec(20))).toMatchObject({ category: 'login_history', decision: 'eligible', reason_codes: [] })
    expect(find(r, rec(21))?.reason_codes).toEqual(['legal_hold'])
    expect(find(r, rec(22))?.reason_codes).toEqual(['processing_restriction_active'])
    expect(find(r, rec(23))?.reason_codes).toEqual(['within_retention_period'])
    for (const id of [25, 26]) expect(find(r, rec(id))).toMatchObject({ category: 'login_history', decision: 'eligible' })
    // Website applications are submitted, also when ended (cancelled/rejected): kept, never (c).
    for (const id of [30, 31, 33, 34]) {
      expect(find(r, rec(id))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['submitted_application'] })
    }
    // Pure onboarding drafts: 2 months from last activity; hold still blocks.
    expect(find(r, rec(36))).toMatchObject({ category: 'abandoned_draft', decision: 'eligible', reason_codes: [] })
    expect(find(r, rec(57))).toMatchObject({ category: 'abandoned_draft', decision: 'eligible', reason_codes: [] })
    expect(find(r, rec(55))).toMatchObject({ decision: 'blocked', reason_codes: ['legal_hold'] })
    expect(find(r, rec(56))).toMatchObject({ decision: 'blocked', reason_codes: ['within_retention_period'] })
    expect(find(r, rec(42))).toMatchObject({ category: 'abandoned_draft', decision: 'eligible' })
    expect(find(r, rec(43))?.reason_codes).toEqual(['signature_request_open', 'within_retention_period'])
    expect(find(r, rec(32))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['linked_signed_contract_evidence'] })
    expect(find(r, rec(35))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain' })
    expect(find(r, rec(40))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['signed_legal_snapshot'] })
    expect(find(r, rec(41))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['signature_completed'] })
    expect(find(r, rec(44))?.reason_codes).toEqual(['contract_document_file', 'storage_object_present'])
    expect(find(r, rec(45))?.reason_codes).toEqual(['contract_document_file', 'storage_object_missing'])
    expect(r.filter(x => ['account_access', 'submitted_or_signed'].includes(x.category)).every(x => x.decision === 'retain')).toBe(true)
    expect(r.some(x => [rec(6), rec(7), rec(24)].includes(x.record_id))).toBe(false) // tenant B not visible
  })

  it('supersession: a later signature makes older unsigned links and pure drafts for the exact subject eligible immediately', async () => {
    const site = '00000000-0000-4000-8000-0000000005a1', mp = '00000000-0000-4000-8000-0000000005b1'
    const site2 = '00000000-0000-4000-8000-0000000005a2', mp2 = '00000000-0000-4000-8000-0000000005b2'
    await db.exec(`insert into public.customer_contracts (id, company_id, customer_id, status, signed_at, customer_site_id, metering_point_id, updated_at) values
        ('${rec(94)}','${A}','${cust(2)}','active', now() - interval '1 day', '${site}', '${mp}', now() - interval '1 day'),
        ('${rec(95)}','${A}','${cust(2)}','active', now() - interval '3 years', '${site2}', '${mp2}', now());
      insert into public.customer_onboarding_applications (id, company_id, customer_id, contract_id, status, customer_site_id, metering_point_id, created_at, updated_at) values
        ('${rec(50)}','${A}','${cust(2)}',null,'draft','${site}','${mp}', now() - interval '3 weeks', now() - interval '3 weeks'),
        ('${rec(51)}','${A}','${cust(2)}',null,'draft',null,'${mp}', now() - interval '3 weeks', now() - interval '3 weeks'),
        ('${rec(52)}','${A}','${cust(2)}',null,'draft','${site2}','${mp2}', now() - interval '3 weeks', now() - interval '3 weeks'),
        ('${rec(53)}','${A}','${cust(2)}',null,'committed','${site}','${mp}', now() - interval '1 year', now() - interval '1 year');
      insert into public.website_customer_applications (id, company_id, customer_id, contract_id, status, customer_site_id, metering_point_id, created_at, updated_at) values
        ('${rec(54)}','${A}','${cust(2)}',null,'received','${site}','${mp}', now() - interval '1 year', now() - interval '1 year');`)
    const r = await classify(A)
    // Pure draft, same site AND metering point, later actual signature: eligible despite period.
    expect(find(r, rec(50))).toMatchObject({ category: 'abandoned_draft', decision: 'eligible', reason_codes: ['superseded_by_signed'] })
    // New facility without site_id: not the same subject, kept.
    expect(find(r, rec(51))).toMatchObject({ decision: 'blocked', reason_codes: ['within_retention_period'] })
    // Old contract touched recently (updated_at new, signed_at old) supersedes nothing.
    expect(find(r, rec(52))).toMatchObject({ decision: 'blocked', reason_codes: ['within_retention_period'] })
    // Submitted/progressed applications are never superseded, even for the exact subject.
    for (const id of [53, 54]) expect(find(r, rec(id))).toMatchObject({ category: 'submitted_or_signed', decision: 'retain', reason_codes: ['submitted_application'] })
    // Submitted website application for the same customer, another contract signed: kept.
    for (const id of [37, 38]) expect(find(r, rec(id))).toMatchObject({ decision: 'retain', reason_codes: ['submitted_application'] })
    // Unused link of a signed contract: eligible once revoked; an unrevoked open link is blocked until invalidated.
    expect(find(r, rec(46))).toMatchObject({ category: 'abandoned_draft', decision: 'eligible', reason_codes: ['superseded_by_signed'] })
    expect(find(r, rec(47))).toMatchObject({ decision: 'blocked', reason_codes: ['signature_request_open', 'superseded_by_signed'] })
    // Legal hold still wins over supersession.
    await db.exec(`update public.customers set legal_hold=true where id='${cust(2)}'`)
    expect(find(await classify(A), rec(50))?.reason_codes).toEqual(['legal_hold', 'superseded_by_signed'])
  })

  it('invalidates unsigned links at signing commit, never the link that was used', async () => {
    await db.exec(`insert into public.customer_contract_signature_requests (id, company_id, customer_id, customer_contract_id, expires_at) values
      ('${rec(48)}','${A}','${cust(4)}','${rec(92)}', now() + interval '2 days')`)
    // Contract signed first, then the link marked used, in the same transaction.
    await db.exec(`update public.customer_contracts set signed_at=now(), status='signed' where id='${rec(92)}';
      update public.customer_contract_signature_requests set used_at=now() where id='${rec(48)}';
      set constraints zz_revoke_superseded_signature_links immediate;`)
    const rows = (await db.query<{ id: string; revoked: boolean }>(
      `select id, revoked_at is not null revoked from public.customer_contract_signature_requests where customer_contract_id='${rec(92)}' order by id`)).rows
    expect(rows).toEqual([{ id: rec(42), revoked: true }, { id: rec(43), revoked: true }, { id: rec(48), revoked: false }])
    const r = await classify(A)
    expect(find(r, rec(43))).toMatchObject({ decision: 'eligible', reason_codes: ['superseded_by_signed'] })
    expect(find(r, rec(48))).toMatchObject({ category: 'submitted_or_signed', reason_codes: ['signature_completed'] })
  })

  it('invalidates other open links when one link is used', async () => {
    await db.exec(`update public.customer_contract_signature_requests set used_at=now() where id='${rec(43)}';
      set constraints zz_revoke_superseded_signature_links immediate;`)
    expect((await db.query<{ revoked: boolean }>(`select revoked_at is not null revoked from public.customer_contract_signature_requests where id='${rec(43)}'`)).rows[0].revoked).toBe(false)
    expect((await db.query<{ revoked: boolean }>(`select revoked_at is not null revoked from public.customer_contract_signature_requests where id='${rec(42)}'`)).rows[0].revoked).toBe(true)
  })

  it('dry-run report returns aggregates with reason codes and changes nothing', async () => {
    const before = await fingerprint()
    const r = await svc<{ mode: string; deletion_performed: boolean; retention_months: Record<string, number | null>;
      access_closure_stages: Record<string, number>;
      summary: { category: string; source_table: string; decision: string; reason_code: string; records: number }[] }>(
      'select public.gridex_portal_application_retention_dry_run_v1($1) r', [A])
    expect(r.mode).toBe('dry_run')
    expect(r.deletion_performed).toBe(false)
    expect(r.retention_months).toEqual({ login_history: 12, abandoned_draft: 2, submitted_or_signed: null })
    expect(r.summary).toContainEqual({ category: 'login_history', source_table: 'customer_portal_api_access_logs', decision: 'eligible',
      reason_code: 'eligible', records: 1 })
    expect(r.summary).toContainEqual({ category: 'abandoned_draft', source_table: 'customer_contract_signature_requests', decision: 'eligible',
      reason_code: 'superseded_by_signed', records: 1 })
    expect(r.summary.some(x => x.source_table === 'website_customer_applications' && x.reason_code === 'superseded_by_signed')).toBe(false)
    expect(r.access_closure_stages).toMatchObject({ notice_due: 1, grace_period: 1 })
    expect(JSON.stringify(r)).not.toContain(cust(1))
    expect(await fingerprint()).toEqual(before)
  })

  describe('closing ceased access (90-day grace, 14-day notice)', () => {
    it('stages: grace period after final invoice, exceptions and notice due', async () => {
      const s = await stages(A)
      const by = (n: number) => s.find(x => x.customer_id === cust(n))
      expect(by(1)).toMatchObject({ stage: 'notice_due', reason_codes: [] })
      expect(by(9)).toMatchObject({ stage: 'grace_period' }) // final invoice 30 days ago
      expect(by(2)).toMatchObject({ stage: 'not_ceased', reason_codes: ['contract_open', 'application_in_progress', 'no_relationship_end_signal'] })
      expect(by(3)?.reason_codes).toEqual(['invoice_open'])
      expect(by(7)?.reason_codes).toEqual(['customer_merged_handled_by_merge_flow'])
      expect(s.some(x => x.customer_id === cust(8))).toBe(false)
    })

    it('never closes without a recorded and sent notice', async () => {
      expect(await close()).toMatchObject({ accounts_closed: 0, identities_disabled: 0 })
      await outbox(1, 1, 'queued', null)
      await notice(1, 1)
      expect((await stageOf(A, 1))?.stage).toBe('notice_pending_delivery')
      expect(await close()).toMatchObject({ accounts_closed: 0 })
      await db.exec(`update public.tenant_email_outbox set status='sent', sent_at=now() - interval '13 days' where communication_log_id='${log(1)}'`)
      expect((await stageOf(A, 1))?.stage).toBe('notice_period')
      expect(await close()).toMatchObject({ accounts_closed: 0 })
      await db.exec(`update public.tenant_email_outbox set status='failed', sent_at=now() - interval '20 days' where communication_log_id='${log(1)}'`)
      expect((await stageOf(A, 1))?.stage).toBe('notice_pending_delivery') // failed delivery is not a sent notice
      expect(await close()).toMatchObject({ accounts_closed: 0 })
      expect((await db.query<{ n: number }>('select count(*)::int n from public.customer_portal_access_closures')).rows[0].n).toBe(0)
    })

    it('notice requires due stage and a queued notice email of the right type', async () => {
      await outbox(2, 9, 'queued', null)
      await expect(notice(9, 2)).rejects.toThrow(/notice_not_due/) // still in grace period
      await outbox(3, 1, 'queued', null, 'contract.rejected')
      await expect(notice(1, 3)).rejects.toThrow(/notice_email_not_queued/)
      await expect(svc(`select ${notifier.replace(/\(.*/, '')}($1,$2,$3,$4) r`, [A, outsider, cust(1), log(1)])).rejects.toThrow(/not_company_member/)
    })

    it('notice recording is idempotent and audited once', async () => {
      await outbox(1, 1, 'queued', null)
      const first = await notice(1, 1)
      expect(first.duplicate).toBe(false)
      expect(await notice(1, 1)).toEqual({ notice_id: first.notice_id, duplicate: true })
      await outbox(4, 1, 'queued', null)
      await expect(notice(1, 4)).rejects.toThrow(/notice_already_recorded/)
      expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_logs where action='portal_access.closure_notice_recorded'`)).rows[0].n).toBe(1)
    })

    it('closes after sent notice + 14 days, per company, reversibly and audited; reopen restores and is not re-closed', async () => {
      await outbox(1, 1, 'sent', '15 days')
      await notice(1, 1)
      expect((await stageOf(A, 1))?.stage).toBe('closable')
      const before = await fingerprint()
      expect(await close()).toMatchObject({ accounts_closed: 1, identities_disabled: 1 })
      const acc = (await db.query<{ id: string; status: string; is_active: boolean }>('select id, status, is_active from public.customer_portal_accounts')).rows
      expect(acc.find(a => a.id === rec(1))).toMatchObject({ status: 'closed', is_active: false })
      expect(acc.filter(a => a.id !== rec(1)).every(a => a.status === 'active' && a.is_active)).toBe(true) // incl. tenant B and grace customer 9
      expect((await db.query<{ status: string }>(`select status from public.customer_portal_identities where id='${rec(2)}'`)).rows[0].status).toBe('disabled')
      const audit = (await db.query<{ action: string; company_id: string; metadata: Record<string, unknown> }>(
        `select action, company_id, metadata from public.audit_logs where entity_type='customer_portal_access_closure_run'`)).rows
      expect(audit).toHaveLength(1)
      expect(audit[0]).toMatchObject({ action: 'portal_access.ceased_closed', company_id: A,
        metadata: { accounts_closed: 1, grace_days: 90, notice_days: 14, reversible: true } })
      expect(JSON.stringify(audit[0])).not.toContain(cust(1))
      const after = await fingerprint()
      for (const t of ['public.customer_portal_api_access_logs', 'public.website_customer_applications', 'public.customer_onboarding_legal_snapshots', 'storage.objects'])
        expect(after[t]).toBe(before[t]) // no deletion
      expect(await close()).toMatchObject({ accounts_closed: 0, identities_disabled: 0 }) // idempotent

      const closures = (await db.query<{ id: string }>('select id from public.customer_portal_access_closures order by source_table')).rows
      for (const c of closures) await svc(`select ${reopener.replace(/\(.*/, '')}($1,$2,$3,'Kunden behöver se slutfaktura') r`, [A, actor, c.id])
      expect((await db.query<{ status: string; is_active: boolean }>(`select status, is_active from public.customer_portal_accounts where id='${rec(1)}'`)).rows[0])
        .toEqual({ status: 'active', is_active: true })
      expect((await stageOf(A, 1))?.stage).toBe('manually_reopened')
      expect(await close()).toMatchObject({ accounts_closed: 0 })
      expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_logs where action='portal_access.reopened'`)).rows[0].n).toBe(2)
      await expect(svc(`select ${reopener.replace(/\(.*/, '')}($1,$2,$3,'igen') r`, [A, actor, closures[0].id])).rejects.toThrow(/closure_not_found/)
    })

    it('reopen fails closed if access changed after closure and across tenants', async () => {
      await outbox(1, 1, 'sent', '15 days')
      await notice(1, 1)
      await close()
      const id = (await db.query<{ id: string }>(`select id from public.customer_portal_access_closures where source_table='customer_portal_accounts'`)).rows[0].id
      await expect(svc(`select ${reopener.replace(/\(.*/, '')}($1,$2,$3,'fel bolag') r`, [B, actor, id])).rejects.toThrow(/closure_not_found/)
      await db.exec(`update public.customer_portal_accounts set status='active', is_active=true where id='${rec(1)}'`)
      await expect(svc(`select ${reopener.replace(/\(.*/, '')}($1,$2,$3,'ändrad') r`, [A, actor, id])).rejects.toThrow(/changed_since_closure/)
    })

    it('a resumed relationship invalidates the notice', async () => {
      await outbox(1, 1, 'sent', '15 days')
      await notice(1, 1)
      await db.exec(`insert into public.customer_contracts (company_id, customer_id, status, signed_at) values ('${A}','${cust(1)}','active',now())`)
      expect((await stageOf(A, 1))?.stage).toBe('not_ceased')
      expect(await close()).toMatchObject({ accounts_closed: 0 })
    })
  })

  describe('(b)/(c) purge', () => {
    it('dry-run reports outcomes and changes nothing', async () => {
      const before = await fingerprint()
      const r = await purge(true, null)
      expect(r.mode).toBe('dry_run')
      expect(outcome(r, 'website_customer_applications', 'would_delete')).toBe(0) // website applications are submitted, never (c)
      expect(outcome(r, 'customer_onboarding_applications', 'would_delete')).toBe(2) // 36, 57 pure drafts
      expect(outcome(r, 'customer_portal_claims', 'would_delete')).toBe(1)
      expect(outcome(r, 'customer_portal_api_access_logs', 'native_class_retention_required')).toBe(1)
      expect(outcome(r, 'customer_contract_signature_requests', 'native_class_retention_required')).toBe(2)
      expect(await fingerprint()).toEqual(before)
    })

    it('executes: deletes only eligible (b)/(c) rows in unguarded tables, never (a)/(d), audited', async () => {
      await db.exec(`insert into public.fixture_quote_ref values ('${rec(57)}')`)
      const before = await fingerprint()
      const r = await purge(false)
      expect(outcome(r, 'website_customer_applications', 'deleted')).toBe(0)
      expect(outcome(r, 'customer_onboarding_applications', 'deleted')).toBe(1)
      expect(outcome(r, 'customer_onboarding_applications', 'delete_blocked_by_reference')).toBe(1)
      const ids = (await db.query<{ id: string }>('select id from public.website_customer_applications order by id')).rows.map(x => x.id)
      expect(ids).toEqual([rec(30), rec(31), rec(32), rec(33), rec(34), rec(37), rec(38)])
      expect((await db.query<{ n: number }>(`select count(*)::int n from public.customer_onboarding_applications where id='${rec(36)}'`)).rows[0].n).toBe(0)
      expect((await db.query<{ n: number }>(`select count(*)::int n from public.customer_onboarding_applications where id='${rec(35)}'`)).rows[0].n).toBe(1)
      const after = await fingerprint()
      for (const t of ['public.customer_portal_accounts', 'public.customer_portal_identities', 'public.customer_portal_api_access_logs',
        'public.customer_portal_events', 'public.customer_contract_signature_requests', 'public.customer_onboarding_legal_snapshots',
        'public.customer_contract_documents', 'storage.objects']) expect(after[t]).toBe(before[t])
      const audit = (await db.query<{ action: string; metadata: { deleted: number } }>(
        `select action, metadata from public.audit_logs where entity_type='portal_application_purge_run'`)).rows
      expect(audit).toEqual([{ action: 'portal_retention.purged', metadata: expect.objectContaining({ deleted: 2 }) }])
      expect((await purge(false)).summary.every(x => x.outcome !== 'deleted')).toBe(true) // idempotent
    })

    describe('narrow guard exception for the system account (owner decision)', () => {
      const SYSTEM = '7e5e0000-0000-4000-8000-00000000d0a1'
      const exists = async (t: string, n: number) =>
        (await db.query<{ n: number }>(`select count(*)::int n from public.${t} where id='${rec(n)}'`)).rows[0].n === 1
      const directDelete = (t: string, n: number) => db.exec(`savepoint d; delete from public.${t} where id='${rec(n)}'`)
        .then(() => db.exec('release savepoint d'), async (e) => { await db.exec('rollback to savepoint d'); throw e })
      beforeEach(async () => {
        await db.exec(`insert into public.company_memberships (company_id, user_id, status, is_active) values ('${A}','${SYSTEM}','active',true)`)
      })

      it('the purge run by the system account deletes only aged, unheld rows in the protected tables and audits counts', async () => {
        const r = await purge(false, SYSTEM)
        expect(outcome(r, 'customer_portal_api_access_logs', 'deleted')).toBe(1)
        expect(outcome(r, 'customer_portal_events', 'deleted')).toBe(1)
        expect(outcome(r, 'customer_contract_signature_requests', 'deleted')).toBe(1) // 42: unused, expired > 2 months
        expect(outcome(r, 'customer_contract_signature_requests', 'protected_retention_period_pending')).toBe(1) // 46: revoked yesterday
        expect(await exists('customer_portal_api_access_logs', 20)).toBe(false)
        expect(await exists('customer_portal_events', 25)).toBe(false)
        expect(await exists('customer_contract_signature_requests', 42)).toBe(false)
        for (const n of [21, 22, 23]) expect(await exists('customer_portal_api_access_logs', n)).toBe(true) // hold, restriction, 11 months
        for (const n of [41, 46]) expect(await exists('customer_contract_signature_requests', n)).toBe(true) // used, too recent
        const audit = (await db.query<{ actor_user_id: string; metadata: { summary: unknown; deleted: number } }>(
          `select actor_user_id, metadata from public.audit_logs where entity_type='portal_application_purge_run'`)).rows
        expect(audit).toHaveLength(1)
        expect(audit[0].actor_user_id).toBe(SYSTEM)
        expect(audit[0].metadata.summary).toContainEqual({ source_table: 'customer_portal_api_access_logs', outcome: 'deleted', records: 1 })
        expect(JSON.stringify(audit[0].metadata)).not.toContain(cust(1))
        expect((await db.query<{ v: string }>(`select current_setting('gridex.portal_retention_actor', true) v`)).rows[0].v || '').toBe('')
      })

      it('any other actor still gets native_class_retention_required and deletes nothing protected', async () => {
        const before = await fingerprint()
        const r = await purge(false, actor)
        expect(outcome(r, 'customer_portal_api_access_logs', 'native_class_retention_required')).toBe(1)
        const after = await fingerprint()
        for (const t of ['public.customer_portal_api_access_logs', 'public.customer_portal_events', 'public.customer_contract_signature_requests'])
          expect(after[t]).toBe(before[t])
      })

      it('direct deletes stay refused: without the exception, within the period, under legal hold or restriction, used links', async () => {
        // Without the transaction-local setting (any role, even the owner of the data).
        await expect(directDelete('customer_portal_api_access_logs', 20)).rejects.toThrow(/native_class_retention_required/)
        await expect(svc(`delete from public.customer_portal_api_access_logs where id='${rec(20)}' returning 1 r`)).rejects.toThrow()
        // A forged setting still only releases rows that are themselves past retention and unheld.
        await db.exec(`select set_config('gridex.portal_retention_actor','${SYSTEM}',true)`)
        await expect(directDelete('customer_portal_api_access_logs', 23)).rejects.toThrow(/native_class_retention_required/) // 11 months
        await expect(directDelete('customer_portal_api_access_logs', 21)).rejects.toThrow(/native_class_retention_required/) // legal hold
        await expect(directDelete('customer_portal_api_access_logs', 22)).rejects.toThrow(/native_class_retention_required/) // restriction
        await expect(directDelete('customer_contract_signature_requests', 41)).rejects.toThrow(/native_class_retention_required/) // used
        await expect(directDelete('customer_contract_signature_requests', 46)).rejects.toThrow(/native_class_retention_required/) // too recent
        await db.exec(`select set_config('gridex.portal_retention_actor','${actor}',true)`)
        await expect(directDelete('customer_portal_api_access_logs', 20)).rejects.toThrow(/native_class_retention_required/) // not the system account
      })

      it('the guard keeps the exact predecessor body except the one DELETE branch', async () => {
        const body = (await db.query<{ prosrc: string }>(`select prosrc from pg_proc where oid='gridex_ediel_retention.record_target_guard_v1()'::regprocedure`)).rows[0].prosrc
        const original = /\bAS\s+\$\$([\s\S]*?)\$\$;/.exec(guardPredecessor())![1]
        expect(body).toBe(original.replace(guardOldBranch, () => guardNewBranch))
        const owner = (await db.query<{ o: string }>(`select pg_get_userbyid(proowner) o from pg_proc where oid='gridex_ediel_retention.record_target_guard_v1()'::regprocedure`)).rows[0].o
        expect(owner).toBe('gridex_ediel_retention_owner')
      })
    })

    it('rejects a non-member in execute mode', async () => {
      await expect(purge(false, outsider)).rejects.toThrow(/not_company_member/)
    })
  })

  it('rejects non-members and unprivileged roles; (d) and shorter-than-default policies cannot be set', async () => {
    await expect(close(A, outsider)).rejects.toThrow(/not_company_member/)
    await expect(svc(`select public.gridex_set_portal_application_retention_policy_v1($1,$2,'submitted_or_signed',12,'x y z') r`, [A, actor]))
      .rejects.toThrow(/category_not_configurable/)
    await expect(svc(`select public.gridex_set_portal_application_retention_policy_v1($1,$2,'login_history',6,'x y z') r`, [A, actor]))
      .rejects.toThrow(/shorter_than_default/)
    for (const role of ['anon', 'authenticated']) {
      for (const fn of [...writers, 'public.gridex_portal_application_retention_dry_run_v1(uuid)', 'public.gridex_portal_application_retention_classify_v1(uuid)',
        'public.gridex_portal_access_closure_status_v1(uuid)']) {
        expect((await db.query<{ ok: boolean }>('select has_function_privilege($1,$2::regprocedure,\'EXECUTE\') ok', [role, fn])).rows[0].ok).toBe(false)
      }
    }
    expect((await db.query<{ ok: boolean }>(`select has_function_privilege('service_role','public.gridex_portal_application_retention_classify_v1(uuid)','EXECUTE') ok`)).rows[0].ok).toBe(false)
  })

  it('policy setter records a longer company period and audits it', async () => {
    const r = await svc<{ retention_months: number }>(`select public.gridex_set_portal_application_retention_policy_v1($1,$2,'login_history',24,'Ägarbeslut TEST') r`, [A, actor])
    expect(r.retention_months).toBe(24)
    expect((await db.query<{ m: number }>(`select public.gridex_portal_application_retention_months_v1('${A}','login_history') m`)).rows[0].m).toBe(24)
    expect((await db.query<{ m: number }>(`select public.gridex_portal_application_retention_months_v1('${B}','login_history') m`)).rows[0].m).toBe(12)
    expect((await db.query<{ action: string }>(`select action from public.audit_logs where entity_type='portal_application_retention_policy'`)).rows)
      .toEqual([{ action: 'portal_retention.policy_set' }])
  })

  describe('audit19 qualification (20261207110100)', () => {
    it('qualifies exactly the five writers from the actual main helper', async () => {
      expect(sha(await source(helper))).toBe(helperMainHash)
      // Before qualification the new audit_logs writers are unowned: fail closed.
      await db.exec('savepoint q')
      await expect(db.query('select gridex_ediel_retention.audit19_source_contract_v1($1) r', [action])).rejects.toThrow(/unowned_or_changed_semantic_consumer/)
      await db.exec('rollback to savepoint q')
      await applyForward()
      expect(sha(await source(helper))).toBe(helperAfterHash)
      const after = (await db.query<{ r: { writerFunction: string } }>('select gridex_ediel_retention.audit19_source_contract_v1($1) r', [action])).rows[0].r
      expect(after.writerFunction).toBe(writer)
      const body = await source(helper)
      for (const sig of writers) {
        const name = sig.split('(')[0]
        expect(body).toContain(`"${name}":"${sha(await source(sig))}"`)
        expect(body).toContain(`"${name}":"${sig}"`)
      }
    })

    it('fails closed when a writer body differs from the qualified hash', async () => {
      await db.exec(`create or replace function ${closer.replace(/\(.*/, '')}(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean)
        returns jsonb language plpgsql security definer set search_path = '' as $f$begin return '{}'::jsonb; end$f$`)
      await expect(applyForward()).rejects.toThrow(/exact_predecessor_source_owner_acl_header_required/)
    })

    it('fails closed when the helper is not the main predecessor (merge order with #1289/#1291)', async () => {
      await db.exec(`do $$declare b text;begin select prosrc into b from pg_proc where oid='${helper}'::regprocedure;
        execute format('create or replace function ${helper.replace('(text)', '')}(action text) returns jsonb language plpgsql set search_path=pg_catalog as %L', b || ' ');end$$`)
      await expect(applyForward()).rejects.toThrow(/exact_predecessor_source_owner_acl_header_required/)
    })
  })
})
