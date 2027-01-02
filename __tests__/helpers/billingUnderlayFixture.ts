// Underlagens gemensamma prov: hela supabase/schema.sql plus 20261222050000 och 20261223820000 i PGlite.
// Utbytta gränser, som har egna prov: läsningen av originalmeddelandets bindning
// (stored_contract_v1) och källans och leveransens kvalificering (bases_v1, billing_supply_basis_v1).
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { newestDeliveries } from '@/lib/billing/newestDeliveries'
import { readMigration } from './canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './forwardMigration'

export type Row = Record<string, unknown>
export const uuid = (n: number) => `82000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
export const A = uuid(1), B = uuid(2), ACTOR = uuid(3), PLAN = uuid(5), VERSION = uuid(6), RUN = uuid(7)
export const customer = (n: number) => ({ company: A, id: uuid(n), site: uuid(n + 1), point: uuid(n + 2), request: uuid(n + 3), supply: uuid(n + 4), contract: uuid(n + 5), price: uuid(n + 6) })
export const own = customer(0x100)
/** Ny kund på samma mätpunkt efter ett leverantörsbyte. */
export const next = { ...customer(0x200), site: own.site, point: own.point }
export const foreign = { ...customer(0x300), company: B }
export const sha = (value: string) => createHash('sha256').update(value).digest('hex')
export const PRODUCT = '8716867000030', NIGHT = 'NATT'
/** Midnatt svensk tid: vintertid i november 2026. */
export const day = (n: number, month = 11) => new Date(Date.UTC(2026, month - 1, n) - 3_600_000).toISOString()
export const NOVEMBER = [day(1), day(1, 12)] as const
export const LIMIT = 30_000

export let db: PGlite
export let serial = 0
export const rows = async <T = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
export const one = async <T = Row>(sql: string, params: unknown[] = []) => (await rows<T>(sql, params))[0]
export async function seed(sql: string, params: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, params) } finally { await db.exec('set session_replication_role = origin') }
}
export async function service<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role`)
  try {
    const result = await db.query<{ r: T }>(sql, params)
    await db.exec('commit')
    return result.rows[0].r
  } catch (error) { await db.exec('rollback'); throw error }
}

export type Reading = { from: string; until: string; kwh: number; register?: string }
export type Direction = 'consumption' | 'production'
/** code: fält 513 i meddelandet, null när fältet saknas. stored: riktningen som observationen sparades med. */
export type Receipt = { who?: typeof own; meter?: boolean; code?: string | null; stored?: Direction }
export type Message = { id: string; transaction: string; contract: Row; readings: Reading[]; who: typeof own; stored: Direction }
/** Ett mottaget och bundet E66. Mätvärdena sparas som konsumtionen gör: äldre rad ersatt, ny gällande. */
export async function receive(readings: Reading[], { who = own, meter = true, code = 'E17', stored = code === 'E18' ? 'production' : 'consumption' }: Receipt = {}): Promise<Message> {
  const n = ++serial, id = uuid(0x10000 + n), transaction = `TX${n}`
  const observations = readings.map((reading, ordinal) => ({ ordinal, sourceOrdinal: ordinal, quantity: String(reading.kwh), periodStart: reading.from, periodEnd: reading.until,
    unit: 'kWh', direction: stored, registerCode: reading.register ?? null, productCode: PRODUCT }))
  const start = readings[0].from, end = readings[readings.length - 1].until
  const contract = { version: 2, companyId: who.company, environment: 'test', messageCode: 'E66', transactionId: transaction, observations,
    billing: { capability: 'write', requestScope: 'billing_underlay', customerId: who.id, siteId: who.site, customerSiteId: who.site, meteringPointId: who.point, gridOwnerId: null,
      sourceRequestId: who.request, periodStart: start, periodEnd: end, month: 11, year: 2026, status: 'received', sourceSystem: 'ediel_utilts', currency: 'SEK' },
    billingContributionOrdinals: observations.map((o) => o.ordinal) }
  await seed(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload) values ($1, $2, 'inbound', 'UTILTS', 'E66', 'test', $3)`, [id, who.company,
    `UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+${n}+9+AB'IDE+24+${transaction}'LOC+172+735999260731000007::9'CCI+++E02::260'CAV+E01::260'${code ? `CCI+++E12::260'CAV+${code}::260'` : ''}SEQ++1'UNT+9+1'`])
  // Varje nytt meddelande är nyare än det förra, som i nätägarens registreringstid.
  await seed(`insert into public.meter_reading_series(company_id, source_ediel_message_id, source_transaction_reference, dedupe_key, message_code, latest_update_date) values ($1, $2, $3, $3, 'E66', timestamptz '2026-12-01' + $4::int * interval '1 minute')`, [who.company, id, transaction, n])
  await seed(`insert into public.ediel_ack_transaction_results(company_id, environment, source_message_id, source_transaction_id, syntax_result, guide_validation_result, processability_result, disposition, persistence_status, planned_response_type)
    values ($1, 'test', $2, $3, 'positive', 'positive', 'positive', 'accepted', 'persisted', 'positive_aperak')`, [who.company, id, transaction])
  await seed(`insert into gridex_utilts_binding.contracts(series_id, company_id, environment, source_message_id, transaction_id, contract_version, contract, contract_hash) values (gen_random_uuid(), $1, 'test', $2, $3, 2, $4, $5)`,
    [who.company, id, transaction, JSON.stringify(contract), sha(id)])
  const message = { id, transaction, contract, readings, who, stored }
  if (meter) await storeValues(message)
  return message
}
export async function storeValues({ id, transaction, readings, who, stored }: Message) {
  for (const reading of readings) {
    const key = [who.company, who.point, reading.from, reading.until, reading.register ?? 'default-register', PRODUCT, stored, 'kWh'].join('|')
    const value = uuid(0x20000 + ++serial), normalized = uuid(0x30000 + serial)
    const prior = await one<{ id: string; kwh: number }>(`select id, value_kwh::float8 kwh from public.metering_values where canonical_dedupe_key = $1 and is_current`, [key])
    const link = (metering: string, projection: string) => seed(`insert into public.metering_value_sources(company_id, metering_value_id, normalized_metering_value_id, source_ediel_message_id, source_transaction_reference) values ($1, $2, $3, $4, $5)`,
      [who.company, metering, projection, id, transaction])
    if (prior?.kwh === reading.kwh) {
      await link(prior.id, (await one<{ id: string }>('select id from public.normalized_metering_values where source_metering_value_id = $1', [prior.id])).id)
      continue
    }
    await seed(`update public.metering_values set is_current = false, revision_status = 'replaced' where id = $1`, [prior?.id ?? null])
    await seed(`update public.normalized_metering_values set revision_status = 'replaced' where source_metering_value_id = $1`, [prior?.id ?? null])
    await seed(`insert into public.metering_values(id, company_id, customer_id, metering_point_id, value_kwh, period_start, period_end, read_at, canonical_dedupe_key, source_message_id, source_transaction_id, register_code) values ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz, $8, $9::uuid, $9::uuid::text, $10)`,
      [value, who.company, who.id, who.point, reading.kwh, reading.from, reading.until, key, id, reading.register ?? null])
    // billing_source_correction_journal är alltid på: rättelsen av ett låst underlags värde journalförs av den verkliga triggern.
    await seed(`insert into public.normalized_metering_values(id, company_id, customer_id, site_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, source_type, source_message_id, source_metering_value_id, previous_value_id, billing_status, billing_gate_status, product_code, register_code, source_transaction_reference, direction)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ediel_utilts', $10, $11, $12, 'billable', 'eligible', $13, $14, $15, $16)`,
    [normalized, who.company, who.id, who.site, who.point, who.supply, reading.from, reading.until, reading.kwh, id, value, prior?.id ?? null, PRODUCT, reading.register ?? null, `${id}|${reading.register ?? ''}`, stored])
    await link(value, normalized)
  }
}
export const consume = (message: Message) => service<Row>('select to_jsonb(public.gridex_consume_utilts_billing_v1($1, $2, $3, $4)) r',
  [message.who.company, message.id, ACTOR, JSON.stringify([message.contract])])
export const deliver = async (readings: Reading[], options?: Parameters<typeof receive>[1]) => { const message = await receive(readings, options); return { message, underlay: await consume(message) } }
export const whole = (kwh: number): Reading[] => [{ from: NOVEMBER[0], until: NOVEMBER[1], kwh }]
/** Dygnsvärden från och med dag a till och med dag b. */
export const daily = (a: number, b: number, kwh: number, register?: string): Reading[] => Array.from({ length: b - a + 1 }, (_, i) => ({ from: day(a + i), until: day(a + i + 1), kwh, register }))

export type Segment = { priceArea?: string; pricePlanVersionId?: string; from: string; until: string; who?: typeof own; ready?: boolean; direction?: Direction }
/** Månadskörningens kommandon, byggda av de gällande normaliserade värdena med månadskörningens eget urval. */
export async function calculate(segments: Segment[]) {
  const commands = []
  for (const { from, until, who = own, ready = true, direction = 'consumption', pricePlanVersionId = VERSION, priceArea = 'SE3' } of segments) {
    const current = await rows<{ id: string; q: string; s: string; e: string; r: string | null; period_start: string; period_end: string }>(`select id, direction, register_code, product_code, metering_point_id, to_char(period_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') period_start, to_char(period_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') period_end, quantity_kwh::text q, period_start::text s, period_end::text e, register_code r from public.normalized_metering_values
      where company_id = $6 and metering_point_id = $1 and customer_id = $2 and revision_status = 'current' and period_start >= $3 and period_end <= $4 and direction = $5 order by normalized_metering_values.period_start`, [who.point, who.id, from, until, direction, who.company])
    const values = await newestDeliveries(current, async (ids) => new Map(Object.entries(await service<Record<string, string>>('select public.gridex_read_metering_value_versions_v1($1, $2) r', [who.company, ids]))))
    const total = values.reduce((sum, value) => sum + Number(value.q), 0)
    commands.push({
      underlay: { customer_id: who.id, site_id: who.site, customer_site_id: who.site, metering_point_id: who.point, supply_period_id: who.supply, contract_id: who.contract, customer_contract_id: who.contract,
        pricing_snapshot_id: who.price, contract_price_snapshot_id: who.price, price_plan_version_id: pricePlanVersionId, pricing_snapshot: { price_area: priceArea }, price_area: priceArea, energy_direction: direction, settlement_type: direction === 'production' ? 'credit_invoice' : 'invoice',
        underlay_year: 2026, underlay_month: 11, billing_period_start: from, billing_period_end: until, status: ready ? 'validated' : 'pending', readiness_status: ready ? 'ready' : 'blocked',
        total_kwh: ready ? total : 0, source_system: 'normalized_metering_values', payload: { energy_direction: direction, settlement_type: direction === 'production' ? 'credit_invoice' : 'invoice' } },
      items: ready ? values.map((value) => ({ source_normalized_metering_value_id: value.id, customer_id: who.id, metering_point_id: who.point, period_start: value.s, period_end: value.e, quantity: Number(value.q), quantity_kwh: Number(value.q),
        unit: 'kWh', product_code: PRODUCT, register_code: value.r, energy_direction: direction, settlement_type: direction === 'production' ? 'credit_invoice' : 'invoice', status: 'ready_for_pricing', warnings: [], metadata: {} })) : [],
    })
  }
  return service<string[]>('select public.gridex_store_billing_underlay_batch($1, $2, $3) r', [segments[0].who?.company ?? A, JSON.stringify(commands), ACTOR])
}
export const month: Segment = { from: NOVEMBER[0], until: NOVEMBER[1] }

/** Mätpunkten går över från en kund till en annan. */
export async function supplyTo(to: typeof own, from: typeof own) {
  await seed(`update public.customer_contracts set status = 'draft' where id = $1`, [from.contract])
  await seed(`update public.customer_contracts set status = 'active' where id = $1`, [to.contract])
  await seed('update public.metering_points set customer_id = $1 where id = $2', [to.id, to.point])
  await seed('update public.customer_sites set customer_id = $1 where id = $2', [to.id, to.site])
}

export const underlay = (id: unknown) => one<Row & { metadata: { billing_replacement?: Row } }>('select to_jsonb(u) - array[\'updated_at\'] u from public.billing_underlays u where id = $1', [id]).then((row) => (row as unknown as { u: Row & { metadata: { billing_replacement?: Row } } }).u)
export const live = () => rows<{ id: string; kwh: number; source: string }>(`select id, total_kwh::float8 kwh, source_system source from public.billing_underlays
  where company_id = $1 and status in ('pending','received','validated','exported') order by billing_period_start, id`, [A])
export const billed = async () => (await live()).reduce((sum, row) => sum + row.kwh, 0)
export const tasks = () => rows<{ status: string; reason: string; existing: string; corrected: string; was: number; now: number; description: string }>(`select status, metadata->>'reason' reason, metadata->>'billingUnderlayId' existing, metadata->>'correctedUnderlayId' corrected,
  (metadata->>'existingKwh')::float8 was, (metadata->>'correctedKwh')::float8 now, description from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review' order by created_at, id`)
/** Rader som läggs in av en person eller en fil, dagen före rättelsen. */
export async function manual(columns: Row = {}) {
  const row: Row = { id: uuid(0x40000 + ++serial), company_id: A, customer_id: own.id, site_id: own.site, metering_point_id: own.point, underlay_year: 2026, underlay_month: 11, status: 'validated', total_kwh: 500, source_system: 'manual', ...columns }
  await db.query(`insert into public.billing_underlays(${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
  return row.id as string
}

export async function bootUnderlayDatabase() {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20261222050000_prod_value_constraints_alignment')
  await applyForwardMigration(db, '20261223820000_billing_underlay_corrections')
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
        'version', 1, 'reason', null, 'normalizedValueId', n.id, 'sourceMessageId', n.source_message_id, 'quantityType', '136',
        'quantityKwh', gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i), '[]') from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$;`)
  await seed(`insert into auth.users(id, email) values ($1, 'staff@example.test')`, [ACTOR])
  for (const [id, name] of [[A, 'Alfa'], [B, 'Beta']]) await seed(`insert into public.companies(id, name, status, is_active) values ($1, $2, 'active', true)`, [id, name])
  // Utföraren hör till båda bolagen. Prov som behöver något annat ändrar raden själva.
  await seed(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active) values ($1, $3, 'member', 'active', true), ($2, $3, 'member', 'active', true)`, [A, B, ACTOR])
  for (const who of [own, next, foreign]) {
    const start = who === next ? '2026-11-15' : '2026-01-01'
    await seed('insert into public.customers(id, company_id, customer_number) values ($1, $2, $3)', [who.id, who.company, who.id])
    if (who !== next) {
      await seed(`insert into public.customer_sites(id, company_id, customer_id) values ($1, $2, $3)`, [who.site, who.company, who.id])
      await seed('insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, metering_point_id) values ($1, $2, $3, $4, $4, $5)', [who.point, who.company, who.id, who.site, who === own ? '735999000000000017' : '735999000000000024'])
    }
    await seed(`insert into public.grid_owner_data_requests(id, company_id, customer_id, site_id, metering_point_id, request_scope) values ($1, $2, $3, $4, $5, 'billing_underlay')`, [who.request, who.company, who.id, who.site, who.point])
    await seed(`insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, status, start_date) values ($1, $2, $3, $4, $5, 'active', $6)`, [who.supply, who.company, who.id, who.point, who.contract, start])
    await seed(`insert into public.customer_contracts(id, company_id, customer_id, metering_point_id, status, starts_at, contract_price_snapshot_id, price_area_used) values ($1, $2, $3, $4, $7, $6, $5, 'SE3')`, [who.contract, who.company, who.id, who.point, who.price, start, who === next ? 'draft' : 'active'])
    await seed(`insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, snapshot_json, snapshot_hash, valid_from, source) values ($1, $2, $3, $4, $5, '{"price_area":"SE3"}', repeat('a', 64), '2026-01-01', 'signature_prepare')`, [who.price, who.company, who.id, who.contract, VERSION])
  }
  await seed(`insert into public.price_plan_versions(id, company_id, price_plan_id, version_number, status, locked_at, content_sha256) values ($1, $2, $3, 1, 'active', now(), repeat('a', 64))`, [VERSION, A, PLAN])
  await seed(`insert into public.billing_export_runs(id, company_id, period_month) values ($1, $2, '2026-11')`, [RUN, A])
}
export async function closeUnderlayDatabase() { await db?.close() }
export async function resetUnderlays() {
  await supplyTo(own, next)
  await db.exec(`set session_replication_role = replica;
    delete from gridex_billing_source.correction_journal; delete from gridex_billing_source.underlay_bindings; delete from gridex_e66_intake.billing_calendar_receipts;
    delete from public.billing_underlay_items; delete from public.billing_underlay_events; delete from public.billing_underlays; delete from public.customer_operation_tasks;
    delete from public.metering_value_sources; delete from public.meter_reading_series; delete from public.normalized_metering_values; delete from public.metering_values; delete from public.customer_invoices; delete from public.invoice_export_items;
    delete from public.partner_exports; delete from public.billing_export_run_items; delete from public.pricing_runs; delete from public.billing_period_locks;
    delete from public.billing_import_rows; delete from public.billing_import_batches; delete from gridex_invoice_file_archive.period_reconciliations; delete from gridex_e66_intake.work;
    set session_replication_role = origin`)
}

