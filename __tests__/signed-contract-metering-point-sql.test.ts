// The customer signs without a facility ID. The grid owner answers, the signed contract gets its metering point once, and the
// switch goes on: Z03 is bound, Z04 is confirmed, there is a supply period and a billing basis for the contract.
// Real functions throughout, called as service_role. Replaced by given facts: the inbound legal context, the rule pack, the
// transport receipt, the switch readiness view (documents, power of attorney) and the qualification of meter values.
import type { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

type Row = Record<string, unknown>
const id = (n: number) => `a9560000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const A = id(1), B = id(2), CUSTOMER = id(3), STRANGER = id(4), SITE = id(5), OTHER_SITE = id(6), STAFF = id(7), OWNER = id(8), CONTRACT = id(9), REQUEST = id(10), SWITCH = id(11), ACTOR = id(12)
const Z03 = id(13), Z04 = id(14), INTENT = id(15), OUTBOUND = id(16), VERSION = id(17), PRICE = id(18), SECOND = id(19), PLAN = id(20)
const POINT = '735999000000000006', POINT_2 = '735999000000000013', PNR = '198507099805', OUR = '55500', GRID = '91100', START = '2027-02-01'

let db: PGlite
const rows = async <R = Row>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
const service = <R = Row>(sql: string, args: unknown[] = []) => asRole<R>(db, 'service_role', sql, args)
const contract = async (contractId = CONTRACT) => (await rows(`select * from public.customer_contracts where id = $1`, [contractId]))[0]
const link = async (contractId = CONTRACT) => (await rows(`select * from public.customer_contract_metering_point_links where contract_id = $1`, [contractId]))[0]
const tasks = () => rows(`select status, title, site_id, metadata, metering_point_id from public.customer_operation_tasks where task_type = 'contract_metering_point'`)
const refused = async (work: () => Promise<unknown>) => {
  await db.exec('savepoint refused')
  const message = await work().then(() => 'accepted', (error: Error) => error.message)
  await db.exec('rollback to refused; reset role')
  return message
}
const point = (n: number, external: string | null, extra: Row = {}) => ({ id: id(n), company_id: A, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, status: 'active',
  meter_point_id: external, metering_point_id: external, measurement_type: 'consumption', reading_frequency: 'hourly', grid_owner_id: OWNER, grid_area_code: 'TST', price_area_code: 'SE3', ...extra })
/** As the application writes it: all triggers run. */
async function save(table: string, value: Row) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await service(`insert into public.${table}(${columns}) select ${columns} from jsonb_populate_record(null::public.${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function unsigned(contractId = CONTRACT, extra: Row = {}) {
  await insertFixture(db, 'public.customer_contracts', { id: contractId, company_id: A, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, status: 'pending_signature', contract_name: 'Elavtal',
    contract_type: 'variable_monthly', energy_direction: 'consumption', starts_at: START, contract_version: 'v1', contract_price_snapshot_id: PRICE, contract_product_version_id: VERSION,
    contract_publication_version_id: VERSION, legal_bundle_version_id: VERSION, customer_contract_reference: `ref-${contractId.slice(-2)}`, snapshot_hash: 'f'.repeat(64), document_sha256: 'd'.repeat(64),
    price_area_used: 'SE3', ...extra })
}
const signed = { status: 'signed', signed_at: '2027-01-10T10:00:00Z', locked_at: '2027-01-10T10:00:00Z', signature_snapshot: { signed: true }, signature_snapshot_sha256: 'a'.repeat(64),
  commercial_snapshot: { price: 1 }, legal_snapshot: { terms: 1 }, signed_version: 'v1' }
async function sign(contractId = CONTRACT) {
  // The signing's own guards have tests of their own; what runs here is the link after it.
  await db.exec(`alter table public.customer_contracts disable trigger user;
    do $$ declare t name; begin for t in select tgname from pg_trigger where tgrelid = 'public.customer_contracts'::regclass and tgname in ('zzz_customer_contracts_link_metering_point_v1', 'customer_contracts_metering_point_link_v1')
      loop execute format('alter table public.customer_contracts enable trigger %I', t); end loop; end $$`)
  await rows(`update public.customer_contracts set (status, signed_at, locked_at, signature_snapshot, signature_snapshot_sha256, commercial_snapshot, legal_snapshot, signed_version) =
    (select r.status, r.signed_at, r.locked_at, r.signature_snapshot, r.signature_snapshot_sha256, r.commercial_snapshot, r.legal_snapshot, r.signed_version from jsonb_populate_record(null::public.customer_contracts, $2::jsonb) r)
    where id = $1`, [contractId, JSON.stringify(signed)])
  await db.exec(`alter table public.customer_contracts enable trigger user`)
}
const answer = (external = POINT) => service<{ r: Row }>(`select public.gridex_complete_facility_response($1, $2, $3, 'manual_email', null, $4, $4, 'TST', 'SE3', $5, '{}'::jsonb, null) r`, [A, REQUEST, STAFF, external, OWNER]).then(r => r[0].r)
const choose = (pointId: string, contractId = CONTRACT, company = A, customer = CUSTOMER, actor = STAFF) =>
  service<{ r: Row }>(`select public.gridex_choose_contract_metering_point_v1($1, $2, $3, $4, $5) r`, [company, customer, contractId, pointId, actor]).then(r => r[0].r)
const sweep = () => service<{ r: Row }>(`select public.gridex_link_missing_contract_metering_points_v1(100) r`).then(r => r[0].r)

const wire = (code: 'Z03' | 'Z04', from: string, to: string) => `UNB+UNOC:3+${from}:ZZ+${to}:ZZ+270110:1000+REF${code}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+DOC${code}'`
  + `NAD+FR+${from}:160:SVK'NAD+DO+${to}:160:SVK'LIN+1++${POINT}:::9'DTM+92:202702010000:203'CCI++Z13'CAV+Z22'RFF+LI:LI-1'RFF+Z05:TST'NAD+UD+${PNR}:SE2:260'UNT+12+1'UNZ+1+REF${code}'`

async function message(messageId: string, code: 'Z03' | 'Z04', pointId: string) {
  const raw = code === 'Z03' ? wire('Z03', OUR, GRID) : wire('Z04', GRID, OUR)
  await insertFixture(db, 'public.ediel_messages', { id: messageId, company_id: A, environment: 'production', direction: code === 'Z03' ? 'outbound' : 'inbound', message_standard: 'edifact', message_family: 'PRODAT',
    message_code: code, status: code === 'Z03' ? 'draft' : 'received', raw_payload: raw, immutable_payload_hash: sha(raw), immutable_rendered_at: '2027-01-11T00:00:00Z',
    ...(code === 'Z03' ? { customer_id: CUSTOMER, site_id: SITE, metering_point_id: pointId, switch_request_id: SWITCH, source_operation_id: SWITCH, intent_id: INTENT, outbound_request_id: OUTBOUND } : {}) })
}

beforeAll(async () => {
  db = await createWaveDatabase()
  await db.exec(`insert into gridex_ediel_retention.record_class_catalog values ('contract_signature_personal_snapshot', 'customer_contracts', 'ediel.retention.signature', 'redact_contract_signature_personal_snapshot', '{}') on conflict do nothing`)
  await db.exec(`insert into gridex_ediel_retention.finance_class_catalog select 'fixture_' || c.relname, n.nspname, c.relname, 'id', '{}', 'x', 'x', 'x' from pg_trigger t join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = t.tgfoid where p.proname = 'finance_target_guard_v1' on conflict do nothing`)
  for (const [key, name] of [[A, 'Elbolag A'], [B, 'Elbolag B']]) await insertFixture(db, 'public.companies', { id: key, name, slug: name.toLowerCase().replace(' ', '-'), status: 'active' })
  await insertFixture(db, 'auth.users', { id: STAFF, email: 'staff@example.test' })
  await insertFixture(db, 'public.user_profiles', { id: STAFF, full_name: 'Anna Andersson', user_status: 'active' })
  await insertFixture(db, 'public.company_memberships', { id: id(30), company_id: A, user_id: STAFF, status: 'active', accepted_at: '2026-01-01T00:00:00Z', role_key: 'company_admin' })
  for (const [key, n] of [[CUSTOMER, 1], [STRANGER, 2]] as const) await insertFixture(db, 'public.customers', { id: key, company_id: A, customer_type: 'private', status: 'active', customer_number: `K-${n}`, ...(n === 1 ? { personal_number: PNR } : {}) })
  await insertFixture(db, 'public.grid_owners', { id: OWNER, name: 'Testnät', owner_code: 'TESTNAT', ediel_id: GRID })
  await insertFixture(db, 'public.platform_grid_owners', { id: OWNER, name: 'Testnät', ops_grid_owner_id: OWNER })
  await insertFixture(db, 'public.platform_grid_areas', { id: id(31), grid_area_code: 'TST', grid_area_name: 'Test', grid_owner_id: OWNER, price_area: 'SE3', is_active: true })
  for (const key of [SITE, OTHER_SITE]) await insertFixture(db, 'public.customer_sites', { id: key, company_id: A, customer_id: CUSTOMER, site_name: 'Hemma', status: 'active', grid_owner_id: OWNER, grid_area_code: 'TST', price_area_code: 'SE3' })
  await insertFixture(db, 'public.grid_owner_information_requests', { id: REQUEST, company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, grid_owner_id: OWNER, status: 'waiting_response' })
  await insertFixture(db, 'public.price_plan_versions', { id: VERSION, company_id: A, price_plan_id: PLAN, version_number: 1, version_label: '1', status: 'active', valid_from: '2026-01-01', locked_at: '2026-01-01T00:00:00Z', content_sha256: sha('plan') })
  await insertFixture(db, 'public.contract_price_snapshots', { id: PRICE, company_id: A, contract_id: CONTRACT, customer_id: CUSTOMER, price_plan_version_id: VERSION, valid_from: START, snapshot_hash: 'f'.repeat(64), snapshot_json: { pricing_model: 'variable' } })
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable security definer set search_path = pg_catalog as
    $$ select p_company_id = '${A}' and p_actor_user_id = '${STAFF}' $$`)
  // Given facts, each with tests of its own.
  for (const [name, body] of [
    ['gridex_ediel_inbound_context.require_v1', `select '${JSON.stringify({ actorRole: 'electricity_supplier', code: 'Z04', family: 'PRODAT', legalEdielId: OUR, legalActorId: ACTOR })}'::jsonb`],
    ['gridex_ediel_transport.accepted_source_basis_v1', `select '{"observedAt":"2027-01-11T00:00:00Z"}'::jsonb`],
    ['gridex_ediel_transport.require_message_intent_v1', null], ['gridex_ediel_source_rules.require_v1', null], ['public.gridex_assert_supplier_switch_ready', null],
    ['gridex_received_sources.billing_supply_basis_v1', `select '{"qualified":true}'::jsonb`],
    ['gridex_billing_source.bases_v1', `select jsonb_build_array(jsonb_build_object('qualified',true,'qualityEstablished',true,'quality',null,'productCode','8716867000030','registerCode',null))`],
    ['gridex_billing_source.basis_entry_v1', 'select $1'],
  ] as const) {
    const found = await rows<{ args: string; result: string }>(`select pg_get_function_arguments(p.oid) args, pg_get_function_result(p.oid) result from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname || '.' || p.proname = $1`, [name])
    expect(found.length, name).toBeGreaterThan(0)
    for (const f of found) await db.exec(`create or replace function ${name}(${f.args}) returns ${f.result} language sql security definer set search_path = pg_catalog as $stub$ ${body ?? `select null::${f.result}`} $stub$`)
  }
}, 300000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback; reset role; set session_replication_role = origin') })

describe('hela kedjan när kunden signerar utan anläggnings-ID', () => {
  it('svar från nätägaren → mätpunkt på avtalet → Z03 → Z04 → leveransperiod → underlag', async () => {
    await unsigned()
    await sign()
    const before = await contract()
    expect(before.metering_point_id).toBeNull()

    const reply = await answer()
    expect(reply.ok).toBe(true)
    const pointId = String(reply.meteringPointRecordId)
    const after = await contract()
    expect(after.metering_point_id).toBe(pointId)
    // Allt annat på det signerade avtalet är oförändrat.
    for (const key of Object.keys(before).filter(name => !['metering_point_id', 'updated_at', 'grid_area_code_used'].includes(name))) expect(after[key], key).toEqual(before[key])
    expect(await link()).toMatchObject({ company_id: A, customer_id: CUSTOMER, metering_point_id: pointId, external_point_id: POINT, source: 'grid_owner', source_details: { request_id: REQUEST, channel: 'manual_email', grid_owner_id: OWNER } })
    expect(await rows(`select actor_type, new_values, metadata from public.audit_logs where action = 'customer_contract.metering_point_linked'`)).toMatchObject([{ actor_type: 'system', new_values: { metering_point_id: pointId }, metadata: { source: 'grid_owner', document_sha256: 'd'.repeat(64) } }])

    await insertFixture(db, 'public.supplier_switch_requests', { id: SWITCH, company_id: A, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: pointId, contract_id: CONTRACT, customer_contract_id: CONTRACT,
      status: 'queued', request_type: 'switch', incoming_supplier_name: 'Bolag A', requested_start_date: START, lifecycle_blocked: false })
    await insertFixture(db, 'public.ediel_message_intents', { id: INTENT, company_id: A, message_family: 'PRODAT', message_code: 'Z03', business_process: 'supplier_switch', sender_ediel_id: OUR, receiver_ediel_id: GRID,
      application_reference: '23-DDQ-PRODAT', interchange_reference: 'REFZ03', message_reference: '1', idempotency_key: 'z03', operation_id: SWITCH, environment: 'production' })
    await insertFixture(db, 'public.outbound_requests', { id: OUTBOUND, company_id: A, customer_id: CUSTOMER, site_id: SITE, metering_point_id: pointId, request_type: 'supplier_switch', source_type: 'supplier_switch_request', source_id: SWITCH, operation_id: SWITCH, payload: { environment: 'production' } })
    await message(Z03, 'Z03', pointId)
    expect((await rows(`select public.ediel_bind_switch_original_before_method_v1($1, $2, $3, $4) r`, [A, SWITCH, Z03, STAFF]))[0].r).toMatchObject({ status: 'bound', idempotent: false })
    await db.exec(`set session_replication_role = replica`)
    await rows(`update public.ediel_messages set status = 'sent', message_sent_at = '2027-01-11T00:00:00Z' where id = $1`, [Z03])
    await db.exec(`set session_replication_role = origin`)

    await message(Z04, 'Z04', pointId)
    const facts = JSON.stringify({ syntaxDecision: 'accepted', applicationDecision: 'accepted', functionalDecision: 'accepted', registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only',
      objects: [{ disposition: 'accepted', messageIndex: 0, objectId: POINT, identityAgency: '9', registers: [{}] }] } })
    await insertFixture(db, 'gridex_received_sources.validation_assessments', { id: id(40), source_message_id: Z04, company_id: A, environment: 'production', source_payload_hash: sha(wire('Z04', GRID, OUR)), facts_text: facts, facts_hash: sha(facts) })
    const confirmed = (await rows<{ r: Row }>(`select gridex_received_sources.normal_switch_confirm_v1($1, $2, $3) r`, [A, Z04, STAFF]))[0].r
    expect(confirmed, JSON.stringify(confirmed)).toMatchObject({ applied: true, idempotent: false })
    const [supply] = await rows(`select id, contract_id, metering_point_id, status, start_date::text from public.customer_supply_periods where company_id = $1`, [A])
    expect(supply).toMatchObject({ contract_id: CONTRACT, metering_point_id: pointId, status: 'confirmed_by_grid_owner', start_date: START })

    const from = '2027-01-31T23:00:00Z', to = '2027-02-28T23:00:00Z', value = id(50)
    await insertFixture(db, 'public.normalized_metering_values', { id: value, company_id: A, customer_id: CUSTOMER, metering_point_id: pointId, supply_period_id: supply.id, period_start: from, period_end: to, quantity_kwh: 100,
      source_type: 'ediel', source_message_id: Z04, source_metering_value_id: id(51), revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', direction: 'consumption' })
    const underlay = { customer_id: CUSTOMER, metering_point_id: pointId, site_id: SITE, supply_period_id: supply.id, contract_id: CONTRACT, contract_price_snapshot_id: PRICE, pricing_snapshot_id: PRICE, price_plan_version_id: VERSION,
      pricing_snapshot: { pricing_model: 'variable' }, underlay_year: 2027, underlay_month: 2, billing_period_start: from, billing_period_end: to, energy_direction: 'consumption', status: 'validated', readiness_status: 'ready', total_kwh: 100 }
    const items = [{ source_normalized_metering_value_id: value, quantity_kwh: 100, quantity: 100, unit: 'kWh', status: 'ready_for_pricing', warnings: [], metadata: {}, energy_direction: 'consumption', settlement_type: 'invoice', source_table: 'normalized_metering_values', source_id: value, line_type: 'energy', description: 'El', supply_period_id: supply.id, contract_id: CONTRACT, product_code: '8716867000030', register_code: null, period_start: from, period_end: to, customer_id: CUSTOMER, metering_point_id: pointId }]
    const [stored] = await service(`select public.gridex_store_billing_underlay($1, $2::jsonb, $3::jsonb, $4) r`, [A, JSON.stringify(underlay), JSON.stringify(items), STAFF])
    expect(await rows(`select contract_id, status, total_kwh::int kwh from public.billing_underlays where id = $1`, [stored.r])).toEqual([{ contract_id: CONTRACT, status: 'validated', kwh: 100 }])
  }, 60000)
})

describe('kopplingen', () => {
  it('går inte att göra direkt, och en satt mätpunkt byts aldrig', async () => {
    await unsigned()
    await sign()
    await insertFixture(db, 'public.metering_points', point(60, POINT))
    expect(await refused(() => service(`update public.customer_contracts set metering_point_id = $1 where id = $2`, [id(60), CONTRACT]))).toContain('signed_customer_contract_immutable:metering_point_id')
    expect(await refused(() => service(`insert into public.customer_contract_metering_point_links (company_id, customer_id, contract_id, metering_point_id, external_point_id, source) values ($1, $2, $3, $4, 'x', 'staff')`, [A, CUSTOMER, CONTRACT, id(60)]))).toContain('permission denied')
    expect(await sweep()).toEqual({ linked: 1, failed: 0 })
    await save('metering_points', point(61, POINT_2))
    expect((await contract()).metering_point_id).toBe(id(60))
    expect(await choose(id(61))).toEqual({ status: 'already_set' })
    expect(await refused(() => service(`update public.customer_contracts set metering_point_id = $1 where id = $2`, [id(61), CONTRACT]))).toContain('signed_customer_contract_immutable:metering_point_id')
    expect((await contract()).metering_point_id).toBe(id(60))
  })

  it('sker när mätpunkten registreras av personal, import, webb eller partner, och när ID:t fylls i efteråt', async () => {
    await unsigned()
    await sign()
    await save('metering_points', point(60, null, { metering_point_id: '', status: 'draft' }))
    expect((await contract()).metering_point_id).toBeNull()
    await service(`update public.metering_points set meter_point_id = $1, metering_point_id = $1 where id = $2`, [POINT, id(60)])
    expect(await contract()).toMatchObject({ metering_point_id: id(60) })
    expect(await link()).toMatchObject({ source: 'registered_point', external_point_id: POINT })
  })

  it('sker vid själva signeringen när mätpunkten redan finns', async () => {
    await unsigned()
    await insertFixture(db, 'public.metering_points', point(60, POINT))
    await sign()
    expect(await contract()).toMatchObject({ status: 'signed', metering_point_id: id(60) })
  })

  it('flera möjliga mätpunkter blir en uppgift, och personalens val kopplar och startar om bytet', async () => {
    await unsigned()
    await sign()
    await insertFixture(db, 'public.metering_points', point(60, POINT))
    await save('metering_points', point(61, POINT_2))
    await service(`update public.metering_points set status = 'active' where id = $1`, [id(60)])
    expect((await contract()).metering_point_id).toBeNull()
    expect(await tasks()).toEqual([expect.objectContaining({ status: 'open', site_id: SITE, metadata: { contract_id: CONTRACT, reason: 'choice_required', candidate_metering_point_ids: [id(60), id(61)] } })])
    await insertFixture(db, 'public.customer_operation_jobs', { id: id(70), company_id: A, customer_id: CUSTOMER, customer_site_id: SITE, job_type: 'start_supplier_switch', status: 'needs_review', idempotency_key: 'job', payload: { contract_id: CONTRACT }, attempts: 3 })
    await insertFixture(db, 'public.metering_points', point(62, '735999000000000020', { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }))

    expect(await choose(id(62))).toEqual({ status: 'point_not_on_site' })
    expect(await refused(() => choose(id(61), CONTRACT, A, STRANGER))).toBe('contract_metering_point_contract_missing')
    expect(await refused(() => choose(id(61), CONTRACT, B))).toBe('contract_metering_point_forbidden')
    expect(await refused(() => choose(id(61), CONTRACT, A, CUSTOMER, OWNER))).toBe('contract_metering_point_forbidden')
    expect(await choose(id(61))).toEqual({ status: 'linked' })
    expect(await choose(id(61))).toEqual({ status: 'linked' })
    expect(await link()).toMatchObject({ source: 'staff', actor_user_id: STAFF, metering_point_id: id(61) })
    expect(await tasks()).toMatchObject([{ status: 'done', metering_point_id: id(61) }])
    expect(await rows(`select status, metering_point_id, attempts from public.customer_operation_jobs where id = $1`, [id(70)])).toEqual([{ status: 'queued', metering_point_id: id(61), attempts: 0 }])
  })

  it('bytesärendets egen mätpunkt gäller när anläggningen har flera', async () => {
    await unsigned()
    await sign()
    for (const [n, external] of [[60, POINT], [61, POINT_2]] as const) await insertFixture(db, 'public.metering_points', point(n, external))
    await insertFixture(db, 'public.supplier_switch_requests', { id: SWITCH, company_id: A, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, contract_id: CONTRACT, customer_contract_id: CONTRACT, metering_point_id: id(60), incoming_supplier_name: 'Bolag A', status: 'draft', request_type: 'switch' })
    await service(`update public.supplier_switch_requests set metering_point_id = $1 where id = $2`, [id(61), SWITCH])
    expect((await contract()).metering_point_id).toBe(id(61))
    expect(await link()).toMatchObject({ source: 'switch_request', source_details: { switch_request_ids: [SWITCH] } })
  })

  it('tar aldrig en mätpunkt från annan anläggning, annan kund, avslutad eller med annat elområde', async () => {
    await unsigned()
    await sign()
    await save('metering_points', point(60, POINT, { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }))
    await save('metering_points', point(61, POINT_2, { status: 'closed' }))
    await insertFixture(db, 'public.metering_points', point(62, '735999000000000020', { customer_id: STRANGER }))
    expect(await sweep()).toEqual({ linked: 0, failed: 0 })
    expect((await contract()).metering_point_id).toBeNull()
    await insertFixture(db, 'public.metering_points', point(63, '735999000000000037', { status: 'draft' }))
    await rows(`delete from public.metering_points where id = $1`, [id(62)])
    await service(`update public.metering_points set price_area_code = 'SE4', status = 'active' where id = $1`, [id(63)])
    expect((await contract()).metering_point_id).toBeNull()
    expect(await tasks()).toMatchObject([{ title: 'Avtalet och mätpunkten har olika elområde', metadata: { reason: 'price_area_mismatch' } }])
  })

  it('varje avtal får sin egen anläggnings mätpunkt när kunden har flera anläggningar', async () => {
    await unsigned()
    await unsigned(SECOND, { site_id: OTHER_SITE, customer_site_id: OTHER_SITE })
    await sign()
    await sign(SECOND)
    await save('metering_points', point(60, POINT))
    await save('metering_points', point(61, POINT_2, { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }))
    expect((await contract()).metering_point_id).toBe(id(60))
    expect((await contract(SECOND)).metering_point_id).toBe(id(61))
  })

  it('väntar medan ett bundet Z03 inte är skickat och görs sedan av den dagliga körningen', async () => {
    await unsigned()
    await sign()
    await insertFixture(db, 'public.ediel_messages', { id: Z03, company_id: A, environment: 'production', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z03', status: 'queued' })
    await insertFixture(db, 'gridex_received_sources.switch_originals', { message_id: Z03, company_id: A, switch_id: SWITCH, contract_id: CONTRACT, intent_id: INTENT, outbound_request_id: OUTBOUND, payload_hash: sha('x'), contract_hash: sha('y'), original_object: {}, previous_switch: {}, resulting_switch: {}, actor_user_id: STAFF })
    await save('metering_points', point(60, POINT))
    expect((await contract()).metering_point_id).toBeNull()
    await db.exec(`set session_replication_role = replica; update public.ediel_messages set status = 'sent', message_sent_at = now() where id = '${Z03}'; set session_replication_role = origin`)
    expect(await sweep()).toEqual({ linked: 1, failed: 0 })
  })
})
