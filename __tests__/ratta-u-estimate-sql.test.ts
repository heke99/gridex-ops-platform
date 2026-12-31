// Uppskattad förbrukning i databasen: vad som får sparas, och att varje period rättas en gång per ny värdeversion.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A, ACTOR, B, LIMIT, NOVEMBER, bootUnderlayDatabase, closeUnderlayDatabase, daily, day, db, deliver, one, own, resetUnderlays, rows, seed, service, tasks, uuid, type Row } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(db, '20270120680000_estimated_consumption_billing')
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
  const item = { customer_id: own.id, metering_point_id: own.point, unit: 'kWh', energy_direction: 'consumption', settlement_type: 'invoice', status: 'ready_for_pricing', warnings: [], metadata: {} }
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
    await seed(`insert into gridex_billing_source.annual_consumption_statements(company_id, customer_id, metering_point_id, source, annual_kwh) values ($1, $2, $3, 'grid_owner', 44000)`, [A, own.id, own.point])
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

  it('efter inställt antal månader i rad blir det ett ärende i stället', async () => {
    await seed(`insert into gridex_billing_source.estimate_settings(company_id, revision, settings, changed_by) values ($1, 1, '{"maxConsecutiveMonths":1}', $2)`, [A, ACTOR])
    const part = slots(1, 30, 10)
    await store(await save(estimate(part, { settingsRevision: 1 })), part)
    const next = () => service<Row>(`select public.gridex_read_estimate_basis_v1($1, $2, $3, $4, $4::timestamptz + interval '1 day') r`, [A, own.id, own.point, day(1, 12)])
    expect(await next()).toMatchObject({ state: 'limit_reached', months: 1 })
    expect(await rows(`select status from public.customer_operation_tasks where task_type = 'metering_estimate_limit_reached'`)).toEqual([{ status: 'open' }])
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
