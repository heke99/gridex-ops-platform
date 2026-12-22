// Personalens beslut om en ånger (20261224992000): avtal före leveransstart, levererade avtal, uppgiften och återbetalningen.
// Alla anrop görs som service_role, som i appen.
// Hela schemat körs i PGlite. Leveransens kvitton läggs in som syntetiska rader; bara de innersta
// kontrollerna av rå Ediel-text är ersatta (märkta nedan). Allt annat är databasens egna funktioner:
// leveransunderlaget, spärren för mätvärden, fakturaunderlaget, avtalets statusregler och utlösarna.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = '20261224980000_supply_contract_change.sql'
const WITHDRAWAL = '20261224981000_supply_contract_change_withdrawal.sql'
const SETTLEMENT = '20261224982000_withdrawal_after_supply_start.sql'
const DECISION = '20261224992000_customer_withdrawal_decision.sql'
const PREREQUISITES = ['20261224170000_withdrawal_fourteen_days_early_start.sql', '20261224340000_store_preliminary_reconciliation_pair.sql', '20261224341000_bill_supply_to_market_end.sql',
  '20261224390000_cap_market_end_billing_at_contract_end.sql', '20261224410000_bill_open_ended_contract_to_notice_end.sql', '20261224411000_fixed_term_supply_end_bills_to_agreed_end.sql',
  '20261224550000_contract_offer_window_stockholm_day.sql', '20261224620000_contract_term_single_source.sql',
  '20261224670000_contract_binding_from_supply_start.sql', '20261224872000_withdrawal_information_standard_modules.sql',
  '20261224873000_customer_withdrawal_links_and_late_review.sql', '20261224921000_supplier_termination_complaint_guard.sql', '20261224923000_withdrawal_revokes_contract_poa.sql']
// Krediterna och återbetalningen: avdraget på fakturan och customer_refunds (20261224995100) som de är.
const CREDITS = ['20261224282000_capway_credit_note_deduction_on_next_invoice.sql', '20261224330000_capway_credit_partial_carry_forward.sql', '20261224331000_capway_credit_release_on_cancel.sql',
  '20261224332000_invoice_credit_deduction_amount_to_pay.sql', '20261224380000_credit_note_capped_at_amount_to_pay.sql', '20261224381000_customer_credit_balance_read.sql',
  '20261224641000_invoice_file_credit_deduction.sql', '20261224660000_credit_deduction_all_delivery_paths.sql', '20261224690000_manual_credit_deduction_approval.sql',
  '20261224890300_consolidated_invoice_legal_information.sql', '20261224890400_single_credit_note_preview_and_read.sql', '20261224890500_credit_guards_run_as_owner.sql', '20261224890700_group_invoice_credit_notes.sql']
const SUPPLY_END = ['20261224412000_final_invoice_task_states_last_billing_day.sql', '20261224985950_supply_end_of_withdrawn_contract.sql']
const REFUNDS = '20261224995100_customer_refunds.sql'
const id = (n: number) => `98000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const FACTS = JSON.stringify({ syntaxDecision: 'accepted', applicationDecision: 'accepted', functionalDecision: 'accepted' })
type Json = Record<string, unknown>
const tenant = (base: number) => ({ company: id(base), customer: id(base + 1), site: id(base + 2), meter: id(base + 3), old: id(base + 4), next: id(base + 5),
  period: id(base + 6), z03: id(base + 7), z04: id(base + 8), sw: id(base + 9), price: id(base + 10), nextPrice: id(base + 11), user: id(base + 12),
  version: id(base + 13), nextVersion: id(base + 14), book: id(base + 15), z05: id(base + 16), plan: id(base + 17) })
const A = tenant(0x100), B = tenant(0x200)
type T = typeof A

let db: PGlite
async function rows<R = Json>(sql: string, args: unknown[] = []) {
  try { return (await db.query<R>(sql, args)).rows } catch (error) { if (process.env.SQL_TRACE) console.log((error as { where?: string }).where, sql.slice(0, 200)); throw error }
}
async function insert(table: string, value: Json) {
  const columns = Object.keys(value).map((key) => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function replica(work: () => Promise<void>) {
  await db.exec(`set session_replication_role = replica`)
  await work()
  await db.exec(`set session_replication_role = origin`)
}
/** First day of the month `offset` months from the current Swedish month. */
async function monthStart(offset: number) {
  return (await rows<{ d: string }>(`select ((date_trunc('month', now() at time zone 'Europe/Stockholm') + make_interval(months => $1))::date)::text d`, [offset]))[0].d
}
const midnight = async (day: string) =>
  (await rows<{ t: string }>(`select to_jsonb($1::date::timestamp at time zone 'Europe/Stockholm')#>>'{}' t`, [day]))[0].t

async function service<R = Json>(sql: string, args: unknown[]): Promise<R> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  const result = (await rows<{ r: R }>(sql, args))[0].r
  await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`)
  return result
}
const plan = (t: T, on: string | null = null, origin = 'staff', company = t.company, contract = t.next) =>
  service(`select public.gridex_plan_supply_contract_change_v1($1,$2,$3::date,null,$4,$5) r`, [company, contract, on, origin, origin === 'staff' ? t.user : null])
const apply = (t: T, change: unknown, company = t.company) =>
  service(`select public.gridex_apply_supply_contract_change_v1($1,$2,$3) r`, [company, change, t.user])
const supplies = (t: T) => rows<Json>(`select id, contract_id, customer_contract_id, status, start_date::text, end_date::text, market_start_at, market_end_at, source_process, source_message_id,
  market_state_version::int version from public.customer_supply_periods where company_id = $1 order by start_date`, [t.company])
const contract = async (contractId: string) => (await rows<Json>(`select status, status_reason_code, termination_reason, (ended_at at time zone 'UTC')::date::text ended, actual_start_date::text
  actual_start, lifecycle_stage from public.customer_contracts where id = $1`, [contractId]))[0]
const basis = async (company: string, period: unknown, from: string, to: string) =>
  (await rows<{ b: Json | null }>(`select gridex_received_sources.billing_supply_basis_v1($1,$2,$3,$4) b`, [company, period, from, to]))[0].b
const patchContract = (contractId: string, value: Json) => replica(async () => {
  for (const [key, next] of Object.entries(value)) {
    await db.query(`update public.customer_contracts set "${key}" = (jsonb_populate_record(null::public.customer_contracts, $1::jsonb))."${key}" where id = $2`, [JSON.stringify({ [key]: next }), contractId])
  }
})

let first = '', previous = '', current = '', next = ''

async function seed(t: T) {
  await replica(async () => {
    await insert('auth.users', { id: t.user })
    await insert('public.companies', { id: t.company, name: `Bolag ${t.company.slice(-3)}`, slug: `bolag-${t.company.slice(-3)}`, status: 'active' })
    await insert('public.customers', { id: t.customer, company_id: t.company, customer_type: 'private', status: 'active' })
    await insert('public.customer_sites', { id: t.site, company_id: t.company, customer_id: t.customer, site_name: 'Testanläggning', status: 'active' })
    await insert('public.metering_points', { id: t.meter, company_id: t.company, customer_id: t.customer, site_id: t.site, metering_point_id: `MP-${t.meter.slice(-6)}`, status: 'active' })
    await insert('public.tenant_contract_assignments', { id: t.book, company_id: t.company, contract_product_version_id: id(1) })
    await insert('public.contract_publications', { id: t.version, assignment_id: t.book, channel: 'internal' })
    await insert('public.contract_publications', { id: t.nextVersion, assignment_id: t.book, channel: 'api' })
    for (const [contractId, priceId, versionId, status, startsAt, amount] of [[t.old, t.price, t.version, 'active', first, 50], [t.next, t.nextPrice, t.nextVersion, 'signed', current, 70]] as const) {
      await insert('public.customer_contracts', { id: contractId, company_id: t.company, customer_id: t.customer, site_id: t.site, customer_site_id: t.site, metering_point_id: t.meter,
        status, contract_name: 'Elavtal', contract_type: 'fixed', starts_at: startsAt, energy_direction: 'consumption', signed_at: `${previous}T08:00:00Z`, locked_at: `${previous}T08:00:00Z`,
        actual_start_date: status === 'active' ? first : null, lifecycle_stage: status === 'active' ? 'active' : 'agreement_signed', contract_price_snapshot_id: priceId,
        contract_product_version_id: id(1), contract_publication_version_id: versionId, legal_bundle_version_id: id(3), price_plan_version_id: versionId,
        commercial_snapshot: { test: true }, legal_snapshot: { test: true }, signature_snapshot: { signed: true }, signature_snapshot_sha256: 'a'.repeat(64),
        price_area_used: 'SE3', snapshot_hash: 'b'.repeat(64), customer_contract_reference: `ref-${contractId.slice(-3)}`, auto_renew_enabled: true, auto_renew_term_months: 12, is_distance_agreement: false })
      await insert('public.contract_publication_versions', { id: versionId, contract_publication_id: versionId, version_number: contractId === t.old ? 1 : 2, contract_product_version_id: id(1),
        legal_bundle_version_id: id(3), price_plan_version_id: versionId, customer_type: 'private', channel: 'internal', content_sha256: sha(versionId), energy_direction: 'consumption',
        status: 'published', locked_at: `${first}T00:00:00Z` })
      await insert('public.price_plan_versions', { id: versionId, company_id: t.company, price_plan_id: t.plan, version_number: contractId === t.old ? 1 : 2, version_label: contractId === t.old ? '1' : '2', status: 'active', valid_from: first,
        locked_at: `${first}T00:00:00Z`, content_sha256: sha(versionId) })
      await insert('public.contract_price_snapshots', { id: priceId, company_id: t.company, contract_id: contractId, customer_id: t.customer, price_plan_version_id: versionId, valid_from: startsAt, snapshot_hash: 'f'.repeat(64),
        snapshot_json: { pricing_model: 'fixed', fixed_price_ore_per_kwh: amount } })
    }
    const point = '735999000000000001'
    const wire = { sender: '91100', receiver: '55500', objects: [{ point, li: '1', start: await midnight(first) }] }
    for (const [messageId, direction, code] of [[t.z03, 'outbound', 'Z03'], [t.z04, 'inbound', 'Z04']] as const) {
      const raw = JSON.stringify({ ...wire, code, company: t.company })
      await insert('public.ediel_messages', { id: messageId, company_id: t.company, direction, message_family: 'PRODAT', message_code: code, status: 'acknowledged', environment: 'production',
        raw_payload: raw, immutable_payload_hash: sha(raw), message_standard: 'edifact' })
    }
    const [{ hash, raw }] = await rows<{ hash: string; raw: string }>(`select immutable_payload_hash hash, raw_payload raw from public.ediel_messages where id = $1`, [t.z04])
    const [{ hash: z03Hash }] = await rows<{ hash: string }>(`select immutable_payload_hash hash from public.ediel_messages where id = $1`, [t.z03])
    expect(JSON.parse(raw).code).toBe('Z04')
    await insert('public.supplier_switch_requests', { id: t.sw, company_id: t.company, customer_id: t.customer, site_id: t.site, customer_site_id: t.site, metering_point_id: t.meter, contract_id: t.old, incoming_supplier_name: 'Bolaget',
      status: 'completed', inbound_z04_message_id: t.z04, outbound_z03_message_id: t.z03 })
    await insert('public.customer_supply_periods', { id: t.period, company_id: t.company, customer_id: t.customer, metering_point_id: t.meter, contract_id: t.old, customer_contract_id: t.old, start_date: first,
      actual_start_date: first, source: 'ediel_qualified_source', source_message_id: t.z04, status: 'active', source_process: 'supplier_switch_confirmation', source_switch_request_id: t.sw,
      market_start_at: await midnight(first), market_state_version: 2, metadata: { sourceObject: wire.objects[0] } })
    await db.exec(`set timezone = 'UTC'`)
    const [{ state }] = await rows<{ state: Json }>(`select to_jsonb(p) state from public.customer_supply_periods p where id = $1`, [t.period])
    const [{ protectedHash }] = await rows<{ protectedHash: string }>(`select gridex_received_sources.production_contract_hash_v1(c) "protectedHash" from public.customer_contracts c where id = $1`, [t.old])
    await insert('gridex_received_sources.normal_switch_confirmations', { source_message_id: t.z04, period_id: t.period, company_id: t.company, switch_id: t.sw, original_message_id: t.z03,
      original_payload_hash: z03Hash, contract_id: t.old, protected_contract_hash: protectedHash, source_object: wire.objects[0], legal_context: { legalActorId: id(4), legalEdielId: '55500' },
      market_start_at: await midnight(first), confirmed_period: { ...state, status: 'confirmed_by_grid_owner' }, confirmed_switch: { status: 'accepted', site_id: t.site } })
    await insert('gridex_received_sources.supply_source_transitions', { source_message_id: t.z04, company_id: t.company, payload_hash: hash, source_code: 'Z04', source_objects: wire.objects,
      previous_states: [], resulting_states: [{ ...state, status: 'confirmed_by_grid_owner' }], qualified_switch_ids: [t.sw], actor_user_id: t.user })
    await insert('gridex_received_sources.normal_supply_activations', { period_id: t.period, company_id: t.company, source_message_id: t.z04, actor_user_id: t.user, previous_period: state,
      resulting_period: state, result: {} })
    await insert('gridex_received_sources.validation_assessments', { id: id(parseInt(t.z04.slice(-3), 16) + 0x800), source_message_id: t.z04, company_id: t.company, environment: 'production', source_payload_hash: hash,
      facts_text: FACTS, facts_hash: sha(FACTS) })
  })
}

async function value(t: T, n: number, from: string, to: string, period = t.period) {
  const raw = id(0x5000 + n), normalized = id(0x6000 + n)
  await replica(async () => {
    await insert('public.metering_values', { id: raw, company_id: t.company, customer_id: t.customer, metering_point_id: t.meter, supply_period_id: period, period_start: from, period_end: to, value_kwh: 100,
      billing_status: 'billable', billing_gate_status: 'eligible', source_ediel_message_id: id(5), revision_status: 'current', is_current: true })
    await insert('public.normalized_metering_values', { id: normalized, company_id: t.company, customer_id: t.customer, metering_point_id: t.meter, supply_period_id: period, period_start: from, period_end: to,
      quantity_kwh: 100, source_type: 'ediel', source_metering_value_id: raw, source_message_id: id(5), billing_status: 'billable', billing_gate_status: 'eligible' })
  })
  return { raw, normalized }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`reset search_path; set timezone = 'UTC'`)
  // Driftdata: standardmallarna för ångerinformation.
  await db.exec(`insert into public.legal_templates (module_key, name) select m, m from unnest(array['withdrawal_right', 'withdrawal_form']) m where not exists (select from public.legal_templates t where t.module_key = m);
    insert into public.legal_template_versions (legal_template_id, version_number, title, body, content_sha256, status) select id, 2, 'Gammal', 'Gammal text', module_key, 'published' from public.legal_templates
      where module_key in ('withdrawal_right', 'withdrawal_form')`)
  for (const file of PREREQUISITES) await db.exec(readMigration(file))
  // Driftdata utanför schemafångsten: tabellerna som ändringsloggen följer.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write'
    on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture');
    insert into gridex_ediel_retention.record_class_catalog values ('contract_signature_personal_snapshot', 'customer_contracts', 'ediel.retention.signature', 'redact_contract_signature_personal_snapshot', '{}'),
      ('portal_domain_event_history', 'domain_events', 'ediel.retention.portal_history', 'redact_portal_domain_event_personal', '{}')`)
  // Produktionens index utanför schemafångsten.
  await db.exec(`CREATE UNIQUE INDEX uq_customer_contracts_one_live_per_customer_site ON public.customer_contracts USING btree (customer_id, site_id)
    WHERE ((site_id IS NOT NULL) AND (status = ANY (ARRAY['signed'::text, 'active'::text])))`)
  await db.exec(readMigration(MIGRATION))
  await db.exec(readMigration(WITHDRAWAL))
  await db.exec(readMigration(SETTLEMENT))
  for (const file of CREDITS) await db.exec(readMigration(file))
  if (process.env.WITHOUT_DECISION !== '1') await db.exec(readMigration(DECISION))
  await db.exec(readMigration(REFUNDS))
  for (const file of SUPPLY_END) await db.exec(readMigration(file))
  // Ersatta innersta kontroller: läsning av rå Ediel-text och transportkvitto (oförändrade av migreringen).
  await db.exec(`set check_function_bodies = off;
    create or replace function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as 'select null::void';
    create or replace function gridex_regulated_supply.lock_graph_v1() returns void language sql as 'select null::void';
    create or replace function gridex_received_sources.normal_switch_wire_v1(p_raw text) returns jsonb language sql immutable as 'select p_raw::jsonb';
    set check_function_bodies = on;`)
  for (const [name, body] of [
    ['gridex_bilateral_prodat.recorded_supply_current_v1', 'select true'],
    ['gridex_received_sources.sent_source_is_current_v1', 'select true'],
    ['gridex_received_sources.supply_wire_for_period_receipt_v1', 'select null::jsonb'],
    ['gridex_ediel_inbound_context.require_v1', `select jsonb_build_object('legalActorId','${id(4)}','actorRole','electricity_supplier')`],
    ['gridex_ediel_transport.accepted_source_basis_v1', `select '{"observedAt":"2026-01-01T00:00:00Z"}'::jsonb`],
    ['gridex_billing_source.basis_v1', `select jsonb_build_object('qualified',true,'qualityEstablished',true,'quality',null,'productCode',null)`],
  ]) {
    const [f] = await rows<{ args: string; result: string }>(`select pg_get_function_arguments(oid) args, pg_get_function_result(oid) result from pg_proc where oid::regproc::text = $1 or
      (pronamespace::regnamespace::text || '.' || proname) = $1 limit 1`, [name])
    await db.exec(`create or replace function ${name}(${f.args}) returns ${f.result} language sql as $stub$ ${body} $stub$`)
  }
  first = await monthStart(-14); previous = await monthStart(-1); current = await monthStart(0); next = await monthStart(1)
}, 600_000)
beforeEach(async () => { await db.exec('begin')
  await replica(async () => {
    await insert('public.contract_product_versions', { id: id(1), contract_product_id: id(6), version_number: 1, customer_type: 'private', contract_type: 'fixed', pricing_model: 'fixed',
      content_sha256: 'c'.repeat(64), energy_direction: 'consumption', status: 'approved', locked_at: `${first}T00:00:00Z` })
    await insert('public.legal_bundle_versions', { id: id(3), company_id: A.company, contract_product_version_id: id(1), version_number: 1, legal_mode: 'ops_standard', content_sha256: 'c'.repeat(64),
      status: 'published', locked_at: `${first}T00:00:00Z` })
  })
  await seed(A); await seed(B) }, 60_000)
afterEach(async () => { await db.exec('rollback; reset role; set session_replication_role = origin') })
afterAll(async () => { await db?.close() })


const lastDay = async () => (await rows<{ d: string }>(`select ($1::date + 14)::text d`, [previous]))[0].d
const plus = async (day: string, days: number) => (await rows<{ d: string }>(`select ($1::date + $2::int)::text d`, [day, days]))[0].d
/** The customer's withdrawal of the contract, given `after` days after signing. */
async function register(t: T, contractId: string, after = 5, channel: 'staff' | 'portal' = 'staff') {
  const on = await plus(previous, after), at = `${on}T10:00:00Z`
  const details = { receiptReference: 'ANGER-0A1B2C3D', channel, receivedOn: on, lastWithdrawalDay: await lastDay(), actualSupplyStarted: false, earlyStartRequested: false, deadlineBasis: 'signing_time' }
  return channel === 'staff'
    ? service<Json>(`select public.gridex_register_staff_withdrawal_v1($1,$2,$3,$4,$5,'phone',null,$6,'Lag 2005:59 2 kap. 10 a §') r`, [t.company, t.customer, contractId, t.user, at, JSON.stringify(details)])
    : service<Json>(`select public.gridex_register_portal_withdrawal_v2($1,$2,$3,$4,$5,$6,'Lag 2005:59 2 kap. 10 a §') r`, [t.company, t.customer, contractId, t.user, at, JSON.stringify(details)])
}
const decide = (t: T, contractId: string, decision: string, { company = t.company, reason = 'Prövat mot avtalet' } = {}) =>
  service<Json>(`select public.gridex_decide_customer_withdrawal_v1($1,$2,$3,$4,$5,$6) r`, [company, t.customer, contractId, decision, reason, t.user])
const poa = (t: T, contractId: string) => replica(() => insert('public.powers_of_attorney', { id: id(0x9100), company_id: t.company, customer_id: t.customer, contract_id: contractId, customer_contract_id: contractId,
  status: 'signed', scope: 'supplier_switch', signed_at: `${previous}T08:00:00Z` }))
const poaStatus = async () => (await rows<{ status: string }>(`select status from public.powers_of_attorney where id = $1`, [id(0x9100)]))[0].status
const caseRow = async (t: T) => (await rows<Json>(`select status, metadata->'withdrawalDecision'->>'decision' decision from public.customer_cases where company_id = $1 and case_type = 'withdrawal'`, [t.company]))[0]
const tasks = (t: T, type = 'customer_withdrawal_followup') => rows<Json>(`select id, status from public.customer_operation_tasks where company_id = $1 and task_type = $2`, [t.company, type])
const openRecords = async (t: T) => (await rows(`select id from public.customer_legal_records where company_id = $1 and kind = 'withdrawal_request' and closed_at is null`, [t.company])).length
/** Another contract of the customer has its own site and metering point. */
const switchRequest = (t: T, status: string, contractId: string | null = t.next, n = 0x9200) => replica(async () => {
  const own = contractId === t.next, site = own ? t.site : id(n + 0x100), meter = own ? t.meter : id(n + 0x180)
  if (!own) {
    await insert('public.customer_sites', { id: site, company_id: t.company, customer_id: t.customer, site_name: 'Annan anläggning', status: 'active' })
    await insert('public.metering_points', { id: meter, company_id: t.company, customer_id: t.customer, site_id: site, metering_point_id: `MP-${n}`, status: 'active' })
  }
  await insert('public.supplier_switch_requests', { id: id(n), company_id: t.company, customer_id: t.customer, site_id: site,
  metering_point_id: meter, contract_id: contractId, incoming_supplier_name: 'Bolaget', status, submitted_at: ['submitted', 'accepted'].includes(status) ? `${previous}T09:00:00Z` : null })
})
const switchStatus = async (n = 0x9200) => (await rows<{ status: string }>(`select status from public.supplier_switch_requests where id = $1`, [id(n)]))[0].status
const invoice = (t: T, n: number, contractId: string, amount: number, value: Json = {}) => replica(() => insert('public.customer_invoices', { id: id(n), company_id: t.company, customer_id: t.customer, contract_id: contractId,
  customer_contract_id: contractId, invoice_number: `F-${n}`, invoice_reference: `r-${n}`, partner_invoice_reference: `P-${n}`, amount_ex_vat: amount * 0.8, vat_amount: amount * 0.2, amount_inc_vat: amount, currency: 'SEK', status: 'paid', paid_at: `${previous}T12:00:00Z`,
  created_at: `${previous}T00:00:00Z`, ...value }))
const credit = (t: T, n: number, original: number, amount: number) => insert('gridex_invoice_groups.single_credit_notes', { id: id(n), company_id: t.company, original_invoice_id: id(original), original_invoice_number: `F-${original}`,
  credit_number: `KR-${String(n).padStart(6, '0')}`, mode: 'full', idempotency_key: `key-${String(n).padStart(8, '0')}`, request_sha256: 'b'.repeat(64), reason: 'Ånger', currency: 'SEK', amount_ex_vat: -amount * 0.8, vat_amount: -amount * 0.2,
  amount_inc_vat: -amount, issued_by: t.user, issued_at: `${current}T00:00:00Z` })
const refunds = (t: T) => rows<Json>(`select contract_id, source_type, source_id, amount_inc_vat::text amount, due_on::text due, invoice_ids, credit_note_ids from public.customer_refunds where company_id = $1 order by amount_inc_vat desc`, [t.company])
async function refused(work: () => Promise<unknown>, error: RegExp | string) {
  await db.exec('savepoint refused')
  await expect(work()).rejects.toThrow(error)
  await db.exec(`rollback to refused; reset role; select set_config('request.jwt.claims', '', false)`)
}

describe('ånger före leveransstart', { timeout: 60_000 }, () => {
  it.each([
    ['inget byte', null, null, true], ['köat byte', 'queued', 'cancelled_before_start', true], ['avbrutet byte', 'cancelled_before_start', 'cancelled_before_start', true],
    ['skickat byte', 'submitted', 'cancellation_requested', true], ['ingen mätpunkt', null, null, false],
  ])('%s: ångern registreras och gäller, bytet stoppas, avtalet avslutas och fullmakten återkallas', async (_name, before, after, metered) => {
    if (!metered) await patchContract(A.next, { metering_point_id: null })
    await poa(A, A.next)
    if (before) await switchRequest(A, before)
    await switchRequest(A, 'queued', A.old, 0x9201)
    await switchRequest(B, 'queued', B.next, 0x9202)
    expect(await register(A, A.next)).toMatchObject({ existing: false })
    expect(await decide(A, A.next, 'valid')).toMatchObject({ status: 'decided', existing: false, message: expect.stringMatching(/Avtalet är avslutat och fullmakten är återkallad/) })
    expect(await contract(A.next)).toMatchObject({ status: 'cancelled', termination_reason: 'customer_withdrawal' })
    expect(await poaStatus()).toBe('revoked')
    if (after) expect(await switchStatus()).toBe(after)
    // Kundens andra avtal och det andra bolaget är orörda.
    expect([await switchStatus(0x9201), await switchStatus(0x9202)]).toEqual(['queued', 'queued'])
    expect((await contract(A.old)).status).toBe('active')
    expect(await caseRow(A)).toEqual({ status: 'resolved', decision: 'valid' })
    expect((await tasks(A)).map((row) => row.status)).toEqual(['done'])
    expect(await openRecords(A)).toBe(0)
    expect(await decide(A, A.next, 'valid')).toMatchObject({ existing: true })
    expect(await decide(A, A.next, 'invalid')).toMatchObject({ status: 'refused', message: expect.stringMatching(/redan avslutat/) })
    expect(await refunds(A)).toEqual([])
  })
})

describe('sen ånger via portalen prövas', { timeout: 60_000 }, () => {
  const done = (t: T, status = 'done') => rows(`update public.customer_operation_tasks set status = $2 where company_id = $1 and task_type = 'customer_withdrawal_followup' returning status`, [t.company, status])

  it('uppgiften och ärendet kan inte stängas utan beslut; fullmakten lever tills ångern gäller', async () => {
    await poa(A, A.next)
    expect(await register(A, A.next, 20, 'portal')).toMatchObject({ existing: false })
    expect(await poaStatus()).toBe('signed')
    for (const status of ['done', 'cancelled']) await refused(() => done(A, status), 'withdrawal_followup_requires_decision')
    await refused(() => rows(`update public.customer_operation_tasks set metadata = '{}' where company_id = $1`, [A.company]), 'withdrawal_followup_requires_decision')
    await refused(() => rows(`update public.customer_cases set status = 'closed' where company_id = $1`, [A.company]), 'withdrawal_case_requires_decision')
    expect(await done(A, 'blocked')).toHaveLength(1)
    await decide(A, A.next, 'valid')
    expect(await poaStatus()).toBe('revoked')
    expect(await caseRow(A)).toEqual({ status: 'resolved', decision: 'valid' })
    expect((await tasks(A))[0].status).toBe('done')
  })

  it('gäller inte: avtalet och fullmakten är kvar, och ett senare ändrat beslut loggas', async () => {
    await poa(A, A.next)
    await switchRequest(A, 'queued')
    await register(A, A.next, 20, 'portal')
    expect(await decide(A, A.next, 'invalid', { reason: 'Kunden fick informationen den 1:a' })).toMatchObject({ status: 'decided', changed: false, message: expect.stringMatching(/Avtalet fortsätter/) })
    expect([(await contract(A.next)).status, await poaStatus(), await switchStatus(), (await tasks(A))[0].status, await openRecords(A)]).toEqual(['signed', 'signed', 'queued', 'done', 0])
    expect(await decide(A, A.next, 'valid', { reason: 'Informationen saknades' })).toMatchObject({ status: 'decided', changed: true })
    expect([(await contract(A.next)).status, await poaStatus(), await switchStatus()]).toEqual(['cancelled', 'revoked', 'cancelled_before_start'])
    expect(await rows(`select action, old_values->'withdrawalDecision'->>'decision' before, metadata->>'reason' reason from public.audit_logs where company_id = $1 and action like 'customer_withdrawal_deci%' order by action desc`, [A.company])).toEqual([
      { action: 'customer_withdrawal_decision_changed', before: 'invalid', reason: 'Informationen saknades' }, { action: 'customer_withdrawal_decided', before: null, reason: 'Kunden fick informationen den 1:a' }])
  })

  it('ett avtal som redan har avslutats på annat sätt kan prövas, och kundens avslut stoppas inte av uppgiften', async () => {
    await register(A, A.next, 20, 'portal')
    await replica(async () => { await db.query(`update public.customers set status = 'moved' where id = $1`, [A.customer]) })
    await patchContract(A.next, { status: 'terminated' })
    expect(await done(A, 'cancelled')).toHaveLength(1)
    expect(await decide(A, A.next, 'valid')).toMatchObject({ status: 'decided' })
    expect([(await contract(A.next)).status, (await caseRow(A)).decision]).toEqual(['terminated', 'valid'])
  })

  it('kräver skäl, rätt bolag och ett ärende, och nås bara av servern', async () => {
    await register(A, A.next, 20, 'portal')
    await refused(() => decide(A, A.next, 'valid', { reason: ' ' }), 'customer_withdrawal_decision_invalid')
    await refused(() => decide(A, A.next, 'kanske'), 'customer_withdrawal_decision_invalid')
    await refused(() => decide(A, A.next, 'valid', { company: B.company }), 'customer_withdrawal_not_found')
    await refused(() => decide(A, A.old, 'valid'), 'customer_withdrawal_not_found')
    expect((await contract(A.next)).status).toBe('signed')
    expect(await rows(`select r, has_function_privilege(r, 'public.gridex_decide_customer_withdrawal_v1(uuid,uuid,uuid,text,text,uuid)', 'execute') ok from unnest(array['anon','authenticated','service_role']) r`))
      .toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
  })
})

describe('ånger av ett levererat avtal', { timeout: 60_000 }, () => {
  const settle = (decision: string) => service<Json>(`select public.gridex_decide_withdrawal_settlement_v1($1,$2,$3,$4,'Prövat mot bevisen',$5) r`, [A.company, A.customer, A.old, decision, A.user])
  const settlement = async () => (await rows<{ status: string }>(`select status from public.customer_withdrawal_settlements where company_id = $1`, [A.company]))[0]?.status

  it('gäller: fullmakten återkallas, avtalet makuleras inte före ersättningen och leveransen följs upp', async () => {
    await poa(A, A.old)
    await register(A, A.old, 20, 'portal')
    expect(await decide(A, A.old, 'valid')).toMatchObject({ status: 'decided', message: expect.stringMatching(/ersättningen.*avsluta leveransen/) })
    expect([await poaStatus(), (await contract(A.old)).status, await settlement(), await openRecords(A)]).toEqual(['revoked', 'active', 'open', 1])
    expect((await tasks(A, 'withdrawal_supply_end')).map((row) => row.status)).toEqual(['open'])
    expect(await settle('none')).toMatchObject({ status: 'decided' })
    expect(await decide(A, A.old, 'invalid')).toMatchObject({ status: 'refused' })
  })

  it('gäller inte: ersättningsfrågan stängs, och ett ändrat beslut öppnar den igen', async () => {
    await register(A, A.old, 20, 'portal')
    expect(await decide(A, A.old, 'invalid')).toMatchObject({ status: 'decided' })
    expect([await settlement(), (await caseRow(A)).decision, (await tasks(A, 'withdrawal_settlement'))[0].status]).toEqual(['released', 'invalid', 'done'])
    expect(await basis(A.company, A.period, await midnight(previous), await midnight(current))).toMatchObject({ qualified: true })
    expect(await decide(A, A.old, 'valid')).toMatchObject({ status: 'decided', changed: true })
    expect([await settlement(), await openRecords(A)]).toEqual(['open', 1])
    expect(await basis(A.company, A.period, await midnight(previous), await midnight(current))).toBeNull()
  })

  it.each([['none', 'valid'], ['released', 'invalid']])('beslutet %s om ersättningen avgör ångern', async (decision, expected) => {
    await register(A, A.old)
    expect(await settle(decision)).toMatchObject({ status: 'decided' })
    expect(await caseRow(A)).toEqual({ status: 'resolved', decision: expected })
    expect((await tasks(A))[0].status).toBe('done')
  })

  /** Leveransen upphör. Bara utlösaren för leveransslutet körs; tidigare kvitton på slutet hör till andra prov. */
  const endSupply = async () => {
    await db.exec(`alter table public.customer_supply_periods enable always trigger trg_supply_end_followup`)
    await replica(async () => {
      await db.query(`update public.customer_contracts set binding_months = 24 where id = $1`, [A.old])
      await db.query(`update public.customer_supply_periods set status = 'ended', end_date = $2::date where id = $1`, [A.period, current])
    })
    return (await rows<{ task_type: string; description: string }>(`select task_type, description from public.customer_operation_tasks where company_id = $1 and customer_id = $2
      and status in ('open', 'in_progress', 'blocked') and task_type in ('break_fee_review', 'final_invoice_pending', 'withdrawal_supply_end') order by task_type`, [A.company, A.customer]))
  }

  it('leveransslut utan ånger: brytavgiften bedöms och perioden slutfaktureras, som förut', async () => {
    const open = await endSupply()
    expect(open.map((row) => row.task_type)).toEqual(['break_fee_review', 'final_invoice_pending'])
    expect(open[1].description).not.toContain('ångrat')
  })

  it('leveransslut efter en ånger som gäller: ingen brytavgift, och leveransen är avslutad', async () => {
    await register(A, A.old)
    await decide(A, A.old, 'valid')
    const [final, ...rest] = await endSupply()
    expect(rest).toEqual([])
    const day = await plus(previous, 5), before = await plus(previous, 4)
    expect(final).toMatchObject({ task_type: 'final_invoice_pending', description: expect.stringContaining(`Besluta först om ersättningen, under Ånger på avtalet. Fakturera högst elen till och med ${before}`) })
    expect(final.description).toContain(`Elen från och med ${day} faktureras inte.`)
  })

  it('leveransslut när kunden inte ska betala något: ingen slutfaktura begärs', async () => {
    await register(A, A.old)
    await settle('none')
    expect(await endSupply()).toEqual([])
  })

  it.each([['valid', []], ['invalid', ['break_fee_review']]])('beslutet %s efter leveransslutet avgör om brytavgiften ska bedömas', async (decision, left) => {
    await register(A, A.old)
    expect((await endSupply()).map((row) => row.task_type)).toContain('break_fee_review')
    await decide(A, A.old, decision)
    expect((await tasks(A, 'break_fee_review')).filter((row) => row.status === 'open').map(() => 'break_fee_review')).toEqual(left)
  })

  it('betalda fakturor återbetalas när ersättningen är beslutad, senast 14 dagar efter ångern', async () => {
    await register(A, A.old)
    await invoice(A, 0x9301, A.old, 500)
    await invoice(B, 0x9302, B.old, 700)
    await decide(A, A.old, 'valid')
    expect(await refunds(A)).toEqual([])
    await settle('none')
    expect(await refunds(A)).toEqual([{ contract_id: A.old, source_type: 'withdrawal', source_id: A.old, amount: '500.00', due: await plus(previous, 19), invoice_ids: [id(0x9301)], credit_note_ids: [] }])
    expect(await refunds(B)).toEqual([])
  })
})

describe('återbetalning', { timeout: 60_000 }, () => {
  it('räknar det kunden har betalat, aldrig kredit som redan har dragits av på ett annat avtals faktura', async () => {
    await register(A, A.next)
    await invoice(A, 0x9301, A.next, 500, { status: 'credited' })
    await invoice(A, 0x9302, A.next, 400, { credit_deducted_inc_vat: 100, amount_to_pay_inc_vat: 300 })
    await invoice(A, 0x9303, A.next, 999, { status: 'sent', paid_at: null })
    await invoice(A, 0x9304, A.old, 888)
    await replica(async () => {
      await credit(A, 0x9401, 0x9301, 500)
      await insert('gridex_invoice_groups.single_credit_allocations', { id: id(0x9501), company_id: A.company, credit_note_id: id(0x9401), original_invoice_id: id(0x9301), vat_rate: 0.25, row_reference: 'KR-000001-1', target_invoice_id: id(0x9302),
        target_item_id: id(0x9302), dispatch_entry_id: id(0x9302), amount_ex_vat: -80, vat_amount: -20, amount_inc_vat: -100, allocated_at: `${current}T00:00:00Z` })
      await insert('gridex_invoice_groups.single_credit_allocations', { id: id(0x9502), company_id: A.company, credit_note_id: id(0x9401), original_invoice_id: id(0x9301), vat_rate: 0.25, row_reference: 'KR-000001-2', target_invoice_id: id(0x9304),
        target_item_id: id(0x9304), dispatch_entry_id: id(0x9304), amount_ex_vat: -40, vat_amount: -10, amount_inc_vat: -50, allocated_at: `${current}T00:00:00Z` })
    })
    expect(await decide(A, A.next, 'valid')).toMatchObject({ message: expect.stringMatching(/betala tillbaka 750,00 kr senast/) })
    expect(await refunds(A)).toMatchObject([{ amount: '750.00', invoice_ids: [id(0x9301), id(0x9302)], credit_note_ids: [] }])
  })

  it('ett avtal som kundkortet redan har avslutat vid registreringen får också sin återbetalning', async () => {
    await register(A, A.next)
    await patchContract(A.next, { status: 'cancelled', termination_reason: 'customer_withdrawal' })
    await invoice(A, 0x9301, A.next, 500)
    expect(await decide(A, A.next, 'valid')).toMatchObject({ status: 'decided' })
    expect(await refunds(A)).toMatchObject([{ amount: '500.00', source_id: A.next }])
    expect((await caseRow(A)).status).toBe('resolved')
  })

  it('en faktura som betalas efter beslutet får en egen återbetalning, en gång', async () => {
    await register(A, A.next)
    await invoice(A, 0x9301, A.next, 500)
    await invoice(A, 0x9302, A.next, 200, { status: 'sent', paid_at: null })
    await decide(A, A.next, 'valid')
    for (let n = 0; n < 2; n += 1) {
      await db.exec(`alter table public.customer_invoices disable trigger user; alter table public.customer_invoices enable trigger customer_invoices_refund_withdrawn_v1`)
      await db.query(`update public.customer_invoices set status = 'paid', paid_at = now() where id = $1`, [id(0x9302)])
      await db.exec(`alter table public.customer_invoices enable trigger user`)
    }
    expect(await refunds(A)).toMatchObject([{ source_id: A.next, amount: '500.00' }, { source_id: id(0x9302), amount: '200.00' }])
  })

  it('kan beloppet inte räknas ut krediteras fakturan först, och kreditnotan betalas ut', async () => {
    await register(A, A.next)
    await invoice(A, 0x9301, A.next, 500)
    await replica(() => insert('gridex_invoice_groups.sources', { company_id: A.company, invoice_id: id(0x9301), billing_underlay_id: id(0x9601), snapshot: { contractId: A.old } }))
    await decide(A, A.next, 'valid')
    expect(await refunds(A)).toEqual([])
    expect(await rows(`select status, title, (due_at at time zone 'Europe/Stockholm')::date::text due from public.customer_operation_tasks where company_id = $1 and task_type = 'invoice_correction_manual'`, [A.company]))
      .toEqual([{ status: 'open', title: `Kreditera efter ånger: faktura F-${0x9301}`, due: await plus(previous, 20) }])
    await db.exec(`alter table gridex_invoice_groups.single_credit_notes disable trigger user; alter table gridex_invoice_groups.single_credit_notes enable trigger single_credit_notes_refund_withdrawn_v1`)
    await credit(A, 0x9401, 0x9301, 100)
    await db.exec(`set constraints all immediate; alter table gridex_invoice_groups.single_credit_notes enable trigger user`)
    expect(await refunds(A)).toMatchObject([{ source_type: 'withdrawal', source_id: id(0x9401), contract_id: A.next, amount: '100.00', invoice_ids: [id(0x9301)] }])
  })
})
