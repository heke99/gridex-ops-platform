import { annualProdatEvidence } from './helpers/annualProdatEvidence'
// Uppskattad förbrukning i databasen: vad som får sparas, och att varje period rättas en gång per ny värdeversion.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A, ACTOR, B, LIMIT, NOVEMBER, bootUnderlayDatabase, closeUnderlayDatabase, daily, day, db, deliver, next, one, own, resetUnderlays, rows, seed, service, tasks, uuid, type Row } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(db, '20270120680510_estimated_consumption_billing')
  await seed('update auth.users set email_confirmed_at = now()')
  await seed('insert into public.user_profiles(id) values ($1) on conflict do nothing', [ACTOR])
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(async () => {
  await resetUnderlays()
  await db.exec(`set session_replication_role = replica; delete from gridex_billing_source.consumption_estimates; delete from gridex_billing_source.estimate_corrections;
    delete from gridex_billing_source.estimate_correction_applications; delete from gridex_billing_source.annual_consumption_statements; delete from gridex_billing_source.estimate_settings; delete from public.pricing_preview_lines;
    update public.grid_owner_data_requests set request_scope = 'billing_underlay', sent_at = '2026-12-05', requested_period_start = null, requested_period_end = null; update public.customers set customer_type = 'private'; set session_replication_role = origin`)
})

const slots = (from: number, until: number, kwh: number) => Array.from({ length: until - from + 1 }, (_, i) => ({ period_start: day(from + i), period_end: day(from + i + 1), quantity_kwh: kwh }))
const estimate = (intervals: Row[], extra: Row = {}) => ({ customerId: own.id, meteringPointId: own.point, supplyPeriodId: own.supply, contractId: own.contract, periodStart: NOVEMBER[0], periodEnd: NOVEMBER[1],
  method: 'annual_consumption_profile', source: 'template', settingsRevision: 0, basis: { annualKwh: 5000 }, intervals, ...extra })
const save = (value: Row, company = A) => service<string>('select public.gridex_save_consumption_estimate_v1($1, $2, null) r', [company, JSON.stringify(value)])
async function store(id: string, estimated: Row[], extra: Row = {}, actor: string | null = ACTOR) {
  const values = await rows<{ id: string; q: string; s: string; e: string }>(`select id, quantity_kwh::text q, period_start::text s, period_end::text e from public.normalized_metering_values where metering_point_id = $1 and revision_status = 'current' order by period_start`, [own.point])
  const underlay = { customer_id: own.id, site_id: own.site, customer_site_id: own.site, metering_point_id: own.point, supply_period_id: own.supply, contract_id: own.contract, customer_contract_id: own.contract, pricing_snapshot_id: own.price,
    contract_price_snapshot_id: own.price, price_plan_version_id: uuid(6), pricing_snapshot: { price_area: 'SE3' }, price_area: 'SE3', energy_direction: 'consumption', settlement_type: 'invoice', underlay_year: 2026, underlay_month: 11,
    billing_period_start: NOVEMBER[0], billing_period_end: NOVEMBER[1], status: 'validated', readiness_status: 'ready', total_kwh: [...estimated.map((x) => Number(x.quantity_kwh)), ...values.map((x) => Number(x.q))].reduce((a, b) => a + b, 0),
    source_system: values.length ? 'normalized_metering_values+consumption_estimate' : 'consumption_estimate', payload: { estimate: { id }, billing_period_start_instant: NOVEMBER[0], billing_period_end_instant: NOVEMBER[1] }, ...extra }
  const item = { customer_id: own.id, metering_point_id: own.point, unit: 'kWh', energy_direction: underlay.energy_direction, settlement_type: underlay.settlement_type, status: 'ready_for_pricing', warnings: [], metadata: {} }
  const items = [...values.map((v) => ({ ...item, source_normalized_metering_value_id: v.id, source_table: 'normalized_metering_values', period_start: v.s, period_end: v.e, quantity: Number(v.q), quantity_kwh: Number(v.q), product_code: '8716867000030', register_code: null })),
    ...estimated.map((x) => ({ ...item, source_normalized_metering_value_id: null, source_table: 'consumption_estimate', period_start: x.period_start, period_end: x.period_end, quantity: x.quantity_kwh, quantity_kwh: x.quantity_kwh }))]
  return service<string>('select public.gridex_store_billing_underlay($1, $2, $3, $4) r', [A, JSON.stringify(underlay), JSON.stringify(items), actor])
}
/** Ett pris för underlaget, låst på samma sätt som låsfunktionen gör. */
let run = 0
async function price(underlay: string, lines: Array<{ amount: number; ref?: Row }>, lock = true) {
  const id = uuid(0x90000 + ++run)
  // En ny beräkning ersätter den förra som inte låstes.
  await seed(`update public.pricing_runs set status = 'superseded' where billing_underlay_id = $1 and status = 'success'`, [underlay])
  await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status) values ($1, $2, $3, $4, 'success')`, [id, A, underlay, own.id])
  for (const line of lines) await seed(`insert into public.pricing_preview_lines(company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit, amount_ex_vat, vat_rate, metadata) values ($1, $2, $3, 'base_price', 'El', 1, 'st', $4, 0.25, $5)`,
    [A, id, underlay, line.amount, JSON.stringify(line.ref ? { estimate_correction: line.ref } : {})])
  if (lock) await db.query(`update public.pricing_runs set status = 'locked' where id = $1`, [id])
  return id
}
const december = async (n = 0) => {
  const id = uuid(0xa0000 + n)
  await seed(`insert into public.billing_underlays(id, company_id, customer_id, metering_point_id, supply_period_id, contract_id, underlay_year, underlay_month, billing_period_start, billing_period_end, status, total_kwh, source_system, energy_direction, settlement_type)
    values ($1, $2, $3, $4, $5, $6, 2027, $7, make_date(2027, $7, 1), (make_date(2027, $7, 1) + interval '1 month')::date, 'validated', 100, 'normalized_metering_values', 'consumption', 'invoice')`, [id, A, own.id, own.point, own.supply, own.contract, n + 1])
  return id
}
const correct = async (original: string, key: string, amount: number) => {
  const values = await rows<{ id: string; q: number }>(`select id, quantity_kwh::float8 q from public.normalized_metering_values where metering_point_id = $1 and revision_status = 'current'`, [own.point])
  return service<{ id: string; revision: number; created: boolean }>('select public.gridex_save_estimate_correction_v1($1, $2, $3, $4, $5, $6, $7) r',
    [A, original, values.map((v) => v.id), key.repeat(64), values.reduce((s, v) => s + v.q, 0), JSON.stringify([{ vatRate: 0.25, amountExVat: amount }]), '{}'])
}
const pending = (underlay: string) => service<Array<Row>>('select public.gridex_read_estimate_corrections_for_underlay_v1($1, $2) r', [A, underlay])
const basis = (company = A) => service<Row>('select public.gridex_read_estimate_basis_v1($1, $2, $3, $4, $5) r', [company, own.id, own.point, NOVEMBER[0], NOVEMBER[1]])

describe('underlag på uppskattad förbrukning', () => {
  it('en hel månad utan mätvärden kan sparas och räknas som godkänd för pris', async () => {
    const part = slots(1, 30, 10)
    const id = await store(await save(estimate(part)), part)
    const [state] = await service<Row[]>('select public.gridex_read_billing_underlay_source_basis_v1($1, $2) r', [A, [id]])
    expect(state).toMatchObject({ qualified: true, totalKwh: '300', correctionRequired: false })
    // Samma körning igen ger samma underlag.
    expect(await store(await save(estimate(part)), part)).toBe(id)
  }, LIMIT)

  it.each(['self_billing', 'credit_invoice'])('solel får ingen uppskattning för %s, förbrukningen kan ändå faktureras', async settlement => {
    const part = slots(1, 30, 10)
    const estimateId = await save(estimate(part))
    await expect(store(estimateId, part, { energy_direction: 'production', settlement_type: settlement }))
      .rejects.toThrow('billing_underlay_estimate_mismatch')
    const underlayId = await store(estimateId, part)
    expect(await rows(`select id, energy_direction, total_kwh::float8 kwh from public.billing_underlays
      where company_id = $1 and customer_id = $2 and metering_point_id = $3`, [A, own.id, own.point]))
      .toEqual([{ id: underlayId, energy_direction: 'consumption', kwh: 300 }])
  }, LIMIT)

  it('riktiga dagar behålls och bara luckan uppskattas', async () => {
    await deliver(daily(1, 25, 4))
    await db.exec(`set session_replication_role = replica; delete from public.billing_underlays where source_system = 'ediel_utilts'; set session_replication_role = origin`)
    const part = slots(26, 30, 10)
    const id = await store(await save(estimate(part)), part)
    expect(await one('select total_kwh::float8 kwh from public.billing_underlays where id = $1', [id])).toEqual({ kwh: 150 })
    const overlap = slots(25, 30, 10)
    await expect(store(await save(estimate(overlap)), overlap)).rejects.toThrow('billing_underlay_estimate_coverage_mismatch')
  }, LIMIT)

  it('nekar rader som inte är den sparade uppskattningen, luckor och tid före leveransen', async () => {
    const part = slots(1, 30, 10), id = await save(estimate(part))
    await expect(store(id, slots(1, 30, 9))).rejects.toThrow('billing_underlay_estimate_items_mismatch')
    await expect(store(uuid(1), part)).rejects.toThrow('billing_underlay_estimate_mismatch')
    const gap = slots(2, 30, 10)
    await expect(store(await save(estimate(gap)), gap)).rejects.toThrow('billing_underlay_estimate_coverage_mismatch')
    await expect(save(estimate(slots(1, 30, 10), { periodStart: '2025-11-01T00:00:00Z' }))).rejects.toThrow('estimate_outside_supply')
    await expect(save(estimate(part), B)).rejects.toThrow('estimate_outside_supply')
  }, LIMIT)
})

describe('förutsättningar', () => {
  it('privatkund får schablonen, företag måste ha en uppgift eller en bekräftad schablon', async () => {
    expect(await basis()).toMatchObject({ state: 'ready', customerType: 'private', annual: null, templateKwh: 5000 })
    await seed(`update public.customers set customer_type = 'business' where id = $1`, [own.id])
    expect(await basis()).toMatchObject({ customerType: 'business', annual: null, templateKwh: 20000 })
    const part = slots(1, 30, 10)
    await expect(save(estimate(part, { basis: { annualKwh: 20000 } }))).rejects.toThrow('estimate_annual_basis_required')
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh) values ($1, $2, $3, 'template', 30000)`, [A, own.id, own.point])
    expect(await save(estimate(part, { basis: { annualKwh: 30000 } }))).toBeTruthy()
    // Nätägarens uppgift går före.
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh, created_by) values ($1, $2, $3, 'grid_owner', 44000, $4)`, [A, own.id, own.point, ACTOR])
    expect(await basis()).toMatchObject({ annual: { source: 'grid_owner', annualKwh: 44000 } })
  }, LIMIT)

  it('väntar på fristen och på att nätägaren är påmind', async () => {
    await seed('update public.grid_owner_data_requests set sent_at = null')
    expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
    expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
    expect(await rows(`select status from public.customer_operation_tasks where task_type = 'metering_reminder_required'`)).toEqual([{ status: 'open' }])
    await db.exec(`update public.customer_operation_tasks set status = 'done' where task_type = 'metering_reminder_required'`)
    expect(await basis()).toMatchObject({ state: 'ready' })
    const later = await service<Row>('select public.gridex_read_estimate_basis_v1($1, $2, $3, now() - interval \'1 day\', now()) r', [A, own.id, own.point])
    expect(later).toMatchObject({ state: 'waiting_deadline' })
    await expect(basis(B)).rejects.toThrow('estimate_point_not_found')
  }, LIMIT)

  it('plattformens godkända version används, och en ändrad version utan godkännande används inte', async () => {
    const part = slots(1, 30, 10)
    expect(await rows(`select version, approved_on::text as day, approved_by_role role from gridex_billing_source.estimate_template_approvals`)).toEqual([{ version: 1, day: '2026-12-31', role: 'platform_owner' }])
    expect(await basis()).toMatchObject({ templateKwh: 5000, settings: { revision: 0, templatesApproved: true, templateVersion: 1 } })
    const added = `insert into gridex_billing_source.estimate_template_versions(version, settings) values (2, '{"privateAnnualKwh":9999,"privateApartmentAnnualKwh":2000,"businessAnnualKwh":20000,"maxConsecutiveMonths":2,"waitDays":10}')`
    const approved = (sha: string) => seed(`insert into gridex_billing_source.estimate_template_approvals(version, content_sha256, approved_on, approved_by_role) select 2, ${sha}, '2027-01-01', 'platform_owner' from gridex_billing_source.estimate_template_versions where version = 2`)
    const clear = (table: string) => db.exec(`set session_replication_role = replica; delete from gridex_billing_source.estimate_template_${table} where version = 2; set session_replication_role = origin`)
    try {
      await seed(added)
      expect(await basis()).toMatchObject({ templateKwh: 5000, settings: { templateVersion: 1 } })
      await expect(save(estimate(part, { basis: { annualKwh: 9999 } }))).rejects.toThrow('estimate_annual_basis_required')
      // Ett godkännande av ett annat innehåll räknas inte.
      await approved(`repeat('0', 64)`)
      expect(await basis()).toMatchObject({ templateKwh: 5000, settings: { templateVersion: 1 } })
      await clear('approvals')
      await approved(`encode(sha256(convert_to(settings::text, 'UTF8')), 'hex')`)
      expect(await basis()).toMatchObject({ templateKwh: 9999, settings: { templateVersion: 2 } })
    } finally { await clear('approvals'); await clear('versions') }
    // Utan någon godkänd version används ingen schablon, men kundens historik får användas.
    await db.exec('begin; set local session_replication_role = replica; delete from gridex_billing_source.estimate_template_approvals; set local session_replication_role = origin')
    try {
      await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role`)
      const read = (await db.query<{ r: Row }>('select public.gridex_read_estimate_basis_v1($1, $2, $3, $4, $5) r', [A, own.id, own.point, NOVEMBER[0], NOVEMBER[1]])).rows[0].r
      expect(read).toMatchObject({ templateKwh: null, settings: { templatesApproved: false } })
      await db.query('select public.gridex_save_consumption_estimate_v1($1, $2, null)', [A, JSON.stringify(estimate(part, { source: 'history', method: 'recent_four_weeks', basis: {} }))])
      await expect(db.query('select public.gridex_save_consumption_estimate_v1($1, $2, null)', [A, JSON.stringify(estimate(part))])).rejects.toThrow('estimate_annual_basis_required')
    } finally { await db.exec('rollback') }
  }, LIMIT)

  it('bolagets egen ändring sparas med vem och när', async () => {
    const values = { privateAnnualKwh: 6000, privateApartmentAnnualKwh: 2000, businessAnnualKwh: 20000, maxConsecutiveMonths: 2, waitDays: 10 }
    const put = (revision: number, more = {}) => service<Row>('select public.gridex_save_estimate_settings_v1($1, $2, $3, $4) r', [A, ACTOR, revision, JSON.stringify({ ...values, ...more })])
    await seed(`insert into public.permissions(id, key, name) values ($1, 'billing.settings.manage', 'x') on conflict do nothing`, [uuid(0xc0001)])
    await expect(put(0)).rejects.toThrow('estimate_settings_forbidden')
    await seed(`insert into public.user_permissions(company_id, user_id, permission_id) select $1, $2, id from public.permissions where key = 'billing.settings.manage' on conflict do nothing`, [A, ACTOR])
    await expect(put(0, { maxConsecutiveMonths: 3 })).rejects.toThrow('estimate_settings_invalid')
    expect(await put(0)).toMatchObject({ revision: 1, privateAnnualKwh: 6000 })
    expect(await rows('select revision, changed_by, changed_at is not null at from gridex_billing_source.estimate_settings')).toEqual([{ revision: 1, changed_by: ACTOR, at: true }])
    expect(await basis()).toMatchObject({ templateKwh: 6000 })
  }, LIMIT)

  it('årsförbrukning utan styrkt ursprung är kundens egen, och ett företag måste bekräfta den', async () => {
    await seed('update public.metering_points set estimated_annual_consumption_kwh = 9000 where id = $1', [own.point])
    try {
      const part = slots(1, 30, 10), unconfirmed = (source: string) => save(estimate(part, { source, basis: { annualKwh: 9000 } }))
      expect(await basis()).toMatchObject({ annual: { source: 'customer', annualKwh: 9000 } })
      await expect(unconfirmed('grid_owner')).rejects.toThrow('estimate_annual_basis_required')
      expect(await unconfirmed('customer')).toBeTruthy()
      await seed(`update public.customers set customer_type = 'business' where id = $1`, [own.id])
      expect(await basis()).toMatchObject({ annual: null, unconfirmedAnnual: { source: 'customer', annualKwh: 9000 } })
      await expect(unconfirmed('customer')).rejects.toThrow('estimate_annual_basis_required')
      await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh) values ($1, $2, $3, 'customer', 9000)`, [A, own.id, own.point])
      expect(await unconfirmed('customer')).toBeTruthy()
    } finally { await seed('update public.metering_points set estimated_annual_consumption_kwh = null where id = $1', [own.point]) }
  }, LIMIT)

  it('efter två uppskattade månader är det stopp, också månaden efter stoppet', async () => {
    // Ett högre sparat tal ändrar inte taket.
    await seed(`insert into gridex_billing_source.estimate_settings(company_id, revision, settings, changed_by) values ($1, 1, '{"maxConsecutiveMonths":7}', $2)`, [A, ACTOR])
    const part = slots(1, 30, 10)
    await store(await save(estimate(part, { settingsRevision: 1 })), part)
    const next = (month: number) => service<Row>(`select public.gridex_read_estimate_basis_v1($1, $2, $3, $4, $4::timestamptz + interval '1 day') r`, [A, own.id, own.point, day(1, month)])
    const move = (id: string, month: number) => seed(`update public.billing_underlays set underlay_year = 2026, underlay_month = $2, billing_period_start = make_date(2026, $2, 1), billing_period_end = make_date(2026, $2 + 1, 1) where id = $1`, [id, month])
    expect(await next(12)).toMatchObject({ state: 'ready', monthsBefore: 1 })
    const [first] = await rows<{ id: string }>('select id from public.billing_underlays')
    const second = await december(0)
    await move(first.id, 10); await move(second, 9)
    await seed(`insert into gridex_billing_source.underlay_bindings(company_id, underlay_id, source_basis, source_basis_hash, exact_total_kwh) select company_id, $2, source_basis, source_basis_hash, exact_total_kwh from gridex_billing_source.underlay_bindings where underlay_id = $1`, [first.id, second])
    expect(await next(11)).toMatchObject({ state: 'limit_reached', months: 2 })
    // November stannade och har inget underlag. December är ändå stoppad.
    expect(await next(12)).toMatchObject({ state: 'limit_reached', months: 2 })
    expect(await rows(`select metadata->>'billingMonth' m, status from public.customer_operation_tasks where task_type = 'metering_estimate_limit_reached' order by 1`)).toEqual([{ m: '2026-11', status: 'open' }, { m: '2026-12', status: 'open' }])
    // Ett sparat underlag som väntar på mätvärden bryter inte serien.
    await seed(`update gridex_billing_source.underlay_bindings set source_basis = source_basis - 'estimate' where underlay_id = $1`, [first.id])
    await seed('update public.billing_underlays set missing_values_count = 1 where id = $1', [first.id])
    expect(await next(12)).toMatchObject({ state: 'ready', monthsBefore: 1 })
    // Riktiga värden för den senaste månaden bryter serien.
    await seed('update public.billing_underlays set missing_values_count = 0 where id = $1', [first.id])
    expect(await next(12)).toMatchObject({ state: 'ready', monthsBefore: 0 })
  }, LIMIT)
})

describe('rättelse', () => {
  async function invoiced() {
    const part = slots(1, 30, 10)
    const id = await store(await save(estimate(part)), part)
    await price(id, [{ amount: 300 }])
    return id
  }
  it('riktiga värden ger en rättelse, inget ärende om omdebitering, och den tas ut en gång', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    expect(await tasks()).toEqual([])
    const first = await correct(original, 'a', -60)
    expect(first).toMatchObject({ revision: 1, created: true })
    expect(await correct(original, 'a', -60)).toMatchObject({ id: first.id, created: false })
    const one_ = await december(0), two = await december(1)
    expect(await pending(one_)).toMatchObject([{ correctionId: first.id, billedKwh: '300', actualKwh: '240', remainingExVat: -60, vatRate: 0.25 }])
    const ref = { correctionId: first.id, originalUnderlayId: original }
    // Två körningar har räknat med samma rättelse. Bara den första låses.
    const a = await price(one_, [{ amount: 100 }, { amount: -60, ref }], false), b = await price(two, [{ amount: 100 }, { amount: -60, ref }], false)
    await db.query(`update public.pricing_runs set status = 'locked' where id = $1`, [a])
    await expect(db.query(`update public.pricing_runs set status = 'locked' where id = $1`, [b])).rejects.toThrow('estimate_correction_already_applied')
    expect(await pending(two)).toEqual([])
    // Släpps den första fakturans pris kommer rättelsen tillbaka.
    await seed(`update public.pricing_runs set status = 'superseded' where id = $1`, [a])
    expect(await pending(two)).toMatchObject([{ remainingExVat: -60 }])
  }, LIMIT)

  it('en senare värdeversion rättar bara det som skiljer', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    const first = await correct(original, 'a', -60), next = await december(0)
    await price(next, [{ amount: 100 }, { amount: -60, ref: { correctionId: first.id, originalUnderlayId: original } }])
    await deliver(daily(1, 30, 9))
    const second = await correct(original, 'b', -30), later = await december(1)
    expect(await pending(later)).toMatchObject([{ correctionId: second.id, remainingExVat: 30, partlyApplied: true }])
    await expect(price(later, [{ amount: 60, ref: { correctionId: second.id, originalUnderlayId: original } }])).rejects.toThrow('estimate_correction_already_applied')
    await price(later, [{ amount: 30, ref: { correctionId: second.id, originalUnderlayId: original } }])
    expect(await pending(await december(2))).toEqual([])
  }, LIMIT)

  it('ett avdrag kan delas på två fakturor', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    const { id } = await correct(original, 'a', -60)
    // Kunden finns kvar: rättelsen tas på nästa faktura och blir inget ärende.
    expect(await service<number>('select public.gridex_open_final_estimate_corrections_v1($1) r', [A])).toBe(0)
    const ref = { correctionId: id, originalUnderlayId: original }
    await price(await december(0), [{ amount: 40 }, { amount: -40, ref }])
    const next = await december(1)
    expect(await pending(next)).toMatchObject([{ remainingExVat: -20 }])
    await price(next, [{ amount: 100 }, { amount: -20, ref }])
    expect(await pending(await december(2))).toEqual([])
  }, LIMIT)

  it('delvis inkomna värden rättar inget, och en kund som slutat får ett ärende', async () => {
    const original = await invoiced()
    await deliver(daily(1, 20, 8))
    await expect(correct(original, 'a', -60)).rejects.toThrow('estimate_correction_values_incomplete')
    await deliver(daily(21, 30, 8))
    await seed(`update public.customer_supply_periods set end_date = '2026-11-30' where id = $1`, [own.supply])
    try {
      await correct(original, 'b', -60)
      const final = () => service<number>('select public.gridex_open_final_estimate_corrections_v1($1) r', [A])
      expect(await final()).toBe(1)
      expect(await final()).toBe(0)
      expect(await tasks()).toMatchObject([{ status: 'open', existing: original, was: 300, now: 240 }])
    } finally { await seed('update public.customer_supply_periods set end_date = null where id = $1', [own.supply]) }
  }, LIMIT)

  /** Månaden debiteras om på riktiga värden efter att originalet är krediterat. */
  async function rebilled(original: string, id: string) {
    await seed(`insert into gridex_billing_source.correction_decisions(task_id, company_id, underlay_id, decision, actor_user_id, decided_at) values (gen_random_uuid(), $1, $2, 'credited', $3, now())`, [A, original, ACTOR])
    await seed(`update public.billing_underlays set status = 'failed', billing_block_reason = 'billing_underlay_replaced' where id = $1`, [original])
    await seed(`update public.billing_underlays set underlay_year = 2026, underlay_month = 11, billing_period_start = '2026-11-01', billing_period_end = '2026-12-01' where id = $1`, [id])
    return id
  }
  it.each([[8, -60, -39, 240], [12, 60, 60, 360]])('deluttag, kredit och omdebitering ger exakt den verkliga månaden (%s kWh per dygn)', async (perDay, whole, taken, actual) => {
    const original = await invoiced()
    await deliver(daily(1, 30, perDay))
    const { id } = await correct(original, 'a', whole), ref = { correctionId: id, originalUnderlayId: original }
    await price(await december(0), [{ amount: 500 }, { amount: taken, ref }])
    const next = await december(1)
    const again = await rebilled(original, await december(2))
    // Omdebiteringen bär återföringen. Resten av den gamla rättelsen tas aldrig ut.
    const [back] = await pending(again)
    expect(back).toMatchObject({ remainingExVat: -taken, reversal: true })
    await expect(price(again, [{ amount: actual }, { amount: whole - taken || 1, ref }])).rejects.toThrow('estimate_correction_already_applied')
    await price(again, [{ amount: actual }, { amount: Number(back.remainingExVat), ref }])
    expect(await pending(next)).toEqual([])
    // 300 − 300 (kredit) + uttaget + omdebitering − återfört.
    const [{ total }] = await rows<{ total: number }>(`select sum(l.amount_ex_vat)::float8 total from public.pricing_preview_lines l join public.pricing_runs r on r.id = l.pricing_run_id and r.status = 'locked'
      join public.billing_underlays u on u.id = r.billing_underlay_id and u.status <> 'failed'`)
    expect(total - 500).toBe(actual)
  }, LIMIT)

  it('krediteras fakturan som bar rättelsen tas den ut igen på nästa', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    const { id } = await correct(original, 'a', -60), carrier = await december(0)
    await price(carrier, [{ amount: 500 }, { amount: -60, ref: { correctionId: id, originalUnderlayId: original } }])
    const next = await december(1)
    expect(await pending(next)).toEqual([])
    await seed(`insert into public.customer_invoices(id, company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, status) values ($1, $2, $3, $4, 'BAR-1', 'BAR-1', 'credited')`, [uuid(0xd0001), A, own.id, carrier])
    try { expect(await pending(next)).toMatchObject([{ remainingExVat: -60, reversal: false }]) } finally { await seed('delete from public.customer_invoices where id = $1', [uuid(0xd0001)]) }
  }, LIMIT)

  it('ett ändrat riktigt värde i en delvis uppskattad månad rättas bara på nästa faktura', async () => {
    await deliver(daily(1, 25, 10))
    await db.exec(`set session_replication_role = replica; delete from public.billing_underlays where source_system = 'ediel_utilts'; set session_replication_role = origin`)
    const part = slots(26, 30, 10), original = await store(await save(estimate(part)), part)
    await price(original, [{ amount: 300 }])
    await deliver(daily(1, 30, 8))
    expect(await rows('select 1 from gridex_billing_source.correction_journal where underlay_id = $1', [original])).toEqual([])
    expect(await tasks()).toEqual([])
    await correct(original, 'a', -60)
    expect(await pending(await december(0))).toMatchObject([{ remainingExVat: -60 }])
  }, LIMIT)

  it('två underlag för samma anläggning och månad: bara det första bär rättelsen', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    await correct(original, 'a', -60)
    const first = await december(0), second = await december(1)
    await seed('update public.billing_underlays set underlay_month = 1 where id = $1', [second])
    expect(await pending(first)).toMatchObject([{ remainingExVat: -60 }])
    expect(await pending(second)).toEqual([])
  }, LIMIT)

  it('kunden som slutat: medarbetaren kan spara beslutet om kredit i ärendet', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    await seed(`update public.customer_supply_periods set end_date = '2026-11-30' where id = $1`, [own.supply])
    await seed(`insert into public.permissions(id, key, name) values ($1, 'billing_underlay.write', 'x') on conflict do nothing`, [uuid(0xc0002)])
    await seed(`insert into public.user_permissions(company_id, user_id, permission_id) select $1, $2, id from public.permissions where key = 'billing_underlay.write' on conflict do nothing`, [A, ACTOR])
    const invoice = uuid(0xd0002)
    try {
      await correct(original, 'a', -60)
      await service('select public.gridex_open_final_estimate_corrections_v1($1) r', [A])
      await seed(`insert into public.customer_invoices(id, company_id, customer_id, billing_underlay_id, invoice_reference, partner_invoice_reference, invoice_number, status, issued_at, currency, amount_ex_vat, vat_amount, amount_inc_vat) values ($1, $2, $3, $4, 'SLUT-1', 'SLUT-1', 'SLUT-1', 'issued', now(), 'SEK', 300, 75, 375)`, [invoice, A, own.id, original])
      const { id } = await one<{ id: string }>(`select id from public.customer_operation_tasks where task_type = 'billing_underlay_correction_review'`)
      const decide = () => service('select public.gridex_decide_billing_underlay_correction_v1($1, $2, $3, $4, $5, $6) r', [A, id, ACTOR, 'credited', 'Slutlig rättelse', 'KR-000001'])
      await expect(decide()).rejects.toThrow('billing_correction_full_credit_required')
      await seed(`update public.customer_invoices set status = 'credited' where id = $1`, [invoice])
      await seed(`insert into gridex_invoice_groups.single_credit_notes(company_id, original_invoice_id, original_invoice_number, credit_number, mode, idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by)
        values ($1, $2, 'SLUT-1', 'KR-000001', 'full', 'slutlig-rattelse', repeat('e', 64), 'Slutlig rättelse', 'SEK', -300, -75, -375, $3)`, [A, invoice, ACTOR])
      expect(await decide()).toMatchObject({ kind: 'credited', replayed: false })
    } finally {
      await seed('delete from gridex_invoice_groups.single_credit_notes where original_invoice_id = $1', [invoice])
      await seed('delete from public.customer_invoices where id = $1', [invoice])
      await seed('update public.customer_supply_periods set end_date = null where id = $1', [own.supply])
    }
  }, LIMIT)

  it('raderna kan varken ändras, raderas eller tömmas', async () => {
    const original = await invoiced()
    await deliver(daily(1, 30, 8))
    const { id } = await correct(original, 'a', -60)
    await price(await december(0), [{ amount: 500 }, { amount: -60, ref: { correctionId: id, originalUnderlayId: original } }])
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh) values ($1, $2, $3, 'customer', 5000)`, [A, own.id, own.point])
    await seed(`insert into gridex_billing_source.estimate_settings(company_id, revision, settings, changed_by) values ($1, 1, '{}', $2)`, [A, ACTOR])
    for (const table of ['estimate_settings', 'estimate_template_versions', 'estimate_template_approvals', 'annual_consumption_statements', 'consumption_estimates', 'estimate_corrections', 'estimate_correction_applications']) {
      for (const change of [`update gridex_billing_source.${table} set ${table.startsWith('estimate_template') ? 'version = version' : 'company_id = company_id'}`, `delete from gridex_billing_source.${table}`, `truncate gridex_billing_source.${table} cascade`]) {
        await expect(db.exec(change), change).rejects.toThrow('estimate_evidence_is_append_only')
      }
    }
  }, LIMIT)

  it('ett annat bolag eller en vanlig användare når inget', async () => {
    const original = await invoiced()
    await expect(service('select public.gridex_read_estimate_corrections_for_underlay_v1($1, $2) r', [B, original])).rejects.toThrow('billing_underlay_not_found_for_tenant')
    expect(await service<Row>('select public.gridex_list_consumption_estimates_v1($1) r', [B])).toEqual({ estimates: [], missing: [] })
    expect(await service<Row>('select public.gridex_list_consumption_estimates_v1($1) r', [A])).toMatchObject({ estimates: [{ billingMonth: '2026-11', invoiced: true, corrected: false, source: 'template' }] })
    for (const role of ['anon', 'authenticated']) {
      const [{ allowed }] = await rows<{ allowed: boolean }>(`select has_function_privilege($1, 'public.gridex_list_consumption_estimates_v1(uuid,uuid,integer)', 'execute') allowed`, [role])
      expect(allowed).toBe(false)
    }
  }, LIMIT)

  it('tabellerna är stängda och varje unik nyckel börjar med bolaget', async () => {
    const names = ['estimate_settings', 'annual_consumption_statements', 'consumption_estimates', 'estimate_corrections', 'estimate_correction_applications']
    const tables = await rows<{ rls: boolean; open: boolean }>(`select c.relrowsecurity and c.relforcerowsecurity rls, exists (select from unnest(array['anon','authenticated','service_role']) r
      where has_table_privilege(r, c.oid, 'SELECT, INSERT, UPDATE, DELETE')) open from pg_class c where c.relnamespace = 'gridex_billing_source'::regnamespace and c.relname = any($1)`, [names])
    expect(tables).toEqual(names.map(() => ({ rls: true, open: false })))
    const keys = await rows<{ first: string }>(`select distinct pg_get_indexdef(x.indexrelid, 1, true) first from pg_index x join pg_class c on c.oid = x.indrelid
      where c.relnamespace = 'gridex_billing_source'::regnamespace and c.relname = any($1) and x.indisunique and not (x.indisprimary and x.indnatts = 1)`, [names])
    expect(keys).toEqual([{ first: 'company_id' }])
  }, LIMIT)

  it('underlag sparas bara av någon som hör till bolaget, av plattformen eller av ett nattjobb utan person', async () => {
    const part = slots(1, 30, 10), outsider = uuid(0xb0001)
    await seed(`insert into auth.users(id, email) values ($1, 'annan@example.test') on conflict do nothing`, [outsider])
    await seed(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active) values ($1, $2, 'member', 'active', true) on conflict do nothing`, [B, outsider])
    const id = await save(estimate(part))
    await expect(store(id, part, {}, outsider)).rejects.toThrow('billing_underlay_actor_forbidden')
    expect(await rows('select id from public.billing_underlays')).toEqual([])
    const stored = await store(id, part, {}, null)
    expect(await store(id, part, {}, ACTOR)).toBe(stored)
    await seed(`update public.company_memberships set is_active = false where company_id = $1 and user_id = $2`, [A, ACTOR])
    try { await expect(store(id, part)).rejects.toThrow('billing_underlay_actor_forbidden') } finally { await seed(`update public.company_memberships set is_active = true where company_id = $1 and user_id = $2`, [A, ACTOR]) }
  }, LIMIT)
})

describe('U: kontroller vid källa, bindning och visning', () => {
  const point = '735999000000000017'
  const saveAnnual = (message: string, value = 44000, company = A) =>
    service<string>('select public.gridex_save_annual_consumption_v1($1,$2,$3,\'grid_owner\',$4,null,null,$5) r', [company, own.id, own.point, value, message])
  const source = async (n: number, environment: string, sender = '12345') => {
    const message = uuid(0xb0000 + n), mail = uuid(0xc0000 + n)
    const raw = `UNA:+.? 'UNB+UNOC:3+${sender}:14+54321:14+261201:1200+R${n}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z02+E${n}+9+AB'NAD+FR+${sender}:160:SVK'LIN+1++${point}:::9'QTY+31:44000:KWH'UNT+6+1'UNZ+1+R${n}'`
    await seed(`insert into public.ediel_messages(id,company_id,customer_id,metering_point_id,direction,message_family,message_standard,message_code,environment,raw_payload,inbound_email_message_id,message_received_at)
      values ($1,$2,$3,$4,'inbound','PRODAT','edifact','Z02',$5,$6,$7,'2026-10-25')`, [message,A,own.id,own.point,environment,raw,mail])
    return message
  }
  it.each(['test','production'])('företag utan historik får inte 44 000 från ett oprövat meddelande i %s', async environment => {
    await seed("update public.customers set customer_type='business' where id=$1", [own.id])
    const message = await source(environment === 'test' ? 1 : 2, environment)
    await expect(saveAnnual(message)).rejects.toThrow('annual_consumption_message_unverified')
    await seed("insert into gridex_billing_source.annual_consumption_statements(company_id,customer_id,metering_point_id,source,annual_kwh,source_message_id) values($1,$2,$3,'grid_owner',44000,$4)", [A,own.id,own.point,message])
    expect(await basis()).toMatchObject({ customerType: 'business', annual: null })
    await expect(save(estimate(slots(1,30,1), { source: 'grid_owner', basis: { annualKwh: 44000 } }))).rejects.toThrow('estimate_annual_basis_required')
  }, LIMIT)

  it('godkänd mottagning styrker årsvärdet enbart för rätt bolag, kund och anläggning', async () => {
    await seed("update public.customers set customer_type='business' where id=$1", [own.id])
    const message = await source(3,'production')
    await seed(annualProdatEvidence('e.id=$1'), [message])
    await expect(saveAnnual(message,44001)).rejects.toThrow('annual_consumption_message_unverified')
    await expect(saveAnnual(message,44000,B)).rejects.toThrow('estimate_point_not_found')
    await expect(service("select public.gridex_save_annual_consumption_v1($1,$2,$3,'grid_owner',44000,null,null,$4) r",
      [A,next.id,own.point,message])).rejects.toThrow('annual_consumption_message_not_found')
    const statementId = await saveAnnual(message)
    expect(await saveAnnual(message)).toBe(statementId)
    expect(await basis()).toMatchObject({ customerType: 'business', annual: { source: 'grid_owner', annualKwh: 44000, statementId } })
    await seed("delete from gridex_ediel_inbound_receptions.receptions where source_message_id=$1", [message])
    expect(await basis()).toMatchObject({ annual: null })
  }, LIMIT)

  it.each(['test','aktörsprov','avslag','saknar mottagning'])('inget årsvärde trots bedömd PRODAT vid %s', async variant => {
    const n = 4 + ['test','aktörsprov','avslag','saknar mottagning'].indexOf(variant)
    const message = await source(n, variant === 'test' ? 'test' : 'production', variant === 'aktörsprov' ? '91100' : '12345')
    await seed(annualProdatEvidence('e.id=$1', variant !== 'avslag'), [message])
    if (variant === 'saknar mottagning') await seed("delete from gridex_ediel_inbound_receptions.receptions where source_message_id=$1", [message])
    await expect(saveAnnual(message)).rejects.toThrow('annual_consumption_message_unverified')
  }, LIMIT)

  it.each([[2,3],[3,2]])('januari bunden, två månader förberedda: efter månad %i nekas månad %i vid bindningen', async (first, last) => {
    const prepare = async (month: number) => {
      const start = day(1, month), end = month === 3 ? '2026-03-31T22:00:00.000Z' : day(1, month + 1)
      const part = [{ period_start: start, period_end: end, quantity_kwh: 12 }]
      const id = await save(estimate(part, { periodStart: start, periodEnd: end }))
      return () => store(id, part, { underlay_month: month, billing_period_start: start, billing_period_end: end,
        payload: { estimate: { id }, billing_period_start_instant: start, billing_period_end_instant: end } })
    }
    await (await prepare(1))()
    const feb = await prepare(2), mar = await prepare(3)
    const accepted = first === 2 ? feb : mar, refused = last === 3 ? mar : feb
    const id = await accepted()
    expect(await accepted()).toBe(id)
    await expect(refused()).rejects.toThrow('billing_underlay_estimate_limit_reached')
    expect(await rows('select underlay_month from public.billing_underlays where company_id=$1 order by 1',[A])).toEqual([{ underlay_month: 1 }, { underlay_month: first }])
    const state = await service<Row>('select public.gridex_read_estimate_basis_v1($1,$2,$3,$4,$5) r', [A,own.id,own.point,day(1,last),day(2,last)])
    expect(state).toMatchObject({ state: 'limit_reached' })
    expect(await rows("select customer_id from public.customer_operation_tasks where task_type='metering_estimate_limit_reached'")).toEqual([{ customer_id: own.id }])
  }, LIMIT)

  it('skyddad kund får varken namn eller anläggning i påminnelsen eller tidigare uppskattningar', async () => {
    await seed("update public.customers set full_name='Skyddad kund prov' where id=$1",[own.id])
    const part = slots(1,30,10)
    await store(await save(estimate(part)), part)
    await seed('update public.grid_owner_data_requests set sent_at=null')
    expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
    const list = (company = A) => service<{ missing: Row[]; estimates: Row[] }>('select public.gridex_list_consumption_estimates_v1($1) r',[company])
    expect(await list()).toMatchObject({ missing: [{ customerName: 'Skyddad kund prov', meteringPoint: point }], estimates: [{ customerName: 'Skyddad kund prov', meteringPoint: point }] })
    await seed("insert into public.customer_protected_identities(company_id,customer_id,protection_class,evidence_reference,evidence_date,registered_by) values ($1,$2,'population_registration','PROV','2026-12-01',$3)",[A,own.id,ACTOR])
    try {
      const result = await list()
      for (const entry of [result.missing, result.estimates]) {
        expect(entry).toMatchObject([{ customerName: 'Begränsade uppgifter', meteringPoint: '—' }])
        expect(JSON.stringify(entry)).not.toContain('Skyddad kund prov')
        expect(JSON.stringify(entry)).not.toContain(point)
      }
      expect(await list(B)).toEqual({ missing: [], estimates: [] })
    } finally { await seed('delete from public.customer_protected_identities where customer_id=$1',[own.id]) }
  }, LIMIT)

  it.each(['annan kund','för tidigt','annan period','test','ouppklarat','studs','fel bolag','rätt kund och tid'])('mejlad begäran kräver samma kund och utskick efter periodens slut: %s', async variant => {
    await seed('update public.grid_owner_data_requests set sent_at=null')
    const who = variant === 'annan kund' ? next : own
    const id = uuid(0xd0000), request = uuid(0xd0001), mail = uuid(0xd0002)
    const sentAt = variant === 'för tidigt' ? day(15) : day(2,12)
    await seed(`insert into public.metering_request_cases(id,company_id,customer_id,metering_point_id,data_request_id,environment,period_start,period_end,resolution,information_request_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,'month',$9)`,[id,A,who.id,who.point,who.request,variant === 'test' ? 'test' : 'production',
      variant === 'annan period' ? day(1,10) : NOVEMBER[0],variant === 'annan period' ? NOVEMBER[0] : NOVEMBER[1],request])
    await seed(`insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,external_delivery,subject,idempotency_key,status,sent_at,delivery_status,recipient_resolution)
      values ($1,$2,$3,'prov@example.test','prov@example.test',true,'Prov','prov','sent',$4,$5,jsonb_build_object('metering_case_id',$6::text))`,
      [mail,variant === 'fel bolag' ? B : A,request,sentAt,variant === 'studs' ? 'bounced' : 'sent',id])
    await seed(`insert into public.metering_request_case_events(company_id,case_id,source_key,step,message,occurred_at) values($1,$2,$3,'mejlat','Prov',$4)`,
      [A,id,variant === 'ouppklarat' ? 'inget_mejlsvar:' + mail : 'mejlat:' + mail,sentAt])
    try {
      expect(await basis()).toMatchObject({ state: variant === 'rätt kund och tid' ? 'ready' : 'waiting_reminder' })
    } finally {
      await seed('delete from public.manual_email_outbox where id=$1',[mail])
      await seed('delete from public.metering_request_case_events where case_id=$1',[id])
      await seed('delete from public.metering_request_cases where id=$1',[id])
    }
  }, LIMIT)
})

it('E2: skickat mejl räcker som påminnelse men öppet filsvar stoppar även sparande och bindning', async () => {
  const caseId = uuid(0x1761), infoId = uuid(0x1762), mailId = uuid(0x1763)
  await seed('update public.grid_owner_data_requests set sent_at=null')
  await seed("update public.customers set customer_type='business' where id=$1", [own.id])
  await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id,customer_id,metering_point_id,source,annual_kwh)
    values ($1,$2,$3,'contract',36000)`, [A,own.id,own.point])
  await seed(`insert into public.metering_request_cases(id,company_id,customer_id,metering_point_id,data_request_id,environment,period_start,period_end,resolution,status,step,information_request_id)
    values ($1,$2,$3,$4,$5,'production',$6,$7,'month','vantar_pa_svar','mejlat',$8)`, [caseId,A,own.id,own.point,own.request,...NOVEMBER,infoId])
  await seed(`insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,external_delivery,subject,status,sent_at,recipient_resolution,idempotency_key)
    values ($1,$2,$3,'grid@example.invalid','grid@example.invalid',true,'Mätvärden','sent','2026-12-05',jsonb_build_object('metering_case_id',$4::text),'prov-mejl-1763')`,
  [mailId,A,infoId,caseId])
  await seed(`insert into public.metering_request_case_events(company_id,case_id,source_key,step,message,occurred_at)
    values ($1,$2,'mejlat:'||$3::text,'mejlat','Mätvärden','2026-12-05')`, [A,caseId,mailId])
  const part = slots(1,30,10), input = estimate(part, { source: 'contract', basis: { annualKwh: 36000 } })
  expect(await basis()).toMatchObject({ state: 'ready' })
  const id = await save(input)
  // Arbetaren har sparat förslaget men ännu inte hunnit flytta ärendet till granskning.
  await seed(`insert into public.metering_mail_proposals(company_id,case_id,inbound_message_id,file_sha256,rows_hash,issues)
    values ($1,$2,$3,repeat('a',64),repeat('b',64),'[{"text":"Fel nivå"}]')`, [A,caseId,uuid(0x1764)])
  expect(await basis()).toMatchObject({ state: 'mail_review' })
  await expect(save(input)).rejects.toThrow('estimate_mail_review')
  await expect(store(id,part)).rejects.toThrow('billing_underlay_estimate_mail_review')
  expect(await rows('select id from public.billing_underlays')).toEqual([])
  await seed("update public.metering_request_cases set status='behover_atgard',step='granska',action_code='granska_varden' where id=$1", [caseId])
  // Andra miljöer, kunder och angränsande tidsfönster påverkar inte kundens uppskattning.
  await seed("update public.metering_request_cases set environment='test' where id=$1", [caseId])
  expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
  await seed("update public.metering_request_cases set environment='production',customer_id=$2 where id=$1", [caseId,next.id])
  expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
  await seed("update public.metering_request_cases set customer_id=$2,period_start=$3,period_end=$4 where id=$1", [caseId,own.id,NOVEMBER[1],day(2,12)])
  expect(await basis()).toMatchObject({ state: 'waiting_reminder' })
  await seed("update public.metering_request_cases set period_start=$2,period_end=$3,status='lost',step='klart',resolved_at=now() where id=$1", [caseId,...NOVEMBER])
  expect(await basis()).toMatchObject({ state: 'ready' })
  expect(await store(id,part)).toBeTruthy()
}, LIMIT)
