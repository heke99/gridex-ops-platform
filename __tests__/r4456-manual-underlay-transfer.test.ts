// r4456: 23.1. Två skilda leveransperioder på samma mätpunkt delar ett delkvitto.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { generateManualUnderlaysForCompany } from '@/lib/billing/manualUnderlayGeneration'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import * as canonical from './helpers/fullCanonicalSchemaDatabase'
import {
  A, ACTOR, bootUnderlayDatabase, daily, db, next, own, receive, resetUnderlays, rows, seed, service, supplyTo, uuid,
} from './helpers/billingUnderlayFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [],
}))

const stack = createNativeRestStack()
const input = { companyId: A, billingMonth: '2026-11', createdBy: ACTOR }
const intentKey = 'month-transfer-november'

beforeAll(async () => {
  await bootUnderlayDatabase()
  vi.spyOn(canonical, 'createFullCanonicalDatabase').mockResolvedValueOnce(db)
  await stack.start()
  await applyForwardMigration(db, '20270120596001_history_need_exact_supply_bounds')
  await applyForwardMigration(db, '20270120596002_history_need_checked_in_parts')
  await applyForwardMigration(db, '20270120600000_former_customer_billing_period')
  await applyForwardMigration(db, '20270120629001_history_need_recheck_receipt')
  await applyForwardMigration(db, '20270120631001_manual_underlay_meter_receipts.sql')
  await applyForwardMigration(db, '20270120679400_correction_task_on_finalized_underlay')
  await applyForwardMigration(db, '20270120680000_estimated_consumption_billing')
  await seed('update auth.users set email_confirmed_at=now() where id=$1', [ACTOR])
  await seed("insert into public.user_profiles(id,email,user_status) values ($1,'staff@example.test','active')", [ACTOR])
  await seed(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
    values ($1,$2,'admin','active',true,now()) on conflict (company_id, user_id) do update set membership_role = excluded.membership_role`, [A, ACTOR])
  await seed("insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing")
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select $1,$2,id,key,'allow','active',true from permissions where key='billing_underlay.export'`, [ACTOR, A])
  await seed("update public.metering_points set measurement_type='consumption' where id=$1", [own.point])
  await seed("update public.customer_supply_periods set end_date='2026-11-14' where id=$1", [own.supply])
  const snapshot = {
    snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3',
    energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25,
  }
  await seed(`update public.contract_price_snapshots set snapshot_json=$1, pricing_model='spot',
    snapshot_schema_version='gridex_contract_pricing_v7_signed_receipt',
    base_price_components_snapshot='[{"source_type":"spot","weight_percent":100}]' where company_id=$2`,
    [JSON.stringify(snapshot), A])
}, 300_000)

beforeEach(async () => {
  await seed("update public.contract_price_snapshots set snapshot_schema_version='gridex_contract_pricing_v7_signed_receipt' where id=$1", [next.price])
  await seed(`update public.customer_contracts set price_snapshot='{"source":"customer_contract_unsigned_edit"}' where id=$1`,
    [own.contract])
  await resetUnderlays()
  await db.exec('delete from gridex_underlay_generation.receipts; delete from gridex_underlay_generation.manual_runs')
  await receive(daily(1, 14, 10))
  await supplyTo(next, own)
  await seed("update public.customer_contracts set status='signed', ends_at='2026-11-14' where id=$1", [own.contract])
  await receive(daily(15, 30, 20), { who: next })
  await seed(`update public.normalized_metering_values set billing_gate_snapshot='{"status":"eligible"}'`)
})

afterAll(async () => {
  await stack.stop()
  vi.restoreAllMocks()
  expect(stack.unsupported).toEqual([])
})

const receipts = () => rows(`select request_scope->>'meteringPointId' point from gridex_underlay_generation.receipts
  where company_id=$1 and actor_user_id=$2 order by point`, [A, ACTOR])
const stored = () => rows(`select id,company_id,customer_id,supply_period_id,total_kwh::float8 kwh from public.billing_underlays`)

it.each([true, false])('avflyttarens ogiltiga pris hindrar inte inflyttaren eller omstarten (egen nyckel %s)', async (keyed) => {
  const run = () => generateManualUnderlaysForCompany({ ...input, ...(keyed ? { intentKey } : {}) })
  const result = await run()
  expect(result, JSON.stringify(result)).toMatchObject({ sourceRows: 30, readyForPricing: 1, needsReview: 1, underlays: 2 })
  const saved = await stored()
  expect(saved).toEqual([{ id: expect.any(String), company_id: A, customer_id: next.id, supply_period_id: next.supply, kwh: 320 }])
  expect(result).toMatchObject({ results: expect.arrayContaining([
    expect.objectContaining({ status: 'needs_review', underlayId: null, sourceRows: 14, heldPoint: expect.objectContaining({ meteringPointId: own.point }) }),
    expect.objectContaining({ status: 'ready_for_pricing', underlayId: saved[0].id, sourceRows: 16 }),
  ]) })
  expect(await run()).toEqual(result)
  expect(await stored()).toEqual(saved)
  expect(await rows('select id from public.customer_invoices')).toEqual([])
  if (keyed) expect(await receipts()).toEqual([{ point: own.point }, { point: null }])
})

it('inflyttarens ogiltiga v6-pris påverkar inte avflyttarens redan beräknade underlag', async () => {
  await seed("update public.customer_contracts set price_snapshot='{}' where id=$1", [own.contract])
  await seed("update public.contract_price_snapshots set snapshot_schema_version='gridex_contract_pricing_v6_selection' where id=$1", [next.price])
  const result = await generateManualUnderlaysForCompany({ ...input, intentKey })
  expect(result, JSON.stringify(result)).toMatchObject({ sourceRows: 30, readyForPricing: 1, needsReview: 1, underlays: 2 })
  expect(await stored()).toMatchObject([{ customer_id: own.id, supply_period_id: own.supply, kwh: 140 }])
})

it('ett nekat delkvitto rullar tillbaka kundens underlag och felet avbryter körningen', async () => {
  const run = () => generateManualUnderlaysForCompany({ ...input, intentKey })
  await db.exec(`alter table gridex_underlay_generation.receipts add constraint stop_part
    check (request_scope->>'meteringPointId' is null) not valid`)
  try {
    await expect(run()).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('stop_part') })
    expect(await receipts()).toEqual([])
    expect(await stored()).toEqual([])
  } finally {
    await db.exec('alter table gridex_underlay_generation.receipts drop constraint stop_part')
  }
  expect(await run()).toMatchObject({ readyForPricing: 1, needsReview: 1 })
  expect(await stored()).toMatchObject([{ customer_id: next.id, kwh: 320 }])
})

it.each([true, false])('omstart efter avbruten slutkvittering dubblerar inget underlag (egen nyckel %s)', async (keyed) => {
  const run = () => generateManualUnderlaysForCompany({ ...input, ...(keyed ? { intentKey } : {}) })
  await db.exec(`alter table gridex_underlay_generation.receipts add constraint stop_final
    check (request_scope->>'meteringPointId' is not null) not valid`)
  try {
    await expect(run()).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('stop_final') })
  } finally {
    await db.exec('alter table gridex_underlay_generation.receipts drop constraint stop_final')
  }
  expect(await receipts()).toEqual([{ point: own.point }])
  const saved = await stored()
  expect(saved).toHaveLength(1)
  const start = stack.calls.length
  expect(await run()).toMatchObject({ readyForPricing: 1, needsReview: 1 })
  expect(await stored()).toEqual(saved)
  expect(await rows('select id from public.customer_invoices')).toEqual([])
  if (keyed) {
    // Det beständiga delkvittot läses tillbaka utan en enda ny underlagsskrivning.
    expect(stack.calls.slice(start).map(call => call.path)).toEqual([
      'rpc/gridex_manual_underlay_run_v1', 'rpc/gridex_manual_underlay_run_v1',
    ])
    expect(await receipts()).toEqual([{ point: own.point }, { point: null }])
  }
})

it('automatiken har kvar bolagslåset och eget ärende för felande kund utan manuellt kvitto', async () => {
  const lockToken = uuid(800)
  const id = await service<string>('select public.gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) r',
    [A, input.billingMonth, ACTOR, lockToken])
  const result = await generateBillingUnderlaysForMonth({ ...input, automationRun: { id, lockToken } })
  expect(result).toMatchObject({ readyForPricing: 1, needsReview: 1, failedCustomerIds: [own.id] })
  expect(await rows("select customer_id from public.customer_data_tasks where task_type='invoice_review_required'"))
    .toEqual([{ customer_id: own.id }])
  expect(await stored()).toMatchObject([{ customer_id: next.id, kwh: 320 }])
  expect(await receipts()).toEqual([])
  await expect(generateBillingUnderlaysForMonth({ ...input, automationRun: { id, lockToken: uuid(801) } }))
    .rejects.toMatchObject({ message: expect.stringContaining('Månadskörningen avbröts') })
})
