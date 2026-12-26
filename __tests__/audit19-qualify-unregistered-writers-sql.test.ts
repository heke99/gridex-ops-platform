import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { beforeAudit19P4Forward, beforeAudit19PlanRequal, beforeAudit19PortalForward, beforeAudit19UnregForwards } from './helpers/audit19UnregPredecessor'

// COMPONENT: real audit19 helper and real writer sources from the CI capture
// (supabase/schema.sql), not native replay. The forward's DO blocks run verbatim;
// the ownership install/restore envelope is compared verbatim, not executed in
// PGlite's superuser session. Full non-superuser PG17 replay remains required.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const forwardPath = 'supabase/migrations/20261206090000_audit19_qualify_unregistered_audit_writers.sql'
const forward = existsSync(forwardPath) ? readFileSync(forwardPath, 'utf8') : ''
const requalPath = 'supabase/migrations/20261206090100_audit19_requalify_changed_customer_writers.sql'
const requal = existsSync(requalPath) ? readFileSync(requalPath, 'utf8') : ''
const planRequalPath = 'supabase/migrations/20261207200200_audit19_requalify_erasure_plan_writer.sql'
const planRequal = existsSync(planRequalPath) ? readFileSync(planRequalPath, 'utf8') : ''
const planSignature = 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'
// PR #1295: 20261203020020 body 8a54d493 (pinned by 20261206090000) and 20261207200100 body 7df7038f.
const planOriginal = readFileSync('supabase/migrations/20261203020020_customer_gdpr_erasure_cases.sql', 'utf8')
const planForward = readFileSync('supabase/migrations/20261207200100_customer_erasure_plan_attachment_retention_decision.sql', 'utf8')
const helperPlanRequalHash = '3b85cfa69337f011d232a97079179bd1adc5b9dee4114dd65c7fecac847fc7f6'
const helperPortalHash = '9954ae92fd54eafb37e7dcade9420e6361e37851a33767a989ba3f537f66849c'
const portalForward = readFileSync('supabase/migrations/20261207110100_audit19_qualify_portal_retention_consumers.sql', 'utf8')
const p4Requal = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
const supportDonor = readFileSync('supabase/migrations/20261020180847_audit19_customer_support_consumer_contract.sql', 'utf8')
const helper = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
// PR #1385 (20261213200000/200150) later moves the withdrawal-case writer 9612c55e -> 5078399b. This suite
// pins the 9612c55e body, so that one writer is read from the GEN capture before 20261213200150.
const preWithdrawalCaptureRef = '9fc7e8fad0d10acb78f02aa4e794fd726a932861'
const withdrawalWriter = 'public.gridex_register_contract_withdrawal_case_v1'
// PR #1607 (20261223820000) later changes the billing export queue writer 685a8c35 the same way; the same older
// capture holds the 685a8c35 body this forward registers. Its requalification is a separate later forward, so the
// live contract keeps failing closed until then.
const billingQueueWriter = 'public.gridex_queue_billing_export_run'
// 20261226600000 (R19) later changes the customer merge writer bf466fd9 the same way, and its requalification is also a
// separate later forward; the same older capture holds the bf466fd9 body.
const customerMergeWriter = 'public.gridex_merge_customers_v1'
// The production offset (20270120658001) and the stop for a locked invoice fee (20270120667001) later change four invoice
// writers the same way. The live contract keeps failing closed for them until a separate requalification.
const invoiceWriters = ['gridex_invoice_file_archive.create_file', 'public.gridex_approve_invoice_test_item_v1', 'public.gridex_prepare_mixed_invoice_month_file_v1',
  'public.gridex_issue_nordfin_invoice_numbers_v1']
const olderCapture = new Set([withdrawalWriter, billingQueueWriter, customerMergeWriter, ...invoiceWriters])
// Actual main (after PR #1289, applied in staging and production): 41ae39d2 -> c7b52c76 -> a6cde9c6.
const helperMainHash = '41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'
const helperPre1289Hash = '92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
const helperAfterMainHash = 'c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7'
const helperFinalMainHash = 'a6cde9c6e7a7681fab5745a15625963b6d12b59441d04d8a2bf21d4e31706391'
const action = 'ediel.retention.decision_original_reviewed'
const writer = 'public.ediel_review_decision_evidence_retention_v1'
const writerHash = '9eea7976474ff7e16d1e022787eedce025d0b7a5617237860d82ac6bd502b5c5'

// Exactly the 33 new consumers this forward registers: [signature, body sha256, grantees].
const registered: Array<[string, string, string]> = [
  ['gridex_billing_source.create_price_series_neutral_file_v1(uuid,uuid,uuid,text)', 'b56191b6', 'postgres'],
  ['gridex_invoice_file_archive.create_file(uuid,text,text,uuid,jsonb,text,uuid,timestamp with time zone,text,jsonb)', '3ac57a98', 'postgres'],
  ['gridex_invoice_groups.issue_test_replacement_group_v1(uuid,uuid,uuid,uuid,text,text)', '4304ed22', 'postgres'],
  ['gridex_unattributed_intake.retained_smime_queue_actor_v1(uuid,text,uuid,uuid,text,timestamp with time zone)', '34686ad6', 'postgres'],
  ['public.gridex_admin_webhook_command_v1(uuid,uuid,uuid,uuid,text,text,text)', '35416cba', 'postgres,service_role'],
  ['public.gridex_apply_required_payment_period_v1(uuid,uuid,uuid,text)', 'ed9cc7c6', 'postgres,service_role'],
  ['public.gridex_approve_ediel_restriction_exception_v1(uuid,uuid,uuid,jsonb)', 'c93cce98', 'postgres,service_role'],
  ['public.gridex_approve_invoice_test_item_v1(uuid,uuid,jsonb)', 'a74c5529', 'postgres,service_role'],
  ['public.gridex_create_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid,text)', '57b3b37a', 'postgres,service_role'],
  ['public.gridex_customer_erasure_audit_v1(uuid,uuid,text,uuid,text,jsonb)', 'fd2fc814', 'postgres'],
  ['public.gridex_customer_erasure_plan_v1(uuid,uuid)', '8a54d493', 'postgres'],
  ['public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamp with time zone,date,date)', 'b9d4c6d0', 'postgres,service_role'],
  ['public.gridex_ediel_restriction_case_tg_v1()', 'cca0893d', 'postgres'],
  ['public.gridex_invoice_export_hold_audit_v1(uuid,uuid,text,uuid,text,jsonb)', '38f00998', 'postgres'],
  ['public.gridex_issue_group_full_credit_test_v1(uuid,uuid,uuid,text,uuid)', 'a16605d2', 'postgres,service_role'],
  ['public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)', '5f7ab407', 'postgres,service_role'],
  ['public.gridex_prepare_mixed_invoice_month_file_v1(uuid,text,text,uuid,uuid,jsonb)', '08e97903', 'postgres,service_role'],
  ['public.gridex_queue_billing_export_run(uuid,uuid,uuid)', '685a8c35', 'postgres,service_role'],
  ['public.gridex_reconcile_metering_period_gap_v1(uuid,uuid,uuid,text)', 'd81b8471', 'postgres,service_role'],
  ['public.gridex_reconcile_partner_export_case_v1(uuid,uuid,uuid)', 'db6305b8', 'postgres,service_role'],
  ['public.gridex_reconcile_withdrawal_email_acceptance_v1(uuid,uuid,uuid,uuid,uuid)', '2fc1bd13', 'postgres,service_role'],
  ['public.gridex_record_group_full_credit_finance_decision_v1(uuid,uuid,uuid,text,text,text)', '66315576', 'postgres,service_role'],
  ['public.gridex_record_website_facility_request_v1(uuid,uuid,uuid,uuid,text,jsonb)', '69de9b0c', 'postgres,service_role'],
  ['public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)', '9612c55e', 'postgres,service_role'],
  ['public.gridex_register_ediel_functional_contact_v1(uuid,uuid,text,text)', '9a297979', 'postgres,service_role'],
  ['public.gridex_release_customer_restriction_outbound_holds_v1(uuid,uuid)', '0962023d', 'postgres,service_role'],
  ['public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)', '22f0bcfd', 'postgres,service_role'],
  ['public.gridex_request_group_full_credit_review_v1(uuid,uuid,uuid,text,text,text)', '0e652a12', 'postgres,service_role'],
  ['public.gridex_resolve_legacy_outbound_route_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,uuid,text)', '52622154', 'postgres,service_role'],
  ['public.gridex_retry_supplier_switch_outbound_v1(uuid,uuid,uuid,uuid,text,timestamp with time zone,text,timestamp with time zone)', '1e5d1e2b', 'authenticated,postgres'],
  ['public.gridex_revoke_invoice_due_day_deviation_v1(uuid,uuid,uuid,text)', '994be15e', 'postgres,service_role'],
  ['public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)', '326c6693', 'postgres,service_role'],
  ['public.gridex_submit_portal_move_out_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date,text)', 'f33a43ab', 'postgres,service_role'],
]
// Changed vs an existing pin: held for owner/reviewer, never blessed by this forward.
const held: Array<[string, string, string]> = [
  ['public.gridex_anonymize_customer_v1(uuid,uuid,uuid)', 'e55b976f', 'cb3ea8ba'],
  ['public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)', 'bf466fd9', '76a070a5'],
]

let db: PGlite
function hash(value: string) { return createHash('sha256').update(value).digest('hex') }
const nameOf = (signature: string) => signature.slice(0, signature.indexOf('('))
function definition(sql: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = new RegExp(`^CREATE(?: OR REPLACE)? FUNCTION ${escaped}\\(`, 'im').exec(sql)
  if (!start) throw new Error('Missing actual function: ' + name)
  const rest = sql.slice(start.index)
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(rest)
  if (!delimiter) throw new Error('Missing function delimiter')
  const end = rest.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length)
  if (end < 0) throw new Error('Unterminated function')
  return rest.slice(0, end + delimiter[1].length + 1)
}
function body(sql: string) {
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(sql)
  if (!delimiter) throw new Error('Missing body')
  const start = delimiter.index + delimiter[0].length
  return sql.slice(start, sql.indexOf(delimiter[1] + ';', start))
}
function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw new Error('Missing actual table: ' + name)
  return schema.slice(start, schema.indexOf('\n);', start) + 3)
}
function block(tag: string, sql = forward) {
  const start = sql.indexOf(`DO $${tag}$`)
  if (start < 0) return '' // Missing forward deliberately exposes RED.
  const end = sql.indexOf(`$${tag}$;`, start + tag.length + 5)
  if (end < 0) throw new Error('Unterminated forward block')
  return sql.slice(start, end + tag.length + 3)
}
function section(sql: string, name: string) {
  const start = sql.indexOf(`-- DB05_INSTALL_OWNER_${name}_BEGIN`)
  const end = sql.indexOf(`-- DB05_INSTALL_OWNER_${name}_END`, start)
  return start < 0 || end < 0 ? '' : sql.slice(start, end)
}
function map(source: string, tag: string): Record<string, string> {
  return JSON.parse(source.split('$' + tag + '$')[1]) as Record<string, string>
}
function stripMaps(source: string) {
  return source.replace(/\$contracts\$[\s\S]*?\$contracts\$/, '<HASH_MAP>')
    .replace(/\$signatures\$[\s\S]*?\$signatures\$/, '<SIGNATURE_MAP>')
}
// schema.sql is the CI capture after both forwards (a6cde9c6); start from the reversed 41ae39d2 main helper.
// A later forward (PR #1292, 48d8ee98) is reversed first so this test keeps starting from a6cde9c6.
// After PR #1295 the capture holds 3b85cfa6; reverse its single erasure plan pin to #1292's 9954ae92 first.
const capturedHelper = beforeAudit19PortalForward(beforeAudit19PlanRequal(definition(schema, 'gridex_ediel_retention.audit19_source_contract_v1')))
const mainHelper = beforeAudit19UnregForwards(capturedHelper)
// Superseded pre-#1289 helper: rebuilt by removing #1289's exact five-key append.
const purge = [
  ['public.gridex_purge_customer_derived_data_v1', '455ceaff07a04c55dee5d22149385796bfdd5cf813d3c78793d965bea5a15b79', '(uuid,uuid,text[],boolean)'],
  ['public.gridex_set_customer_data_purge_policy_v1', 'c97200fd6e5acbf4c008083d2d3d0786883c4a6a3f52560021f24c1283dda746', '(uuid,uuid,text,text,integer,text)'],
  ['public.gridex_customer_data_purge_file_outcome_v1', 'ac4a1ebc11ff0c51eef516bbab360dd070040d053af1623bc22a7ed941080cce', '(uuid,uuid,uuid,text,text)'],
  ['public.gridex_set_case_attachment_retention_class_v1', 'ed4463c5af0bf5c3c7f615bddf155c2d2438678f02addc304f3fb5909b185d00', '(uuid,uuid,uuid,text,date,date,text,uuid,text)'],
  ['public.gridex_record_case_attachment_archive_copy_v1', '437d586061652dc94df494f5be24c16d33e26995a8eddaf47b7412ecae1a9ea3', '(uuid,uuid,uuid,text,text)'],
]
function helperPre1289(source: string) {
  const contracts = '","' + purge.map(([n, h]) => `${n}":"${h}`).join('","') + '"}$contracts$'
  const signatures = '","' + purge.map(([n, , a]) => `${n}":"${n}${a}`).join('","') + '"}$signatures$'
  if (!source.includes(contracts) || !source.includes(signatures)) throw new Error('Missing PR #1289 purge keys')
  return source.replace(contracts, () => '"}$contracts$').replace(signatures, () => '"}$signatures$')
}

async function source(signature: string) {
  return (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [signature])).rows[0].prosrc
}
async function profiles() {
  return (await db.query<{ profile: unknown }>(`select to_jsonb(p)-'prosrc' as profile from pg_proc p
    where oid=any($1::regprocedure[]::oid[]) order by oid`, [[helper, ...registered.map(r => r[0])]])).rows
}
async function qualify(selectedAction = action) {
  return (await db.query<{ result: { sourceVersion: string; writerFunction: string; writerBodyHash: string } }>(
    `select ${nameOf(helper)}($1) as result`, [selectedAction])).rows[0].result
}
async function apply(includePostcheck = true) {
  await db.exec(block('audit19_unreg_preflight'))
  const snapshot = /CREATE TEMPORARY TABLE gridex_audit19_unreg_function_scope\b[\s\S]*?;/.exec(forward)
  await db.exec(snapshot?.[0] ?? '')
  await db.exec(block('audit19_unreg_slot'))
  if (includePostcheck) await db.exec(block('audit19_unreg_profiles_preserved'))
}
async function applyRequal(includePostcheck = true) {
  await db.exec(block('audit19_requal_preflight', requal))
  const snapshot = /CREATE TEMPORARY TABLE gridex_audit19_requal_function_scope\b[\s\S]*?;/.exec(requal)
  await db.exec(snapshot?.[0] ?? '')
  await db.exec(block('audit19_requal_slot', requal))
  if (includePostcheck) await db.exec(block('audit19_requal_profiles_preserved', requal))
}
async function rejectedRequal(pattern = /audit19_requal/) {
  const beforeBody = await source(helper)
  await db.exec('savepoint failed_requal')
  let error: { code?: string; message?: string } | undefined
  try { await applyRequal() } catch (caught) {
    error = caught as typeof error
    await db.exec('rollback to savepoint failed_requal')
  }
  await db.exec('release savepoint failed_requal')
  expect(error?.code).toBe('42501')
  expect(error?.message).toMatch(pattern)
  expect(await source(helper)).toBe(beforeBody)
}
async function rejectedApply(pattern = /audit19_unreg/) {
  const before = await profiles()
  const beforeBody = await source(helper)
  await db.exec('savepoint failed_install')
  let error: { code?: string; message?: string } | undefined
  try { await apply() } catch (caught) {
    error = caught as typeof error
    await db.exec('rollback to savepoint failed_install')
  }
  await db.exec('release savepoint failed_install')
  expect(error?.code).toBe('42501')
  expect(error?.message).toMatch(pattern)
  expect(await profiles()).toEqual(before)
  expect(await source(helper)).toBe(beforeBody)
}
async function replaceBody(signature: string, next: (old: string) => string) {
  const old = await source(signature)
  const actual = (await db.query<{ ddl: string }>('select pg_get_functiondef($1::regprocedure) as ddl', [signature])).rows[0].ddl
  await db.exec('set local check_function_bodies=off')
  await db.exec(actual.replace(old, () => next(old)))
}
function planBodyDdl(current: string, next: string) {
  return `create or replace function ${planSignature.replace('(uuid,uuid)', '(p_company_id uuid, p_customer_id uuid)')} returns jsonb language plpgsql stable set search_path = pg_catalog as $plan$${next}$plan$`
}
async function applyPlanForward() {
  await db.exec('set local check_function_bodies=off')
  await db.exec(planBodyDdl('', body(definition(planForward, 'public.gridex_customer_erasure_plan_v1'))))
}
async function applyP4Pin() {
  // P4 20261207100300 swaps only the critical-row trigger pin (a6cde9c6 -> 7075868e); run its slot verbatim.
  const tag = /DO \$(audit19_[a-z0-9_]*slot[a-z0-9_]*)\$/.exec(p4Requal)
  if (!tag) throw new Error('Missing P4 slot')
  await db.exec(block(tag[1], p4Requal))
  expect(hash(await source(helper))).toBe('7075868e336cba380091c97b6ea4765f3d4e18ac744bb15b2181977baf7c0ded')
  await applyPortalPin()
}
async function applyPortalPin() {
  // #1292 20261207110100 appends the five portal keys (7075868e -> 9954ae92); its text edit is applied verbatim
  // (the portal writers themselves are not part of this suite).
  const pin = (name: string) => new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(portalForward)![1].replace(/''/g, "'")
  await replaceBody(helper, old => old.replace(pin('contracts_end'), () => pin('contracts_add')).replace(pin('signatures_end'), () => pin('signatures_add')))
  expect(hash(await source(helper))).toBe(helperPortalHash)
}
async function applyPlanRequal(includePostcheck = true) {
  await db.exec(block('audit19_requal_preflight', planRequal))
  const snapshot = /CREATE TEMPORARY TABLE gridex_audit19_plan_requal_function_scope\b[\s\S]*?;/.exec(planRequal)
  await db.exec(snapshot?.[0] ?? '')
  await db.exec(block('audit19_requal_slot', planRequal))
  if (includePostcheck) await db.exec(block('audit19_requal_profiles_preserved', planRequal))
}
async function rejectedPlanRequal(pattern: RegExp) {
  const beforeBody = await source(helper)
  await db.exec('savepoint failed_plan_requal')
  let error: { code?: string; message?: string } | undefined
  try { await applyPlanRequal() } catch (caught) {
    error = caught as typeof error
    await db.exec('rollback to savepoint failed_plan_requal')
  }
  await db.exec('release savepoint failed_plan_requal')
  expect(error?.code).toBe('42501')
  expect(error?.message).toMatch(pattern)
  expect(await source(helper)).toBe(beforeBody)
}
async function dropHeld() {
  for (const [signature] of held) await db.exec(`drop function ${signature}`)
}

describe('audit19 registers the 33 repo-defined audit_logs writers that were never qualified', () => {
  beforeAll(async () => {
    // The capture may also carry the later P4 pin forward (20261207100300); its exact reversal must reach a6cde9c6.
    expect(hash(body(beforeAudit19P4Forward(capturedHelper)))).toBe(helperFinalMainHash)
    expect(hash(body(mainHelper))).toBe(helperMainHash)
    expect(hash(body(helperPre1289(mainHelper)))).toBe(helperPre1289Hash)
    db = new PGlite()
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create role gridex_ediel_retention_owner nologin noinherit bypassrls;
      create schema gridex_ediel_retention authorization gridex_ediel_retention_owner;
      create schema gridex_billing_source;create schema gridex_invoice_file_archive;
      create schema gridex_invoice_groups;create schema gridex_unattributed_intake;`)
    for (const name of ['public.audit_logs', 'public.customer_cases', 'gridex_ediel_retention.audit19_approvals_v1',
      'gridex_ediel_retention.decision_evidence_policies']) await db.exec(table(name))
    for (const name of ['public.gridex_normalize_audit_context_v1', 'public.gridex_guard_history_truncate_v1',
      'gridex_ediel_retention.audit19_guard_v1', writer]) await db.exec(definition(schema, name))
    await db.exec(mainHelper)
    await db.exec('set check_function_bodies=off')
    const preWithdrawalSchema = execFileSync('git', ['show', `${preWithdrawalCaptureRef}:supabase/schema.sql`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    for (const [signature] of [...registered, ...held]) {
      const name = nameOf(signature)
      await db.exec(definition(olderCapture.has(name) ? preWithdrawalSchema : schema, name))
    }
    // A capture after PR #1295 holds the 7df7038f erasure plan; this suite starts before 20261207200100.
    if (hash(await source(planSignature)).startsWith('7df7038f')) await db.exec(planBodyDdl(await source(planSignature), body(definition(planOriginal, 'public.gridex_customer_erasure_plan_v1'))))
    await db.exec('reset check_function_bodies')
    await db.exec(`alter function ${helper} owner to gridex_ediel_retention_owner;
      revoke all on function ${helper} from public,anon,authenticated,service_role;`)
    for (const [signature, , grantees] of registered) {
      await db.exec(`revoke all on function ${signature} from public,anon,authenticated,service_role`)
      for (const role of grantees.split(',').filter(r => r !== 'postgres')) await db.exec(`grant execute on function ${signature} to ${role}`)
    }
    for (const [signature] of held) await db.exec(`revoke all on function ${signature} from public,anon,authenticated,service_role`)
    await db.exec(`grant execute on function ${held[1][0]} to service_role`)
    for (const name of ['audit19_owner_delete_guard_v1', 'audit_logs_normalize_context_v1', 'audit19_a9_guard_v1']) {
      const trigger = new RegExp(`^CREATE TRIGGER ${name} .*;$`, 'm').exec(schema)
      if (!trigger) throw new Error('Missing actual trigger: ' + name)
      await db.exec(trigger[0])
    }
    const truncate = /^CREATE TRIGGER gridex_history_truncate_guard .* ON public\.audit_logs .*;$/m.exec(schema)
    if (!truncate) throw new Error('Missing actual audit truncate trigger')
    await db.exec(truncate[0])
    for (const [signature, prefix] of [...registered, ...held]) expect(hash(await source(signature))).toMatch(new RegExp('^' + prefix))
  }, 120_000)
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db.close() })

  it('reproduces: the actual main helper rejects the unregistered writers (prod audit19 failure)', async () => {
    await dropHeld()
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('check passes after the forward once the two held consumers are excluded', async () => {
    await apply()
    expect(hash(await source(helper))).toBe(helperAfterMainHash)
    await dropHeld()
    expect(await qualify()).toEqual({ sourceVersion: '7f7d827987896f949f35b9da5801a79fbc1bceb6', writerFunction: writer, writerBodyHash: writerHash })
  })
  it('does not bless the two changed-pin consumers: the check still fails closed on them', async () => {
    await apply()
    const after = await source(helper)
    for (const [signature, actual, pinned] of held) {
      expect(map(after, 'contracts')[nameOf(signature)]).toMatch(new RegExp('^' + pinned))
      expect(after).not.toContain(actual + '"')
    }
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('appends exactly 33 keys; existing values, owned list, writer CASE and sourceVersion persist', async () => {
    const beforeBody = await source(helper)
    await apply()
    const after = await source(helper)
    expect(stripMaps(after)).toBe(stripMaps(beforeBody))
    const before = map(beforeBody, 'contracts'); const next = map(after, 'contracts')
    const added = Object.keys(next).filter(k => !(k in before))
    expect(added).toEqual(registered.map(r => nameOf(r[0])))
    for (const key of Object.keys(before)) expect(next[key]).toBe(before[key])
    const sigs = map(after, 'signatures'); const oldSigs = map(beforeBody, 'signatures')
    for (const key of Object.keys(oldSigs)) expect(sigs[key]).toBe(oldSigs[key])
    for (const [signature, prefix] of registered) {
      expect(sigs[nameOf(signature)]).toBe(signature)
      expect(next[nameOf(signature)]).toMatch(new RegExp('^' + prefix + '[0-9a-f]{56}$'))
    }
  })
  it('chains after PR #1289: accepts the actual 41ae39d2 predecessor and keeps its purge keys', async () => {
    expect(hash(await source(helper))).toBe(helperMainHash)
    await apply()
    const after = await source(helper)
    expect(hash(after)).toBe(helperAfterMainHash)
    for (const [name, h] of purge) expect(map(after, 'contracts')[name]).toBe(h)
  })
  it('rejects the superseded pre-#1289 92049c39 predecessor', async () => {
    await replaceBody(helper, () => body(helperPre1289(mainHelper)))
    expect(hash(await source(helper))).toBe(helperPre1289Hash)
    await rejectedApply(/audit19_unreg_exact_predecessor_helper_required/)
  })
  it('detects tampering with a registered writer after the forward', async () => {
    await apply()
    await dropHeld()
    await expect(qualify()).resolves.toMatchObject({ writerFunction: writer })
    await replaceBody(registered[17][0], old => old + '\n-- tampered\n')
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('still rejects a newly unknown audit consumer', async () => {
    await apply()
    await dropHeld()
    await db.exec(`create function public.fixture_unknown_consumer() returns bigint language sql as $$select count(*) from public.audit_logs$$`)
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('aborts on a writer body that differs from the repo version', async () => {
    await replaceBody(registered[0][0], old => old + '\n-- prod drift\n')
    await rejectedApply(/audit19_unreg_exact_repo_source_owner_acl_header_required/)
  })
  it('aborts on an unknown helper body (no silent rebase)', async () => {
    await replaceBody(helper, old => old + '\n-- unqualified source change\n')
    await rejectedApply(/audit19_unreg_exact_predecessor_helper_required/)
  })
  it('aborts when already applied', async () => {
    await apply()
    await rejectedApply(/audit19_unreg_exact_predecessor_helper_required/)
  })
  const core = registered[29][0]
  const svc = registered[4][0]
  it.each([
    ['writer owner', `alter function ${svc} owner to gridex_ediel_retention_owner`],
    ['writer definer flag', `alter function ${svc} security definer`],
    ['writer search path', `alter function ${svc} set search_path=public`],
    ['writer public execute', `grant execute on function ${svc} to public`],
    ['writer anon execute', `grant execute on function ${core} to anon`],
    ['writer missing service execute', `revoke execute on function ${svc} from service_role`],
    ['writer grant option', `grant execute on function ${svc} to service_role with grant option`],
    ['writer overload', `create function public.gridex_queue_billing_export_run(text) returns jsonb language plpgsql as $$begin return '{}';end$$`],
    ['helper owner', `alter function ${helper} owner to postgres`],
    ['helper definer', `alter function ${helper} security definer`],
  ])('aborts on changed %s', async (_label, mutation) => {
    await db.exec(mutation)
    await rejectedApply()
  })
  it('rolls back the replacement if the post-check fails', async () => {
    const before = await profiles()
    await db.exec('savepoint atomic_install')
    await apply(false)
    expect(hash(await source(helper))).toBe(helperAfterMainHash)
    await db.exec(`grant execute on function ${helper} to authenticated`)
    await expect(db.exec(block('audit19_unreg_profiles_preserved'))).rejects.toMatchObject({ code: '42501' })
    await db.exec('rollback to savepoint atomic_install;release savepoint atomic_install')
    expect(await profiles()).toEqual(before)
    expect(hash(await source(helper))).toBe(helperMainHash)
  })
  it('requalify: after both forwards the audit19 check passes fully with zero unregistered/changed consumers', async () => {
    await apply()
    await applyRequal()
    expect(hash(await source(helper))).toBe(helperFinalMainHash)
    expect(await qualify()).toEqual({ sourceVersion: '7f7d827987896f949f35b9da5801a79fbc1bceb6', writerFunction: writer, writerBodyHash: writerHash })
  })
  it('requalify: changes exactly the two held pins and nothing else', async () => {
    await apply()
    const before = await source(helper)
    await applyRequal()
    const after = await source(helper)
    expect(stripMaps(after)).toBe(stripMaps(before))
    expect(map(after, 'signatures')).toEqual(map(before, 'signatures'))
    const b = map(before, 'contracts'); const a = map(after, 'contracts')
    expect(Object.keys(a)).toEqual(Object.keys(b))
    expect(Object.keys(a).filter(k => a[k] !== b[k])).toEqual(held.map(h => nameOf(h[0])))
    for (const [signature] of held) expect(a[nameOf(signature)]).toBe(hash(await source(signature)))
    for (const [signature, actual] of held) expect(a[nameOf(signature)]).toMatch(new RegExp('^' + actual))
  })
  it('requalify: chains only from the 20261206090000 post-image c7b52c76', async () => {
    await apply()
    expect(hash(await source(helper))).toBe(helperAfterMainHash)
    await applyRequal()
    expect(hash(await source(helper))).toBe(helperFinalMainHash)
  })
  it('requalify: rejects the superseded pre-#1289 post-image 287a09f5', async () => {
    await replaceBody(helper, () => body(helperPre1289(mainHelper)))
    await db.exec(block('audit19_unreg_slot').replace("'41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'", () => `'${helperPre1289Hash}'`)
      .replace("'c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7'", "'287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c'"))
    expect(hash(await source(helper))).toBe('287a09f5a826c0850ea6631ce24b886aba64b013e33a2452f41eb61c0fc3bf0c')
    await rejectedRequal(/audit19_requal_exact_predecessor_helper_required/)
  })
  it('requalify: tampering with a requalified writer is still detected', async () => {
    await apply()
    await applyRequal()
    await replaceBody(held[0][0], old => old + '\n-- tampered\n')
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
  })
  it('requalify: aborts without the 20261206090000 predecessor', async () => {
    await rejectedRequal(/audit19_requal_exact_predecessor_helper_required/)
  })
  it('requalify: aborts when already applied', async () => {
    await apply()
    await applyRequal()
    await rejectedRequal(/audit19_requal_exact_predecessor_helper_required/)
  })
  it.each([
    ['anonymize body', async () => replaceBody(held[0][0], old => old + '\n-- drift\n')],
    ['merge body', async () => replaceBody(held[1][0], old => old + '\n-- drift\n')],
    ['anonymize service execute', async () => db.exec(`grant execute on function ${held[0][0]} to service_role`)],
    ['merge missing service execute', async () => db.exec(`revoke execute on function ${held[1][0]} from service_role`)],
    ['merge invoker', async () => db.exec(`alter function ${held[1][0]} security invoker`)],
    ['anonymize search path', async () => db.exec(`alter function ${held[0][0]} set search_path=public`)],
    ['merge owner', async () => db.exec(`alter function ${held[1][0]} owner to gridex_ediel_retention_owner`)],
  ])('requalify: aborts on changed %s', async (_label, mutate) => {
    await apply()
    await mutate()
    await rejectedRequal(/audit19_requal_exact_repo_source_owner_acl_header_required/)
  })
  it('requalify: rolls back if its post-check fails', async () => {
    await apply()
    const before = await source(helper)
    await db.exec('savepoint atomic_requal')
    await applyRequal(false)
    expect(hash(await source(helper))).toBe(helperFinalMainHash)
    await db.exec(`grant execute on function ${held[0][0]} to authenticated`)
    await expect(db.exec(block('audit19_requal_profiles_preserved', requal))).rejects.toMatchObject({ code: '42501' })
    await db.exec('rollback to savepoint atomic_requal;release savepoint atomic_requal')
    expect(await source(helper)).toBe(before)
  })
  // masterplan-free finding: GDPR-ERASE-PLAN-ATT-01 audit19 follow-up (PR #1295, 20261207200200).
  it('erasure plan requalify: the replaced plan body is detected until 20261207200200 runs', async () => {
    await apply()
    await applyRequal()
    await applyP4Pin()
    await applyPlanForward()
    expect(hash(await source(planSignature))).toBe('7df7038fbed3cc55d92354c95e98d46542b309083b8ed5b627ca91389a89bd04')
    await db.exec('savepoint stale_plan')
    await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    await db.exec('rollback to savepoint stale_plan;release savepoint stale_plan')
    await applyPlanRequal()
    expect(hash(await source(helper))).toBe(helperPlanRequalHash)
    expect(await qualify()).toEqual({ sourceVersion: '7f7d827987896f949f35b9da5801a79fbc1bceb6', writerFunction: writer, writerBodyHash: writerHash })
  })
  it('erasure plan requalify: changes exactly the plan pin and nothing else', async () => {
    await apply()
    await applyRequal()
    await applyP4Pin()
    await applyPlanForward()
    const before = await source(helper)
    await applyPlanRequal()
    const after = await source(helper)
    expect(stripMaps(after)).toBe(stripMaps(before))
    expect(map(after, 'signatures')).toEqual(map(before, 'signatures'))
    const b = map(before, 'contracts'); const a = map(after, 'contracts')
    expect(Object.keys(a)).toEqual(Object.keys(b))
    expect(Object.keys(a).filter(k => a[k] !== b[k])).toEqual([nameOf(planSignature)])
    expect(a[nameOf(planSignature)]).toBe(hash(await source(planSignature)))
  })
  it('erasure plan requalify: aborts on the old plan body, a drifted body, a new grant, or without the a6cde9c6 predecessor', async () => {
    await apply()
    await rejectedPlanRequal(/audit19_requal_exact_predecessor_helper_required|audit19_requal_exact_repo_source_owner_acl_header_required/)
    await applyRequal()
    await applyP4Pin()
    await rejectedPlanRequal(/audit19_requal_exact_repo_source_owner_acl_header_required/)
    await applyPlanForward()
    await db.exec(`grant execute on function ${planSignature} to service_role`)
    await rejectedPlanRequal(/audit19_requal_exact_repo_source_owner_acl_header_required/)
    await db.exec(`revoke execute on function ${planSignature} from service_role`)
    await replaceBody(planSignature, old => old + '\n-- drift\n')
    await rejectedPlanRequal(/audit19_requal_exact_repo_source_owner_acl_header_required/)
  })
  it('erasure plan requalify: aborts when already applied', async () => {
    await apply()
    await applyRequal()
    await applyP4Pin()
    await applyPlanForward()
    await applyPlanRequal()
    await rejectedPlanRequal(/audit19_requal_exact_predecessor_helper_required/)
  })
  it('erasure plan requalify: copies the owner install/restore boundary with only the scope name changed', () => {
    const rename = (sql: string) => sql.replaceAll('gridex_audit19_support_install_scope', 'gridex_audit19_plan_requal_install_scope')
    expect(section(planRequal, 'SCOPE')).not.toBe('')
    expect(section(planRequal, 'SCOPE')).toBe(rename(section(supportDonor, 'SCOPE')))
    expect(section(planRequal, 'RESTORE')).toBe(rename(section(supportDonor, 'RESTORE')))
    expect(planRequal.trim()).toMatch(/^--[\s\S]*\nBEGIN;/)
    expect(planRequal.trim()).toMatch(/COMMIT;$/)
  })
  it('requalify: copies the owner install/restore boundary with only the scope name changed', () => {
    const rename = (sql: string) => sql.replaceAll('gridex_audit19_support_install_scope', 'gridex_audit19_requal_install_scope')
    expect(section(requal, 'SCOPE')).not.toBe('')
    expect(section(requal, 'SCOPE')).toBe(rename(section(supportDonor, 'SCOPE')))
    expect(section(requal, 'RESTORE')).toBe(rename(section(supportDonor, 'RESTORE')))
    expect(requal.trim()).toMatch(/^--[\s\S]*\nBEGIN;/)
    expect(requal.trim()).toMatch(/COMMIT;$/)
  })
  it('copies the support-consumer owner install/restore boundary with only the scope name changed', () => {
    const rename = (sql: string) => sql.replaceAll('gridex_audit19_support_install_scope', 'gridex_audit19_unreg_install_scope')
    expect(section(forward, 'SCOPE')).not.toBe('')
    expect(section(forward, 'SCOPE')).toBe(rename(section(supportDonor, 'SCOPE')))
    expect(section(forward, 'RESTORE')).toBe(rename(section(supportDonor, 'RESTORE')))
    expect(forward.trim()).toMatch(/^--[\s\S]*\nBEGIN;/)
    expect(forward.trim()).toMatch(/COMMIT;$/)
    expect(forward).not.toMatch(/(?:UPDATE|LOCK\s+TABLE)\s+(?:pg_catalog\.)?pg_proc\b/i)
  })
})
