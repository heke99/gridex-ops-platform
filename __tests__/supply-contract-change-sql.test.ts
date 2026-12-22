// N7: ett nytt signerat avtal tar över en pågående leverans hos samma bolag (20261222980000).
// Hela schemat körs i PGlite. Leveransens kvitton läggs in som syntetiska rader; bara de innersta
// kontrollerna av rå Ediel-text är ersatta (märkta nedan). Allt annat är databasens egna funktioner:
// leveransunderlaget, spärren för mätvärden, fakturaunderlaget, avtalets statusregler och utlösarna.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = '20261222980000_supply_contract_change.sql'
const WITHDRAWAL = '20261222981000_supply_contract_change_withdrawal.sql'
const PREREQUISITES = ['20261222170000_withdrawal_fourteen_days_early_start.sql', '20261222340000_store_preliminary_reconciliation_pair.sql', '20261222341000_bill_supply_to_market_end.sql',
  '20261222390000_cap_market_end_billing_at_contract_end.sql', '20261222410000_bill_open_ended_contract_to_notice_end.sql', '20261222411000_fixed_term_supply_end_bills_to_agreed_end.sql',
  '20261222550000_contract_offer_window_stockholm_day.sql', '20261222620000_contract_term_single_source.sql',
  '20261222670000_contract_binding_from_supply_start.sql', '20261222921000_supplier_termination_complaint_guard.sql']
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
  try { return (await db.query<R>(sql, args)).rows } catch (error) { console.log((error as { where?: string }).where, sql.slice(0, 200)); throw error }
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
    await insert('public.metering_points', { id: t.meter, company_id: t.company, customer_id: t.customer, site_id: t.site, status: 'active' })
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
    await insert('public.supplier_switch_requests', { id: t.sw, company_id: t.company, customer_id: t.customer, site_id: t.site, customer_site_id: t.site, metering_point_id: t.meter, contract_id: t.old,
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

describe('N7: nytt avtal på en pågående leverans', { timeout: 60_000 }, () => {
  it('byter avtal vid månadsskiftet utan avbrott, och båda delarna har kvar leveransens underlag', async () => {
    const change = await midnight(current)
    const before = await basis(A.company, A.period, await midnight(previous), change)
    expect(before?.qualified).toBe(true)
    const result = await plan(A, current)
    expect(result).toMatchObject({ status: 'applied', effectiveOn: current })
    const [closed, open] = await supplies(A)
    expect(closed).toMatchObject({ contract_id: A.old, customer_contract_id: A.old, status: 'ended', start_date: first, source_process: 'contract_change' })
    // Den pågående raden behåller id, källor och version, så ett senare leveransslut träffar rätt rad.
    expect(open).toMatchObject({ id: A.period, contract_id: A.next, customer_contract_id: A.next, status: 'active', start_date: current, end_date: null, source_message_id: A.z04, version: 2 })
    // Inga luckor eller överlapp.
    expect(closed.market_end_at).toEqual(open.market_start_at)
    expect((open.market_start_at as Date).toISOString()).toBe(new Date(change).toISOString())
    expect(await contract(A.old)).toMatchObject({ status: 'terminated', status_reason_code: 'contract_change', termination_reason: 'other', ended: closed.end_date })
    expect(await contract(A.next)).toMatchObject({ status: 'active', lifecycle_stage: 'active', actual_start: current })
    expect(await basis(A.company, closed.id, await midnight(previous), change)).toMatchObject({ qualified: true, activated: true, periodId: closed.id, contractChangeId: result.changeId })
    expect(await basis(A.company, A.period, change, await midnight(next))).toMatchObject({ qualified: true, activated: true, periodId: A.period })
    // Redan bundna fakturaunderlag prövas mot exakt samma underlag som före bytet.
    expect(await basis(A.company, A.period, await midnight(previous), change)).toEqual(before)
    // Den avslutade delen täcker inget efter bytet.
    expect(await basis(A.company, closed.id, change, await midnight(next))).toBeNull()
    // Bolag B är orört.
    expect(await supplies(B)).toHaveLength(1)
    // Varken marknadsmeddelande, slutfaktura eller brytavgift.
    expect(await rows(`select id from public.ediel_messages where company_id = $1 and id not in ($2,$3)`, [A.company, A.z03, A.z04])).toEqual([])
    expect(await rows(`select task_type from public.customer_operation_tasks where company_id = $1`, [A.company])).toEqual([])
    expect(await rows(`select action from public.audit_logs where company_id = $1 and action like 'supply_contract_change%' order by action`, [A.company]))
      .toEqual([{ action: 'supply_contract_change_planned' }, { action: 'supply_contract_changed' }])
    expect(await rows(`select event_type from public.customer_contract_events where company_id = $1 order by event_type`, [A.company])).toEqual([{ event_type: 'activated' }, { event_type: 'terminated' }])
  })

  it('är idempotent: samma begäran igen ger samma byte och inga nya rader', async () => {
    const one = await plan(A, current), two = await plan(A, current), three = await apply(A, one.changeId)
    expect(two).toMatchObject({ status: 'applied', changeId: one.changeId, existing: true })
    expect(three).toMatchObject({ status: 'applied', changeId: one.changeId, existing: true })
    expect(await supplies(A)).toHaveLength(2)
    await expect(db.query(`update public.customer_supply_contract_changes set effective_on = $1 where id = $2`, [next, one.changeId])).rejects.toThrow('supply_contract_change_final')
  })

  it('är bolagsbundet och bara för tjänsten', async () => {
    await db.exec('savepoint x')
    await expect(plan(A, current, 'staff', B.company)).rejects.toThrow('supply_contract_change_contract_not_found')
    await db.exec('rollback to x; reset role')
    const planned = await plan(A, next)
    await expect(apply(A, planned.changeId, B.company)).rejects.toThrow('supply_contract_change_not_found')
    await db.exec('rollback to x; reset role')
    for (const role of ['anon', 'authenticated']) for (const fn of ['gridex_plan_supply_contract_change_v1', 'gridex_apply_supply_contract_change_v1', 'gridex_cancel_supply_contract_change_v1']) {
      expect((await rows<{ ok: boolean }>(`select has_function_privilege($1, p.oid, 'execute') ok from pg_proc p where proname = $2`, [role, fn]))).toEqual([{ ok: false }])
    }
    expect(await rows(`select has_table_privilege('anon', c.oid, 'select') anon, has_table_privilege('authenticated', c.oid, 'select') auth, has_table_privilege('service_role', c.oid, 'update') service,
      relrowsecurity rls from pg_class c where relname = 'customer_supply_contract_changes'`)).toEqual([{ anon: false, auth: false, service: false, rls: true }])
  })

  it('föreslår nästa månadsskifte i stället för ett byte mitt i månaden', async () => {
    const result = await plan(A, next.slice(0, 8) + '15')
    expect(result).toMatchObject({ status: 'refused', code: 'not_month_start', earliestOn: await monthStart(2) })
    expect(result.message).toMatch(/den första i en månad/)
    expect(await supplies(A)).toHaveLength(1)
  })

  it('väntar på bytesdagen, och dagar efter den faktureras inte enligt det gamla avtalet under tiden', async () => {
    const planned = await plan(A, next)
    expect(planned).toMatchObject({ status: 'planned', code: 'not_due', effectiveOn: next })
    expect(await supplies(A)).toHaveLength(1)
    expect((await contract(A.old)).status).toBe('active')
    expect((await basis(A.company, A.period, await midnight(current), await midnight(next)))?.qualified).toBe(true)
    expect(await basis(A.company, A.period, await midnight(next), await midnight(await monthStart(2)))).toBeNull()
    // Stoppas bytet för granskning väntar dagarna fortfarande, tills personalen beslutar.
    await db.query(`update public.customer_supply_contract_changes set status = 'needs_review' where id = $1`, [planned.changeId])
    expect(await basis(A.company, A.period, await midnight(next), await midnight(await monthStart(2)))).toBeNull()
    expect(await service(`select public.gridex_cancel_supply_contract_change_v1($1,$2,'Kunden ändrade sig',$3) r`, [A.company, planned.changeId, A.user])).toMatchObject({ status: 'cancelled' })
    expect((await basis(A.company, A.period, await midnight(next), await midnight(await monthStart(2))))?.qualified).toBe(true)
  })

  it('respekterar ångerfristen: 14 dagar för konsument, om kunden inte har bett om tidigare start', async () => {
    const [{ signed, deadline }] = await rows<{ signed: string; deadline: string }>(`select (now())::text signed, ((((now() at time zone 'Europe/Stockholm')::date + 15)::timestamp at time zone 'Europe/Stockholm')
      - interval '1 microsecond')::text deadline`)
    await patchContract(A.next, { signed_at: signed.replace(' ', 'T'), withdrawal_deadline_at: deadline.replace(' ', 'T'), is_distance_agreement: true, metadata: { signature_request_id: id(77) } })
    const [{ free }] = await rows<{ free: string }>(`select gridex_billing_source.next_month_start_v1((now() at time zone 'Europe/Stockholm')::date + 15)::text free`)
    const waiting = await plan(A)
    expect(waiting).toMatchObject({ status: 'planned', effectiveOn: free })
    await service(`select public.gridex_cancel_supply_contract_change_v1($1,$2,'prov',$3) r`, [A.company, waiting.changeId, A.user])
    await replica(() => insert('public.customer_contract_evidence', { company_id: A.company, customer_contract_id: A.next, evidence_type: 'signing_early_start_choice_v1',
      evidence_snapshot: { requested: true, signature_request_id: id(77) }, evidence_sha256: 'e'.repeat(64), captured_at: `${previous}T00:00:00Z` }))
    const [{ soon }] = await rows<{ soon: string }>(`select gridex_billing_source.next_month_start_v1((now() at time zone 'Europe/Stockholm')::date)::text soon`)
    const early = await plan(A)
    expect(early.effectiveOn).toBe(soon)
  })

  it('en ångrad beställning stoppar bytet och det gamla avtalet fortsätter', async () => {
    const planned = await plan(A, next)
    await patchContract(A.next, { withdrawal_requested_at: `${current}T09:00:00Z` })
    await replica(async () => { await db.query(`update public.customer_supply_contract_changes set effective_on = $1 where id = $2`, [current, planned.changeId]) })
    expect(await apply(A, planned.changeId)).toMatchObject({ status: 'cancelled', code: 'new_contract_withdrawn' })
    expect(await supplies(A)).toMatchObject([{ id: A.period, contract_id: A.old }])
  })

  it('respekterar det gamla avtalets bindning', async () => {
    await patchContract(A.old, { binding_months: 24 })
    const [{ free }] = await rows<{ free: string }>(`select ($1::date + interval '24 months')::date::text free`, [first])
    expect(await plan(A, current)).toMatchObject({ status: 'refused', code: 'old_contract_bound', earliestOn: free })
    expect((await contract(A.old)).status).toBe('active')
  })

  it.each([
    ['annan mätpunkt', { metering_point_id: B.meter }, 'new_contract_scope'],
    ['annan kund', { customer_id: B.customer }, 'supply_not_found'],
    ['inte signerat', { status: 'pending_signature' }, 'new_contract_not_signed'],
    ['utan startdatum', { starts_at: null }, 'new_contract_start_missing'],
  ])('nekar ett nytt avtal: %s', async (_name, patch, code) => {
    await patchContract(A.next, patch)
    const result = await plan(A, current)
    expect(result.status).toBe('refused')
    expect([code, 'supply_not_found']).toContain(result.code)
    expect(await supplies(A)).toHaveLength(1)
  })

  it('rör aldrig fakturerade eller låsta månader', async () => {
    await replica(() => insert('public.billing_period_locks', { company_id: A.company, billing_year: Number(current.slice(0, 4)), billing_month: Number(current.slice(5, 7)), status: 'locked' }))
    expect(await plan(A, current)).toMatchObject({ status: 'refused', code: 'already_billed', earliestOn: next })
    expect(await supplies(A)).toHaveLength(1)
  })

  it('mätvärden hamnar på rätt del och kan faktureras med rätt avtal där, men inte med det andra', async () => {
    const change = await midnight(current)
    const inPrevious = await value(A, 1, await midnight(previous), change)
    const result = await plan(A, current)
    const [stored] = await rows(`select supply_period_id, billing_status, billing_gate_status from public.normalized_metering_values where id = $1`, [inPrevious.normalized])
    expect(stored).toEqual({ supply_period_id: result.closedPeriodId, billing_status: 'pending_match', billing_gate_status: 'pending_match' })
    const gate = (v: { raw: string; normalized: string }, period: unknown) => service(`select public.gridex_set_metering_billing_gate($1,$2,$3,$4::jsonb) r`, [A.company, v.raw, v.normalized,
      JSON.stringify({ supply_period_id: period, customer_id: A.customer, source_message_id: id(5), billing_status: 'billable', billing_gate_status: 'eligible' })])
    await db.exec('savepoint g')
    await expect(gate(inPrevious, A.period)).rejects.toThrow('billing_gate_supply_contract_scope_mismatch')
    await db.exec('rollback to g; reset role')
    expect(await gate(inPrevious, result.closedPeriodId)).toMatchObject({ status: 'billable' })
    const inCurrent = await value(A, 2, change, (await rows<{ t: string }>(`select to_jsonb($1::timestamptz + interval '1 hour')#>>'{}' t`, [change]))[0].t, A.period)
    expect(await gate(inCurrent, A.period)).toMatchObject({ status: 'billable' })
    await db.exec('savepoint h')
    await expect(gate(inCurrent, result.closedPeriodId)).rejects.toThrow(/billing_gate/)
    await db.exec('rollback to h; reset role')
  })

  it('nätägarens senare leveransslut avslutar rätt rad och både gamla och nya avtalet kan slutfaktureras', async () => {
    const result = await plan(A, current)
    const change = await midnight(current)
    const [{ end }] = await rows<{ end: string }>(`select to_jsonb($1::timestamptz + interval '1 hour')#>>'{}' "end"`, [change])
    await replica(async () => {
      const object = { point: '735999000000000001', li: '1', start: await midnight(first), reason: 'Z22' }
      const raw = JSON.stringify({ sender: '91100', receiver: '55500', objects: [object], code: 'Z05' })
      await insert('public.ediel_messages', { id: A.z05, company_id: A.company, direction: 'inbound', message_family: 'PRODAT', message_code: 'Z05', status: 'acknowledged', environment: 'production',
        raw_payload: raw, immutable_payload_hash: sha(raw), message_standard: 'edifact' })
      await insert('gridex_received_sources.validation_assessments', { id: id(0x990), source_message_id: A.z05, company_id: A.company, environment: 'production', source_payload_hash: sha(raw),
        facts_text: FACTS, facts_hash: sha(FACTS) })
      await db.query(`update public.customer_supply_periods set status = 'ended', end_date = $1, actual_end_date = $1, market_end_at = $2, source_end_message_id = $3, market_state_version = 3 where id = $4`, [current, end, A.z05, A.period])
      const [{ state }] = await rows<{ state: Json }>(`select to_jsonb(p) state from public.customer_supply_periods p where id = $1`, [A.period])
      await insert('gridex_received_sources.supply_source_transitions', { source_message_id: A.z05, company_id: A.company, payload_hash: sha(raw), source_code: 'Z05', source_objects: [object],
        previous_states: [], resulting_states: [state], qualified_switch_ids: [], actor_user_id: A.user })
    })
    await patchContract(A.next, { status: 'terminated', termination_reason: 'supply_end', status_reason_code: 'supply_end', ended_at: `${current}T00:00:00Z` })
    expect(await basis(A.company, A.period, change, end)).toMatchObject({ qualified: true, periodId: A.period, marketStateVersion: 3 })
    expect(await basis(A.company, result.closedPeriodId, await midnight(previous), change)).toMatchObject({ qualified: true, periodId: result.closedPeriodId })
    const ended = async (period: unknown, contractId: string, from: string, to: string) => (await rows<{ ok: boolean }>(`select gridex_billing_source.ordinary_ended_supply_v1(p, c, $3, $4) ok
      from public.customer_supply_periods p, public.customer_contracts c where p.id = $1 and c.id = $2`, [period, contractId, from, to]))[0].ok
    expect(await ended(A.period, A.next, change, end)).toBe(true)
    expect(await ended(result.closedPeriodId, A.old, await midnight(previous), change)).toBe(true)
    // Aldrig med det andra avtalet och aldrig utanför delen.
    expect(await ended(A.period, A.old, change, end)).toBe(false)
    expect(await ended(result.closedPeriodId, A.next, await midnight(previous), change)).toBe(false)
    expect(await ended(result.closedPeriodId, A.old, await midnight(previous), end)).toBe(false)
  })

  it('ett färdigt underlag för den avslutade delen är giltigt med det gamla avtalets pris, och bara med det', async () => {
    const result = await plan(A, current)
    const from = await midnight(previous), to = await midnight(current)
    const supply = await basis(A.company, result.closedPeriodId, from, to)
    const underlay = id(0x7001)
    const store = async (priceId: string, contractId: string) => replica(async () => {
      const [{ snapshot }] = await rows<{ snapshot: Json }>(`select snapshot_json snapshot from public.contract_price_snapshots where id = $1`, [priceId])
      await db.query(`delete from gridex_billing_source.underlay_bindings where underlay_id = $1`, [underlay])
      await db.query(`delete from public.billing_underlays where id = $1`, [underlay])
      const source = { energyDirection: 'consumption', contractId, contractStatus: 'terminated', supply, start: from, end: to, price: { id: priceId, snapshot_json: snapshot },
        priceVersionHash: sha(contractId === A.old ? A.version : A.nextVersion) }
      await insert('public.billing_underlays', { id: underlay, company_id: A.company, customer_id: A.customer, metering_point_id: A.meter, supply_period_id: result.closedPeriodId, contract_id: contractId,
        customer_contract_id: contractId, contract_price_snapshot_id: priceId, pricing_snapshot_id: priceId, pricing_snapshot: snapshot, price_plan_version_id: contractId === A.old ? A.version : A.nextVersion,
        total_kwh: 100, energy_direction: 'consumption', payload: { billing_period_start_instant: from, billing_period_end_instant: to } })
      await db.query(`insert into gridex_billing_source.underlay_bindings(underlay_id, company_id, source_basis, source_basis_hash, exact_total_kwh)
        select $1, $2, x, encode(sha256(convert_to(x::text, 'UTF8')), 'hex'), 100 from (select $3::jsonb x) s`, [underlay, A.company, JSON.stringify(source)])
    })
    const valid = async () => (await rows<{ ok: boolean }>(`select gridex_billing_source.ordinary_ended_pricing_v1(u) ok from public.billing_underlays u where id = $1`, [underlay]))[0].ok
    await store(A.price, A.old)
    expect(await valid()).toBe(true)
    await store(A.nextPrice, A.next)
    expect(await valid()).toBe(false)
  })

  it('väntar med bytet tills färdiga men ofakturerade underlag har fakturerats', async () => {
    const planned = await plan(A, next)
    const underlay = id(0x7002)
    await replica(async () => {
      await db.query(`update public.customer_supply_contract_changes set effective_on = $1 where id = $2`, [current, planned.changeId])
      await insert('public.billing_underlays', { id: underlay, company_id: A.company, customer_id: A.customer, metering_point_id: A.meter, supply_period_id: A.period, contract_id: A.old, status: 'validated' })
      await db.query(`insert into gridex_billing_source.underlay_bindings(underlay_id, company_id, source_basis, source_basis_hash, exact_total_kwh) values ($1, $2, $3::jsonb, 'x', 1)`,
        [underlay, A.company, JSON.stringify({ start: await midnight(previous), end: await midnight(current) })])
    })
    expect(await apply(A, planned.changeId)).toMatchObject({ status: 'planned', code: 'waiting_for_invoice' })
    expect(await supplies(A)).toHaveLength(1)
    await replica(async () => { await db.query(`update public.billing_underlays set invoice_export_locked_at = now() where id = $1`, [underlay]) })
    expect(await apply(A, planned.changeId)).toMatchObject({ status: 'applied' })
    // Det fakturerade underlaget är orört och pekar på samma leveransrad som när det fakturerades.
    expect(await rows(`select supply_period_id, contract_id from public.billing_underlays where id = $1`, [underlay])).toEqual([{ supply_period_id: A.period, contract_id: A.old }])
  })

  it('ett signerat avtal för en pågående leverans begär avtalsbyte och köar inget leverantörsbyte', async () => {
    const signNow = async (t: T) => {
      await patchContract(t.next, { status: 'pending_signature', signed_at: null })
      await db.exec(`alter table public.customer_contracts disable trigger user; alter table public.customer_contracts enable trigger customer_contracts_signed_operation_v1`)
      await rows(`update public.customer_contracts set status = 'signed', signed_at = now() where id = $1`, [t.next])
      await db.exec(`alter table public.customer_contracts enable trigger user`)
    }
    await signNow(A)
    expect(await rows(`select status, origin, supply_period_id, old_contract_id from public.customer_supply_contract_changes where company_id = $1`, [A.company]))
      .toEqual([{ status: 'requested', origin: 'contract_signed', supply_period_id: A.period, old_contract_id: A.old }])
    expect(await rows(`select id from public.customer_operation_jobs where company_id = $1`, [A.company])).toEqual([])
    // En kund utan pågående leverans får sitt leverantörsbyte som förut.
    await replica(async () => { await db.query(`update public.customer_supply_periods set status = 'ended' where id = $1`, [B.period]) })
    await signNow(B)
    expect(await rows(`select job_type from public.customer_operation_jobs where company_id = $1`, [B.company])).toEqual([{ job_type: 'start_supplier_switch' }])
    expect(await rows(`select id from public.customer_supply_contract_changes where company_id = $1`, [B.company])).toEqual([])
  })

  const withdraw = (t: T, contractId: string | null) => insert('public.customer_cases', { company_id: t.company, customer_id: t.customer, customer_contract_id: contractId, metering_point_id: contractId ? null : t.meter, case_type: 'withdrawal',
    status: 'action_required', priority: 'high', title: 'Ånger mottagen', withdrawal_requested_at: `${current}T09:00:00Z` })
  const decide = (t: T, change: unknown, decision: string, company = t.company) =>
    service(`select public.gridex_decide_withdrawn_supply_contract_v1($1,$2,$3,'Kundens besked',$4) r`, [company, change, decision, t.user])

  it('ånger före bytet avbryter det, och ett ångrat avtal kan inte kopplas senare', async () => {
    const planned = await plan(A, next)
    await withdraw(A, A.next)
    expect(await rows(`select status, result_code from public.customer_supply_contract_changes where id = $1`, [planned.changeId])).toEqual([{ status: 'cancelled', result_code: 'new_contract_withdrawn' }])
    expect(await plan(A, current)).toMatchObject({ status: 'refused', code: 'new_contract_withdrawn' })
    expect(await supplies(A)).toMatchObject([{ id: A.period, contract_id: A.old }])
  })

  it('ånger efter bytet stoppar faktureringen från bytesdagen och ger personalen en uppgift med val', async () => {
    const result = await plan(A, current)
    const change = await midnight(current), end = await midnight(next)
    await withdraw(A, A.next)
    expect(await basis(A.company, A.period, change, end)).toBeNull()
    // Tiden före bytet gäller det tidigare avtalet och påverkas inte.
    expect(await basis(A.company, result.closedPeriodId, await midnight(previous), change)).toMatchObject({ qualified: true })
    const task = await rows<{ title: string; description: string; status: string }>(`select title, description, status from public.customer_operation_tasks where company_id = $1`, [A.company])
    expect(task).toHaveLength(1)
    expect(task[0].description).toMatch(/tidigare avtalet åter, nytt avtal, avsluta leveransen/)
    // Ett ärende till ger ingen dubblett. Bolag B är orört.
    await withdraw(A, A.next)
    expect(await rows(`select id from public.customer_operation_tasks where company_id = $1`, [A.company])).toHaveLength(1)
    await db.exec('savepoint d')
    await expect(decide(A, result.changeId, 'restore_old', B.company)).rejects.toThrow('supply_contract_withdrawal_not_found')
    await db.exec('rollback to d; reset role')
    // Nytt avtal eller avslut: dagarna fortsätter att vänta.
    for (const decision of ['end_supply', 'new_contract']) {
      expect(await decide(A, result.changeId, decision)).toMatchObject({ status: 'decided' })
      expect(await basis(A.company, A.period, change, end)).toBeNull()
    }
    // Ångern gällde inte: det nya avtalet faktureras igen.
    expect(await decide(A, result.changeId, 'withdrawal_invalid')).toMatchObject({ status: 'decided' })
    expect(await basis(A.company, A.period, change, end)).toMatchObject({ qualified: true })
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ status: 'refused' })
  })

  it('tidigare avtalet åter: gäller utan lucka från bytesdagen och mätvärdena prövas om', async () => {
    const result = await plan(A, current)
    const change = await midnight(current)
    const inCurrent = await value(A, 3, change, (await rows<{ t: string }>(`select to_jsonb($1::timestamptz + interval '1 hour')#>>'{}' t`, [change]))[0].t)
    await withdraw(A, A.next)
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ status: 'decided' })
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ existing: true })
    expect(await contract(A.old)).toMatchObject({ status: 'active', status_reason_code: null, termination_reason: null, ended: null })
    expect(await contract(A.next)).toMatchObject({ status: 'terminated', status_reason_code: 'withdrawal' })
    const all = await supplies(A)
    expect(all.map((row) => row.contract_id)).toEqual([A.old, A.old])
    expect(all[0].market_end_at).toEqual(all[1].market_start_at)
    expect(await basis(A.company, result.closedPeriodId, await midnight(previous), change)).toMatchObject({ qualified: true })
    expect(await basis(A.company, A.period, change, await midnight(next))).toMatchObject({ qualified: true })
    expect(await rows(`select billing_gate_status from public.normalized_metering_values where id = $1`, [inCurrent.normalized])).toEqual([{ billing_gate_status: 'pending_match' }])
    expect(await service(`select jsonb_agg(change_id) r from public.gridex_list_supply_contract_rechecks_v1($1)`, [10])).toEqual([result.changeId])
    expect(await rows(`select status from public.customer_operation_tasks where company_id = $1`, [A.company])).toEqual([{ status: 'done' }])
    // Ett avslutat avtal kan inte aktiveras igen på något annat sätt.
    await db.exec('savepoint s')
    await expect(db.query(`update public.customer_contracts set status = 'active' where id = $1`, [A.next])).rejects.toThrow('customer_contract_transition_not_allowed')
    await db.exec('rollback to s')
  })

  it('personalens registrering avslutar det nya avtalet: då kan bara de andra valen göras', async () => {
    const result = await plan(A, current)
    await service(`select public.gridex_record_customer_contract_event_v1($1,$2,$3,'cancelled',now(),'Ånger',jsonb_build_object('reason_code','cancelled_by_customer'),$4) r`, [A.company, A.next, A.customer, A.user])
    await withdraw(A, A.next)
    expect(await basis(A.company, A.period, await midnight(current), await midnight(next))).toBeNull()
    expect(await decide(A, result.changeId, 'withdrawal_invalid')).toMatchObject({ status: 'refused' })
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ status: 'decided' })
    expect(await contract(A.old)).toMatchObject({ status: 'active' })
    expect(await contract(A.next)).toMatchObject({ status: 'cancelled' })
  })

  it('ånger utan angivet avtal stoppar också faktureringen, och bara i det egna bolaget', async () => {
    await plan(A, current)
    await withdraw(A, null)
    expect(await basis(A.company, A.period, await midnight(current), await midnight(next))).toBeNull()
    expect(await rows(`select company_id from public.customer_supply_contract_change_withdrawals`)).toEqual([{ company_id: A.company }])
  })

  it('tidigare avtalet återförs inte förrän fakturor enligt det ångrade avtalet är krediterade, och inte om det var uppsagt', async () => {
    const result = await plan(A, current)
    await withdraw(A, A.next)
    const underlay = id(0x7003), change = await midnight(current), end = await midnight(next)
    await replica(async () => {
      await insert('public.billing_underlays', { id: underlay, company_id: A.company, customer_id: A.customer, metering_point_id: A.meter, supply_period_id: A.period, contract_id: A.next, status: 'exported',
        invoice_export_locked_at: `${current}T10:00:00Z` })
      await db.query(`insert into gridex_billing_source.underlay_bindings(underlay_id, company_id, source_basis, source_basis_hash, exact_total_kwh) values ($1, $2, $3::jsonb, 'x', 1)`,
        [underlay, A.company, JSON.stringify({ start: change, end })])
    })
    // Den utfärdade fakturan behåller sitt underlag, så den kan krediteras.
    expect(await basis(A.company, A.period, change, end)).toMatchObject({ qualified: true })
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ status: 'refused', message: expect.stringMatching(/Kreditera/) })
    await replica(async () => {
      await db.query(`update public.billing_underlays set status = 'cancelled' where id = $1`, [underlay])
      await insert('public.customer_contract_events', { company_id: A.company, customer_contract_id: A.old, customer_id: A.customer, event_type: 'termination_notice_received', happened_at: `${previous}T09:00:00Z` })
    })
    expect(await decide(A, result.changeId, 'restore_old')).toMatchObject({ status: 'refused', message: expect.stringMatching(/uppsagt/) })
    expect(await contract(A.next)).toMatchObject({ status: 'active' })
  })

  it('ett andra avtalsbyte på samma leverans håller ihop kedjan', async () => {
    await plan(A, previous).then((r) => expect(r.status).toBe('refused'))
    await patchContract(A.next, { starts_at: previous })
    await replica(async () => { await db.query(`update public.contract_price_snapshots set valid_from = $1 where id = $2`, [previous, A.nextPrice]) })
    expect(await plan(A, previous)).toMatchObject({ status: 'applied' })
    const third = id(0x900)
    await replica(async () => {
      await db.query(`insert into public.customer_contracts select (jsonb_populate_record(c, $1::jsonb)).* from public.customer_contracts c where id = $2`,
        [JSON.stringify({ id: third, status: 'signed', starts_at: current, actual_start_date: null, customer_contract_reference: 'ref-tredje', contract_price_snapshot_id: id(0x901) }), A.next])
      await insert('public.contract_price_snapshots', { id: id(0x901), company_id: A.company, contract_id: third, customer_id: A.customer, price_plan_version_id: A.nextVersion, valid_from: current, snapshot_hash: 'f'.repeat(64), snapshot_json: {} })
    })
    // Kunden ångrade mellanavtalet: det binder inte, och dess dagar väntar även efter det tredje avtalet.
    await patchContract(A.next, { binding_months: 24 })
    await withdraw(A, A.next)
    const result = await plan(A, current, 'staff', A.company, third)
    expect(result).toMatchObject({ status: 'applied' })
    const all = await supplies(A)
    expect(all.map((row) => row.contract_id)).toEqual([A.old, A.next, third])
    expect(all[0].market_end_at).toEqual(all[1].market_start_at)
    expect(all[1].market_end_at).toEqual(all[2].market_start_at)
    const change = await midnight(current)
    expect(await basis(A.company, all[1].id, await midnight(previous), change)).toBeNull()
    await replica(async () => { await db.query(`update public.customer_supply_contract_change_withdrawals set decision = 'withdrawal_invalid', decided_at = now(), decided_by = $1, reason = 'prov'`, [A.user]) })
    for (const [row, from, to] of [[all[0], first, previous], [all[1], previous, current], [all[2], current, next]] as const) {
      expect(await basis(A.company, row.id, await midnight(from), await midnight(to)), String(from)).toMatchObject({ qualified: true, periodId: row.id })
    }
  })
})
