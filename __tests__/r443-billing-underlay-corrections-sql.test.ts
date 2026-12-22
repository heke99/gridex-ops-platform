// r443: rättad mätuppgift för en period som redan har ett fakturaunderlag
// SQL-funktionerna är de verkliga: hela supabase/schema.sql plus 20261222050000 (spärren) och
// 20261223820000 i PGlite. Utbytta gränser, som har egna prov: läsningen av originalmeddelandets
// bindning (stored_contract_v1), källans och leveransens kvalificering (bases_v1,
// billing_supply_basis_v1) och intaget av blandade E66 (mixed_billing_admission_v2).
// Verklig samtidighet mellan två sessioner prövas i scripts/ediel-utilts-err-gateway-native.test.ts.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

type Row = Record<string, unknown>
const uuid = (n: number) => `82000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = uuid(1), B = uuid(2), ACTOR = uuid(3), GRID = uuid(4), PLAN = uuid(5), VERSION = uuid(6), RUN = uuid(7)
const customer = (n: number) => ({ company: A, id: uuid(n), site: uuid(n + 1), point: uuid(n + 2), request: uuid(n + 3), supply: uuid(n + 4), contract: uuid(n + 5), price: uuid(n + 6) })
const own = customer(0x100)
/** Ny kund på samma mätpunkt efter ett leverantörsbyte. */
const next = { ...customer(0x200), site: own.site, point: own.point }
const foreign = { ...customer(0x300), company: B }
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const PRODUCT = '8716867000030', NIGHT = 'NATT'
/** Midnatt svensk tid: vintertid i november 2026. */
const day = (n: number, month = 11) => new Date(Date.UTC(2026, month - 1, n) - 3_600_000).toISOString()
const NOVEMBER = [day(1), day(1, 12)] as const
const LIMIT = 30_000

let db: PGlite
let serial = 0
const rows = async <T = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const one = async <T = Row>(sql: string, params: unknown[] = []) => (await rows<T>(sql, params))[0]
async function seed(sql: string, params: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, params) } finally { await db.exec('set session_replication_role = origin') }
}
async function service<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role`)
  try {
    const result = await db.query<{ r: T }>(sql, params)
    await db.exec('commit')
    return result.rows[0].r
  } catch (error) { await db.exec('rollback'); throw error }
}

type Reading = { from: string; until: string; kwh: number; register?: string }
type Message = { id: string; contract: Row; readings: Reading[]; who: typeof own }
/** Ett mottaget och bundet E66. Mätvärdena sparas som konsumtionen gör: äldre rad ersatt, ny gällande. */
async function receive(readings: Reading[], { who = own, meter = true }: { who?: typeof own; meter?: boolean } = {}): Promise<Message> {
  const n = ++serial, id = uuid(0x10000 + n), transaction = `TX${n}`
  const observations = readings.map((reading, ordinal) => ({ ordinal, sourceOrdinal: ordinal, quantity: String(reading.kwh), periodStart: reading.from, periodEnd: reading.until,
    unit: 'kWh', direction: 'consumption', registerCode: reading.register ?? null, productCode: PRODUCT }))
  const start = readings[0].from, end = readings[readings.length - 1].until
  const contract = { version: 2, companyId: who.company, environment: 'test', messageCode: 'E66', transactionId: transaction, observations,
    billing: { capability: 'write', requestScope: 'billing_underlay', customerId: who.id, siteId: who.site, customerSiteId: who.site, meteringPointId: who.point, gridOwnerId: null,
      sourceRequestId: who.request, periodStart: start, periodEnd: end, month: 11, year: 2026, status: 'received', sourceSystem: 'ediel_utilts', currency: 'SEK' },
    billingContributionOrdinals: observations.map((o) => o.ordinal) }
  await seed(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment) values ($1, $2, 'inbound', 'UTILTS', 'E66', 'test')`, [id, who.company])
  await seed(`insert into public.ediel_ack_transaction_results(company_id, environment, source_message_id, source_transaction_id, syntax_result, guide_validation_result, processability_result, disposition, persistence_status, planned_response_type)
    values ($1, 'test', $2, $3, 'positive', 'positive', 'positive', 'accepted', 'persisted', 'positive_aperak')`, [who.company, id, transaction])
  await seed(`insert into gridex_utilts_binding.contracts(series_id, company_id, environment, source_message_id, transaction_id, contract_version, contract, contract_hash) values (gen_random_uuid(), $1, 'test', $2, $3, 2, $4, $5)`,
    [who.company, id, transaction, JSON.stringify(contract), sha(id)])
  const message = { id, contract, readings, who }
  if (meter) await storeValues(message)
  return message
}
async function storeValues({ id, readings, who }: Message) {
  for (const reading of readings) {
    const key = [who.company, who.point, reading.from, reading.until, reading.register ?? 'default-register', PRODUCT, 'consumption', 'kWh'].join('|')
    const value = uuid(0x20000 + ++serial), normalized = uuid(0x30000 + serial)
    const prior = await one<{ id: string; kwh: number }>(`select id, value_kwh::float8 kwh from public.metering_values where canonical_dedupe_key = $1 and is_current`, [key])
    if (prior?.kwh === reading.kwh) continue
    await seed(`update public.metering_values set is_current = false, revision_status = 'replaced' where id = $1`, [prior?.id ?? null])
    await seed(`update public.normalized_metering_values set revision_status = 'replaced' where source_metering_value_id = $1`, [prior?.id ?? null])
    await seed(`insert into public.metering_values(id, company_id, customer_id, metering_point_id, value_kwh, period_start, period_end, canonical_dedupe_key, source_message_id, source_transaction_id, register_code) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, $9::uuid::text, $10)`,
      [value, who.company, who.id, who.point, reading.kwh, reading.from, reading.until, key, id, reading.register ?? null])
    // billing_source_correction_journal är alltid på: rättelsen av ett låst underlags värde journalförs av den verkliga triggern.
    await seed(`insert into public.normalized_metering_values(id, company_id, customer_id, site_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, source_type, source_message_id, source_metering_value_id, previous_value_id, billing_status, billing_gate_status, product_code, register_code, source_transaction_reference)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ediel_utilts', $10, $11, $12, 'billable', 'eligible', $13, $14, $15)`,
    [normalized, who.company, who.id, who.site, who.point, who.supply, reading.from, reading.until, reading.kwh, id, value, prior?.id ?? null, PRODUCT, reading.register ?? null, `${id}|${reading.register ?? ''}`])
  }
}
const consume = (message: Message) => service<Row>('select to_jsonb(public.gridex_consume_utilts_billing_v1($1, $2, $3, $4)) r',
  [message.who.company, message.id, ACTOR, JSON.stringify([message.contract])])
const deliver = async (readings: Reading[], options?: Parameters<typeof receive>[1]) => { const message = await receive(readings, options); return { message, underlay: await consume(message) } }
const whole = (kwh: number): Reading[] => [{ from: NOVEMBER[0], until: NOVEMBER[1], kwh }]
/** Dygnsvärden från och med dag a till och med dag b. */
const daily = (a: number, b: number, kwh: number, register?: string): Reading[] => Array.from({ length: b - a + 1 }, (_, i) => ({ from: day(a + i), until: day(a + i + 1), kwh, register }))

type Segment = { from: string; until: string; who?: typeof own; ready?: boolean }
/** Månadskörningens kommandon, byggda av de gällande normaliserade värdena. */
async function calculate(segments: Segment[]) {
  const commands = []
  for (const { from, until, who = own, ready = true } of segments) {
    const values = await rows<{ id: string; q: string; s: string; e: string; r: string | null }>(`select id, quantity_kwh::text q, period_start::text s, period_end::text e, register_code r from public.normalized_metering_values
      where metering_point_id = $1 and customer_id = $2 and revision_status = 'current' and period_start >= $3 and period_end <= $4 order by period_start`, [who.point, who.id, from, until])
    const total = values.reduce((sum, value) => sum + Number(value.q), 0)
    commands.push({
      underlay: { customer_id: who.id, site_id: who.site, customer_site_id: who.site, metering_point_id: who.point, supply_period_id: who.supply, contract_id: who.contract, customer_contract_id: who.contract,
        pricing_snapshot_id: who.price, contract_price_snapshot_id: who.price, price_plan_version_id: VERSION, pricing_snapshot: { price_area: 'SE3' }, price_area: 'SE3', energy_direction: 'consumption', settlement_type: 'invoice',
        underlay_year: 2026, underlay_month: 11, billing_period_start: from, billing_period_end: until, status: ready ? 'validated' : 'pending', readiness_status: ready ? 'ready' : 'blocked',
        total_kwh: ready ? total : 0, source_system: 'normalized_metering_values', payload: { energy_direction: 'consumption', settlement_type: 'invoice' } },
      items: ready ? values.map((value) => ({ source_normalized_metering_value_id: value.id, customer_id: who.id, metering_point_id: who.point, period_start: value.s, period_end: value.e, quantity: Number(value.q), quantity_kwh: Number(value.q),
        unit: 'kWh', product_code: PRODUCT, register_code: value.r, energy_direction: 'consumption', settlement_type: 'invoice', status: 'ready_for_pricing', warnings: [], metadata: {} })) : [],
    })
  }
  return service<string[]>('select public.gridex_store_billing_underlay_batch($1, $2, $3) r', [A, JSON.stringify(commands), ACTOR])
}
const month: Segment = { from: NOVEMBER[0], until: NOVEMBER[1] }

/** Mätpunkten går över från en kund till en annan. */
async function supplyTo(to: typeof own, from: typeof own) {
  await seed(`update public.customer_contracts set status = 'draft' where id = $1`, [from.contract])
  await seed(`update public.customer_contracts set status = 'active' where id = $1`, [to.contract])
  await seed('update public.metering_points set customer_id = $1 where id = $2', [to.id, to.point])
  await seed('update public.customer_sites set customer_id = $1 where id = $2', [to.id, to.site])
}

const underlay = (id: unknown) => one<Row & { metadata: { billing_replacement?: Row } }>('select to_jsonb(u) - array[\'updated_at\'] u from public.billing_underlays u where id = $1', [id]).then((row) => (row as unknown as { u: Row & { metadata: { billing_replacement?: Row } } }).u)
const live = () => rows<{ id: string; kwh: number; source: string }>(`select id, total_kwh::float8 kwh, source_system source from public.billing_underlays
  where company_id = $1 and status in ('pending','received','validated','exported') order by billing_period_start, id`, [A])
const billed = async () => (await live()).reduce((sum, row) => sum + row.kwh, 0)
const tasks = () => rows<{ status: string; reason: string; existing: string; corrected: string; was: number; now: number; description: string }>(`select status, metadata->>'reason' reason, metadata->>'billingUnderlayId' existing, metadata->>'correctedUnderlayId' corrected,
  (metadata->>'existingKwh')::float8 was, (metadata->>'correctedKwh')::float8 now, description from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review' order by created_at, id`)
/** Rader som läggs in av en person eller en fil, dagen före rättelsen. */
async function manual(columns: Row = {}) {
  const row: Row = { id: uuid(0x40000 + ++serial), company_id: A, customer_id: own.id, site_id: own.site, metering_point_id: own.point, underlay_year: 2026, underlay_month: 11, status: 'validated', total_kwh: 500, source_system: 'manual', ...columns }
  await db.query(`insert into public.billing_underlays(${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
  return row.id as string
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(readMigration('20261222050000_prod_value_constraints_alignment.sql'))
  await db.exec(readMigration('20261223820000_billing_underlay_corrections.sql'))
  // Registren som triggrarna slår upp i fylls av migreringarna, inte av schemafångsten.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql', '20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await db.exec(`alter role service_role with bypassrls;
    alter table public.normalized_metering_values enable always trigger billing_source_correction_journal;
    create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid, p_source uuid, p_transaction text) returns jsonb language sql as
      $f$ select contract from gridex_utilts_binding.contracts where (company_id, source_message_id, transaction_id) = (p_company, p_source, p_transaction) $f$;
    create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz) returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$;
    create or replace function gridex_billing_source.bases_v1(p_company uuid, p_values uuid[], p_precision boolean, p_capture boolean) returns jsonb language sql as
      $f$ select coalesce(jsonb_agg(jsonb_build_object('b', jsonb_build_object('qualified', true, 'quality', null, 'qualityEstablished', true, 'productCode', n.product_code, 'registerCode', n.register_code,
        'normalizedValueId', n.id, 'quantityKwh', n.quantity_kwh::text)) order by v.i), '[]') from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$;`)
  await seed(`insert into auth.users(id, email) values ($1, 'staff@example.test')`, [ACTOR])
  for (const [id, name] of [[A, 'Alfa'], [B, 'Beta']]) await seed(`insert into public.companies(id, name, status, is_active) values ($1, $2, 'active', true)`, [id, name])
  for (const who of [own, next, foreign]) {
    const start = who === next ? '2026-11-15' : '2026-01-01'
    await seed('insert into public.customers(id, company_id, customer_number) values ($1, $2, $3)', [who.id, who.company, who.id])
    if (who !== next) {
      await seed(`insert into public.customer_sites(id, company_id, customer_id) values ($1, $2, $3)`, [who.site, who.company, who.id])
      await seed('insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id) values ($1, $2, $3, $4, $4)', [who.point, who.company, who.id, who.site])
    }
    await seed(`insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, request_scope) values ($1, $2, $3, $4, $5, 'billing_underlay')`, [who.request, who.company, who.id, who.site, who.point])
    await seed(`insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, status, start_date) values ($1, $2, $3, $4, $5, 'active', $6)`, [who.supply, who.company, who.id, who.point, who.contract, start])
    await seed(`insert into public.customer_contracts(id, company_id, customer_id, metering_point_id, status, starts_at, contract_price_snapshot_id, price_area_used) values ($1, $2, $3, $4, $7, $6, $5, 'SE3')`, [who.contract, who.company, who.id, who.point, who.price, start, who === next ? 'draft' : 'active'])
    await seed(`insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, snapshot_json, snapshot_hash, valid_from, source) values ($1, $2, $3, $4, $5, '{"price_area":"SE3"}', repeat('a', 64), '2026-01-01', 'signature_prepare')`, [who.price, who.company, who.id, who.contract, VERSION])
  }
  await seed(`insert into public.price_plan_versions(id, company_id, price_plan_id, version_number, status, locked_at, content_sha256) values ($1, $2, $3, 1, 'active', now(), repeat('a', 64))`, [VERSION, A, PLAN])
  await seed(`insert into public.billing_export_runs(id, company_id, period_month) values ($1, $2, '2026-11')`, [RUN, A])
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await supplyTo(own, next)
  await db.exec(`set session_replication_role = replica;
    delete from gridex_billing_source.correction_journal; delete from gridex_billing_source.underlay_bindings; delete from gridex_e66_intake.billing_calendar_receipts;
    delete from public.billing_underlay_items; delete from public.billing_underlay_events; delete from public.billing_underlays; delete from public.customer_operation_tasks;
    delete from public.normalized_metering_values; delete from public.metering_values; delete from public.customer_invoices; delete from public.invoice_export_items;
    delete from public.partner_exports; delete from public.billing_export_run_items; delete from public.pricing_runs; delete from public.billing_period_locks;
    delete from public.billing_import_rows; delete from public.billing_import_batches; delete from gridex_invoice_file_archive.period_reconciliations; delete from gridex_e66_intake.work;
    set session_replication_role = origin`)
})

describe('rättelse innan underlaget är fakturerat, exporterat eller låst', () => {
  it('det nya mottagna underlaget är det enda levande, det gamla finns kvar med orsak, och en omkörning ändrar inget', async () => {
    const first = await deliver(whole(500))
    const { message, underlay: corrected } = await deliver(whole(11))
    expect(await live()).toEqual([{ id: corrected.id, kwh: 11, source: 'ediel_utilts' }])
    expect(await underlay(first.underlay.id)).toMatchObject({ status: 'failed', total_kwh: 500, readiness_status: 'blocked', billing_block_reason: 'billing_underlay_replaced',
      metadata: { billing_replacement: { state: 'replaced', byUnderlayId: corrected.id, reason: 'newer_metering_values', previousStatus: 'received', totalKwh: 500 } } })
    expect(await rows('select event_type, metadata->>\'by_underlay_id\' by, created_by from public.billing_underlay_events')).toEqual([{ event_type: 'underlay_replaced', by: corrected.id, created_by: ACTOR }])
    expect(await tasks()).toEqual([])
    const before = await rows('select * from public.billing_underlays order by id')
    expect((await consume(message)).id).toBe(corrected.id)
    expect((await consume(first.message)).id).toBe(first.underlay.id)
    expect(await rows('select * from public.billing_underlays order by id')).toEqual(before)
    // Och en andra rättelse ersätter den första.
    await deliver(whole(12))
    expect(await billed()).toBe(12)
    expect(await live()).toHaveLength(1)
  }, LIMIT)

  it('ett färdigt månadsunderlag ersätts, och omräkningen fakturerar den nya mängden en gång', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    expect(await live()).toEqual([{ id: ready, kwh: 500, source: 'normalized_metering_values' }])
    const { underlay: corrected } = await deliver(whole(11))
    expect(await live()).toEqual([{ id: corrected.id, kwh: 11, source: 'ediel_utilts' }])
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'recalculate', existing: ready, corrected: corrected.id, was: 500, now: 11 }])
    const [recalculated] = await calculate([month])
    expect(recalculated).not.toBe(ready)
    expect(await live()).toEqual([{ id: recalculated, kwh: 11, source: 'normalized_metering_values' }])
    expect((await underlay(corrected.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: recalculated })
    expect(await tasks()).toMatchObject([{ status: 'done' }])
    // Månadskörningen går var sjätte timme: samma värden ger samma rad.
    expect(await calculate([month])).toEqual([recalculated])
    expect(await billed()).toBe(11)
    // Det gamla underlagets rader och källbindning är orörda.
    expect(await one('select count(*)::int n from public.billing_underlay_items where billing_underlay_id = $1', [ready])).toEqual({ n: 1 })
    expect(await one('select exact_total_kwh::float8 kwh from gridex_billing_source.underlay_bindings where underlay_id = $1', [ready])).toEqual({ kwh: 500 })
  }, LIMIT)

  it('ett ofärdigt månadsunderlag stoppar inte meddelandet', async () => {
    const [blocked] = await calculate([{ ...month, ready: false }])
    const { underlay: received } = await deliver(whole(500))
    expect(await live()).toEqual([{ id: received.id, kwh: 500, source: 'ediel_utilts' }])
    expect((await underlay(blocked)).billing_block_reason).toBe('billing_underlay_replaced')
    await calculate([month])
    expect(await live()).toMatchObject([{ kwh: 500, source: 'normalized_metering_values' }])
    expect(await tasks()).toEqual([])
  }, LIMIT)

  it('samma mängd en gång till ändrar inte ett färdigt månadsunderlag', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    const before = await underlay(ready)
    const { underlay: again } = await deliver(whole(500))
    expect(await underlay(ready)).toEqual(before)
    expect((await underlay(again.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: ready, reason: 'already_included' })
    expect(await billed()).toBe(500)
    expect(await tasks()).toEqual([])
  }, LIMIT)
})

describe('underlaget är redan fakturerat, exporterat eller låst', () => {
  const cases: [string, string, (id: string) => Promise<unknown>][] = [
    ['fakturautkast', 'invoiced', (id) => seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, status) values ($1, $2, $3, 'r', 'draft')`, [A, own.id, id])],
    ['fakturarad', 'invoiced', (id) => seed(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id) values ($1, $2, $3)`, [A, RUN, id])],
    ['export till partner', 'exported', (id) => seed(`insert into public.partner_exports(company_id, billing_underlay_id, target_system) values ($1, $2, 'partner')`, [A, id])],
    ['klar rad i en exportkörning', 'exported', (id) => seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'ready')`, [A, RUN, id])],
    ['låst underlag', 'locked', (id) => seed('update public.billing_underlays set invoice_export_locked_at = now() where id = $1', [id])],
    ['låst pris', 'locked', (id) => seed(`insert into public.pricing_runs(company_id, billing_underlay_id, status) values ($1, $2, 'locked')`, [A, id])],
    ['låst fakturaperiod', 'locked', () => seed(`insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ($1, 2026, 11, 'locked')`, [A])],
  ]
  it.each(cases)('%s: underlaget är orört, uppgiften sparas och en person får båda mängderna', async (_name, reason, bind) => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await bind(ready)
    const before = await underlay(ready)
    const { message, underlay: corrected } = await deliver(whole(11))
    expect(corrected).toMatchObject({ status: 'failed', total_kwh: 11, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await underlay(ready)).toEqual(before)
    expect(await live()).toMatchObject([{ id: ready, kwh: 500 }])
    const [task, ...others] = await tasks()
    expect(others).toEqual([])
    expect(task).toMatchObject({ status: 'open', reason, existing: ready, corrected: corrected.id, was: 500, now: 11 })
    expect(task.description).toContain('500 kWh för 2026-11-01 00:00 till 2026-12-01 00:00')
    expect(task.description).toContain('11 kWh')
    // Omsändning och en ännu nyare rättelse: fortfarande en uppgift, nu med den senaste mängden.
    expect((await consume(message)).id).toBe(corrected.id)
    expect(await tasks()).toHaveLength(1)
    const { underlay: latest } = await deliver(whole(12))
    expect(await tasks()).toMatchObject([{ status: 'open', reason, corrected: latest.id, was: 500, now: 12 }])
    expect(await underlay(ready)).toEqual(before)
    // Omräkningen rör inte heller det fakturerade underlaget.
    await expect(calculate([month])).rejects.toThrow('billing_source_finalized_underlay_requires_correction')
    expect(await billed()).toBe(500)
  }, LIMIT)

  it('en blockerad rad i en exportkörning och ett avbrutet utkast räknas inte som fakturering', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await seed(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'blocked')`, [A, RUN, ready])
    await seed(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference, status) values ($1, $2, $3, 'r', 'cancelled')`, [A, own.id, ready])
    await deliver(whole(11))
    expect(await billed()).toBe(11)
  }, LIMIT)

  it('ett exporterat importunderlag med samma mängd ger ingen uppgift', async () => {
    const imported = await manual({ status: 'received', exported_at: new Date().toISOString() })
    const { underlay: same } = await deliver(whole(500))
    expect((await underlay(same.id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: imported })
    expect(await tasks()).toEqual([])
    expect(await billed()).toBe(500)
  }, LIMIT)
})

describe('samtidighet och ordning', () => {
  it('ett äldre svar som blir klart sent ersätter inte det nyare', async () => {
    const older = await receive(whole(500))
    const { underlay: newer } = await deliver(whole(11))
    const late = await consume(older)
    expect(late).toMatchObject({ status: 'failed', billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await live()).toMatchObject([{ id: newer.id, kwh: 11 }])
    await calculate([month])
    expect(await billed()).toBe(11)
    expect((await underlay(late.id)).billing_block_reason).toBe('billing_underlay_replaced')
  }, LIMIT)

  it('en export som hann läsa det gamla underlaget nekas när rättelsen är sparad', async () => {
    await deliver(whole(500))
    const [ready] = await calculate([month])
    await deliver(whole(11))
    const refused = { code: '23514', message: 'billing_underlay_replaced' }
    const as = async (sql: string, params: unknown[]) => {
      // Tabellens övriga skrivspärrar har egna prov; här gäller bara den nya.
      const table = /into ([a-z_.]+)/.exec(sql)![1]
      await db.exec(`alter table ${table} disable trigger user; alter table ${table} enable trigger billing_underlay_replaced_guard`)
      try { return await db.query(sql, params) } finally { await db.exec(`alter table ${table} enable trigger user`) }
    }
    await expect(as(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system) values ($1, $2, $3, 'partner')`, [A, own.id, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'ready')`, [A, RUN, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.customer_invoices(company_id, customer_id, billing_underlay_id, invoice_reference) values ($1, $2, $3, 'r')`, [A, own.id, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id) values ($1, $2, $3)`, [A, RUN, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into public.pricing_runs(company_id, billing_underlay_id, status) values ($1, $2, 'locked')`, [A, ready])).rejects.toMatchObject(refused)
    await expect(as(`insert into gridex_invoice_groups.sources(company_id, billing_underlay_id, invoice_id, snapshot) values ($1, $2, gen_random_uuid(), '{}')`, [A, ready])).rejects.toMatchObject(refused)
    // Den blockerade raden i en exportrapport är tillåten, och underlaget kan inte väckas igen.
    await as(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'blocked')`, [A, RUN, ready])
    await expect(db.query(`update public.billing_underlays set status = 'validated' where id = $1`, [ready])).rejects.toMatchObject(refused)
    expect(await billed()).toBe(11)
  }, LIMIT)
})

describe('delar av månaden', () => {
  it('en rättad dag i en månad tappar inga andra dagar', async () => {
    await deliver(daily(1, 30, 10))
    const [ready] = await calculate([month])
    const { underlay: oneDay } = await deliver(daily(28, 28, 4))
    // Månadsunderlaget ligger kvar med alla dagar men stoppas av rättelsejournalen tills det räknats om.
    expect(await live()).toMatchObject([{ id: ready, kwh: 300 }])
    expect(await one('select count(*)::int n from gridex_billing_source.correction_journal where underlay_id = $1', [ready])).toEqual({ n: 1 })
    expect(await tasks()).toMatchObject([{ status: 'open', reason: 'partial', existing: ready, was: 300, now: 4 }])
    const [recalculated] = await calculate([month])
    expect(await live()).toMatchObject([{ id: recalculated, kwh: 294 }])
    expect((await underlay(ready)).metadata.billing_replacement).toMatchObject({ byUnderlayId: recalculated, reason: 'corrected_metering_values' })
    expect((await underlay(oneDay.id)).billing_block_reason).toBe('billing_underlay_replaced')
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('två svar för var sin del av månaden: inga dagar tappas och månaden faktureras en gång', async () => {
    const { underlay: first } = await deliver(daily(1, 14, 10))
    const { underlay: second } = await deliver(daily(15, 30, 20))
    expect(second).toMatchObject({ status: 'failed', total_kwh: 320, billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await live()).toMatchObject([{ id: first.id, kwh: 140 }])
    expect(await tasks()).toEqual([])
    const [ready] = await calculate([month])
    expect(await live()).toMatchObject([{ id: ready, kwh: 460 }])
    for (const id of [first.id, second.id]) expect((await underlay(id)).metadata.billing_replacement).toMatchObject({ state: 'replaced', byUnderlayId: ready })
  }, LIMIT)

  it('en rättelse av bara ett register ersätter inte summan av båda', async () => {
    const both = await deliver([...daily(1, 30, 10), ...daily(1, 30, 5, NIGHT)])
    expect(both.underlay.total_kwh).toBe(450)
    const { underlay: night } = await deliver(daily(1, 30, 1, NIGHT))
    expect(await live()).toMatchObject([{ id: both.underlay.id, kwh: 450 }])
    expect(night).toMatchObject({ status: 'failed', total_kwh: 30 })
  }, LIMIT)

  it('ett nytt prisår delar månaden: två underlag ersätter ett, även när det redan var färdigt', async () => {
    await deliver(daily(1, 30, 10))
    const [before] = await calculate([month])
    const halves = await calculate([{ from: day(1), until: day(15) }, { from: day(15), until: day(1, 12) }])
    expect((await live()).map((row) => [row.id, row.kwh])).toEqual([[halves[0], 140], [halves[1], 160]])
    expect((await underlay(before)).billing_block_reason).toBe('billing_underlay_replaced')
    // Bara ena halvan är klar: det gamla ligger kvar och mätpunkten hålls, i stället för att dagar tappas.
    await expect(calculate([month, { from: day(1), until: day(15), ready: false }])).rejects.toMatchObject({ code: '23P01' })
    expect(await billed()).toBe(300)
  }, LIMIT)

  it('leverantörsbyte mitt i månaden: den nya kundens uppgift rör inte den tidigare kundens underlag', async () => {
    await deliver(daily(1, 14, 10))
    const [previous] = await calculate([{ from: day(1), until: day(15) }])
    const before = await underlay(previous)
    await supplyTo(next, own)
    const { underlay: received } = await deliver(daily(15, 30, 20), { who: next })
    expect(received).toMatchObject({ customer_id: next.id, status: 'failed', billing_block_reason: 'billing_underlay_awaiting_month' })
    expect(await underlay(previous)).toEqual(before)
    expect(await tasks()).toEqual([])
    await calculate([{ from: day(15), until: day(1, 12), who: next }])
    expect((await live()).map((row) => row.kwh)).toEqual([140, 320])
    expect((await underlay(received.id)).billing_block_reason).toBe('billing_underlay_replaced')
  }, LIMIT)

  it('ett ofullständigt månadsunderlag ersätter inte mottagna värden', async () => {
    const { underlay: received } = await deliver(whole(500))
    await expect(calculate([{ ...month, ready: false }])).rejects.toMatchObject({ code: '23P01' })
    expect(await live()).toMatchObject([{ id: received.id, kwh: 500 }])
  }, LIMIT)
})

describe('importerade och manuella underlag', () => {
  it('en hel nyare månad ersätter importen, och en person får veta att månaden ska räknas om', async () => {
    const imported = await manual()
    const { underlay: received } = await deliver(whole(11))
    expect(await live()).toMatchObject([{ id: received.id, kwh: 11 }])
    expect(await tasks()).toMatchObject([{ reason: 'recalculate', existing: imported, was: 500, now: 11 }])
    await calculate([month])
    expect(await billed()).toBe(11)
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('en delvis nyare månad stoppar importen från export men behåller dess dagar', async () => {
    const imported = await manual()
    await deliver(daily(1, 10, 4))
    expect(await underlay(imported)).toMatchObject({ status: 'pending', total_kwh: 500, billing_block_reason: 'billing_underlay_correction_review_required', metadata: { billing_correction_review: { previousStatus: 'validated' } } })
    expect(await tasks()).toMatchObject([{ reason: 'partial', existing: imported, was: 500, now: 40 }])
    await expect(db.query(`insert into public.partner_exports(company_id, customer_id, billing_underlay_id, target_system) values ($1, $2, $3, 'partner')`, [A, own.id, imported])).rejects.toThrow('billing_underlay_correction_review_required')
    // När hela månaden finns som kvalificerade mätvärden ersätter månadsunderlaget den inaktuella importen.
    await deliver(daily(11, 30, 4))
    const [ready] = await calculate([month])
    expect(await live()).toEqual([{ id: ready, kwh: 120, source: 'normalized_metering_values' }])
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  }, LIMIT)

  it('månadskörningen gissar inte att en persons import är inaktuell', async () => {
    const imported = await manual()
    await receive(whole(11))
    await expect(calculate([month])).rejects.toMatchObject({ code: '23P01' })
    expect(await live()).toMatchObject([{ id: imported, kwh: 500 }])
  }, LIMIT)

  it('en ny import ovanpå ett levande underlag avvisas rad för rad och ändrar inget', async () => {
    const { underlay: received } = await deliver(whole(500))
    const before = await underlay(received.id)
    const row = (n: number, m: number) => ({ row_number: n, underlay: { customer_id: own.id, metering_point_id: own.point, underlay_year: 2026, underlay_month: m, status: 'received', total_kwh: 9 } })
    expect(await service('select public.gridex_import_billing_underlays_v1($1, $2, $3, $4) r', [A, ACTOR, '{}', JSON.stringify([row(1, 11), row(2, 12)])])).toMatchObject({ imported: 1, failed: 1 })
    expect(await underlay(received.id)).toEqual(before)
    await expect(manual({ total_kwh: 9 })).rejects.toMatchObject({ code: '23P01', constraint: 'billing_underlays_live_period_excl' })
  }, LIMIT)
})

it('ett blandat E66 som ersätter ett tidigare underlag lämnar ett levande', async () => {
  const { underlay: predecessor } = await deliver(whole(500))
  const message = await receive(whole(11))
  const skipped = { ...message.contract, billing: { ...(message.contract.billing as Row), capability: 'skip' } }
  await seed('update gridex_utilts_binding.contracts set contract = $1 where source_message_id = $2', [JSON.stringify(skipped), message.id])
  await seed(`insert into gridex_e66_intake.work(source_id, reception_id, company_id, environment, mailbox_id, mail_id, payload_sha256, phase) values ($1, gen_random_uuid(), $2, 'test', gen_random_uuid(), gen_random_uuid(), repeat('a', 64), 'mixed_qualified')`, [message.id, A])
  const admission = { contracts: [message.contract], context: message.contract.billing, requestedFrom: NOVEMBER[0], requestedUntil: NOVEMBER[1], basisHashes: [] }
  await db.exec('begin')
  try {
    await db.exec(`create or replace function gridex_e66_intake.mixed_billing_admission_v2(p_company uuid, p_source uuid, p_actor uuid, p_previous uuid) returns jsonb language sql as $f$ select '${JSON.stringify(admission)}'::jsonb $f$`)
    const fresh = (await one<{ r: Row }>('select to_jsonb(gridex_e66_intake.consume_owned_utilts_billing_v2($1, $2, $3, $4, $5)) r', [A, message.id, ACTOR, JSON.stringify([skipped]), predecessor.id])).r
    expect(await live()).toEqual([{ id: fresh.id, kwh: 11, source: 'ediel_utilts' }])
    expect((await underlay(predecessor.id)).metadata.billing_replacement).toMatchObject({ byUnderlayId: fresh.id })
  } finally { await db.exec('rollback') }
}, LIMIT)

it('ett annat bolags underlag och uppgifter rörs aldrig', async () => {
  const { underlay: other } = await deliver(whole(700), { who: foreign })
  const before = await underlay(other.id)
  await deliver(whole(500))
  await deliver(whole(11))
  await calculate([month])
  expect(await underlay(other.id)).toEqual(before)
  expect(await billed()).toBe(11)
}, LIMIT)

it('en ersatt rad hindrar inte att månaden stängs, en ofärdig gör det', async () => {
  await deliver(whole(500))
  const [ready] = await calculate([month])
  const file = uuid(0x50000)
  await seed(`insert into public.invoice_export_items(company_id, export_run_id, billing_underlay_id, status) values ($1, $2, $3, 'sent')`, [A, RUN, ready])
  await seed(`insert into gridex_invoice_file_archive.period_reconciliations(company_id, file_id, billing_month, actor_id) values ($1, $2, '2026-11', $3)`, [A, file, ACTOR])
  const reconcile = async () => {
    await service('select public.gridex_reconcile_invoice_export_period_v1($1, $2) r', [A, file])
    return one('select status, reason from gridex_invoice_file_archive.period_reconciliations where file_id = $1', [file])
  }
  await deliver(whole(11))
  expect(await reconcile()).toEqual({ status: 'incomplete', reason: 'underlays_not_ready_or_exported' })
  await seed(`update public.billing_underlays set billing_block_reason = 'billing_underlay_replaced' where billing_block_reason = 'billing_underlay_awaiting_month'`)
  // Villkoret är uppfyllt; själva låset har egna prov.
  expect((await reconcile())?.reason).not.toBe('underlays_not_ready_or_exported')
}, LIMIT)

it('spärren är oförändrad och de nya funktionerna är inte anropbara utifrån', async () => {
  expect(await one(`select pg_get_constraintdef(oid) like 'EXCLUDE USING gist (metering_point_id WITH =, energy_direction WITH =,%' ok from pg_constraint where conname = 'billing_underlays_live_period_excl'`)).toEqual({ ok: true })
  expect(await rows(`select p.proname from pg_proc p, unnest(array['anon','authenticated','service_role']) r(name) where p.pronamespace = 'gridex_billing_source'::regnamespace
    and p.proname in ('settle_source_underlay_v1','replace_underlay_v1','open_correction_task_v1','replace_before_batch_v1','name_replacements_v1','underlay_finance_hold_v1','refuse_replaced_underlay_v1')
    and has_function_privilege(r.name, p.oid, 'execute')`)).toEqual([])
  expect(await rows(`select r.name from unnest(array['anon','authenticated']) r(name) where has_function_privilege(r.name, 'public.gridex_consume_utilts_billing_v1(uuid,uuid,uuid,jsonb)', 'execute')`)).toEqual([])
}, LIMIT)
