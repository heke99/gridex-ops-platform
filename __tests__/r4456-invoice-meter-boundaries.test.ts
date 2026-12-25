// r4456: 15.4, NY.29, NY.54
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { productionForm } from './helpers/r443ProductionForm'
import { gridex, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { meterDay } from './helpers/agentMeterDay'

const file = vi.hoisted(() => ({ transform: (wire: string) => wire }))
// Change only the synthetic network operator's input, before parsing and source binding.
vi.mock('./helpers/utiltsNativeSourceFixture', async importOriginal => {
  const fixtures = await importOriginal<typeof import('./helpers/utiltsNativeSourceFixture')>()
  return { ...fixtures, utiltsTestEnvironmentWire: (wire: string) => fixtures.utiltsTestEnvironmentWire(file.transform(wire)) }
})
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  await chain.start()
  for (const c of productionForm.checks.filter(row => row.table === 'public.customer_operation_tasks')) {
    await stack.db().exec(`alter table public.customer_operation_tasks add constraint "r154_${c.name}" ${c.production} not valid`)
  }
}, 300000)
afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

type Account = Awaited<ReturnType<typeof chain.switchIn>>

async function ingest(a: Account, quantity: number, transform = (raw: string) => raw, quarter = false) {
  file.transform = transform
  try {
    const saved = await meterDay(stack.db(), {
      companyId: a.c.id, actorUserId: a.c.actor, pointId: a.pointId, external: a.point, customerId: a.customer,
      siteId: a.site, gridId: a.c.grid, sender: a.c.ediel, agent: gridex.ediel, receiver: NETWORK,
    }, a.start, quantity, { quarter })
    expect(saved.count).toBe(quarter ? 96 : 24)
    return saved.source
  } finally { file.transform = raw => raw }
}

async function invoice(a: Account) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const input = { companyId: a.c.id, billingMonth: a.start.slice(0, 7) }
  // Compare the actual records, including raw replies, acknowledgement outcome and queue state.
  const traffic = async () => (await stack.db().query(`
    select (select jsonb_agg(to_jsonb(m) order by m.id) from ediel_messages m where m.company_id=$1) messages,
           (select jsonb_agg(to_jsonb(o) order by o.id) from ediel_outbox o where o.company_id=$1) outbox`,
    [a.c.id])).rows
  const before = await traffic()
  const underlays = await generateBillingUnderlaysForMonth({ ...input, createdBy: a.c.actor })
  const prices = underlays.readyForPricing ? await calculatePricingPreviewForBillingMonth({ ...input, persist: true }) : null
  const drafts = await prepareInvoiceDraftsForReview({ ...input, environment: 'test', provider: 'file_export', actorUserId: a.c.actor })
  const rows = (await stack.db().query(`select total_kwh::float8 kwh, amount_inc_vat::float8 amount, status
    from customer_invoices where company_id=$1 and customer_id=$2`, [a.c.id, a.customer])).rows
  const tasks = (await stack.db().query(`select task_type,status from customer_data_tasks
    where company_id=$1 and customer_id=$2 and metering_point_id=$3 and customer_site_id=$4`,
  [a.c.id, a.customer, a.pointId, a.site])).rows
  expect(await traffic()).toEqual(before)
  return { underlays, prices, drafts, rows, tasks }
}

async function account(n: number) {
  const a = await chain.switchIn(principals[n])
  await chain.activate(a)
  return a
}

it('reads 24 measured zeros without a gap and creates no draft for an energy-only zero bill', async () => {
  const a = await account(0)
  await ingest(a, 0)
  const result = await invoice(a)
  expect(result.underlays).toMatchObject({ sourceRows: 24, readyForPricing: 1, needsReview: 0 })
  expect(result.prices).toMatchObject({ priced: 0, failed: 1, errors: [expect.stringContaining('noll')] })
  expect(result.drafts.created).toBe(0)
  expect(result.rows).toEqual([])
}, 240000)

async function reviews(a: Account) {
  return (await stack.db().query<{id:string,reason:string,version:string}>(`select id,metadata->>'reason' reason,metadata->>'version' version
    from customer_operation_tasks where company_id=$1 and customer_id=$2 and metering_point_id=$3
    and task_type='billing_consumption_review' and status='open'`, [a.c.id,a.customer,a.pointId])).rows
}

async function release(a: Account, task: { id: string, version: string }, actor = a.c.actor, reason = 'Kontrollerat mot mätaren') {
  return stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims', $1,true),set_config('request.jwt.claim.sub',$2,true)",
      [JSON.stringify({ role:'authenticated',sub:actor }),actor])
    await tx.exec('set local role authenticated;set local row_security=on')
    return (await tx.query<{ ok:boolean }>('select gridex_release_consumption_day_v1($1,$2,$3,$4) ok',
      [a.c.id,task.id,task.version,reason])).rows[0].ok
  })
}

it('never makes an unbound credit from a negative consumption day', async () => {
  const a = await account(1)
  await ingest(a, -1)
  expect((await stack.db().query('select id from customer_invoices where company_id=$1 and customer_id=$2',
    [a.c.id, a.customer])).rows).toEqual([])
  const result = await invoice(a)
  expect(result.rows).toEqual([])
  expect(result.underlays.readyForPricing).toBe(0)
  expect(await reviews(a)).toMatchObject([{reason:'negative_day'}])
  expect((await invoice(a)).rows).toEqual([])
  const tasks = await reviews(a)
  expect(tasks).toHaveLength(1)
  expect(await release(a,tasks[0])).toBe(false)
}, 240000)

const high = (raw: string) => raw.replace("QTY+136:1'", "QTY+136:999999'")

it('holds an unflagged hour over the registered annual amount', async () => {
  const a = await account(3)
  await stack.db().query('update metering_points set estimated_annual_consumption_kwh=15000 where company_id=$1 and id=$2',[a.c.id,a.pointId])
  await ingest(a, 1, high)
  const result = await invoice(a)
  expect(result.rows).toEqual([])
  expect(result.underlays).toMatchObject({ sourceRows: 24, readyForPricing: 0 })
  const tasks = await reviews(a)
  expect(tasks).toMatchObject([{reason:'annual_limit'}])
  const task = tasks[0]
  expect(await release(a,task,principals[0].actor)).toBe(false)
  expect(await release(a,task,a.c.actor,'   ')).toBe(false)
  expect(await release(a,{...task,version:'0'.repeat(64)})).toBe(false)
  expect(await release(a,task)).toBe(true)
  expect(await release(a,task)).toBe(false)
  expect((await invoice(a)).rows).toEqual([{ kwh:1000022,amount:2250049.5,status:'draft' }])
  expect((await stack.db().query(`select payload->'consumption_review' as facts from billing_underlays
    where company_id=$1 and customer_id=$2 and contract_id=$3`, [a.c.id,a.customer,a.contract])).rows)
    .toMatchObject([{facts:{held:false,noReference:false,maxHourKwh:expect.stringMatching(/^999999(\.0+)?$/),maxDayKwh:expect.stringMatching(/^1000022(\.0+)?$/)}}])
}, 240000)

it('routes the same hour with estimated quality to the correct customer and blocks the draft', async () => {
  const a = await account(2)
  await ingest(a, 1, raw => high(raw).replace("STS+7++21::260'", "STS+8+56'"))
  const result = await invoice(a)
  expect(result.underlays).toMatchObject({ sourceRows: 23, readyForPricing: 0, needsReview: 1 })
  expect(result.tasks).toContainEqual({ task_type: 'contact_grid_owner', status: 'open' })
  expect(result.drafts).toMatchObject({ created: 0, blocked: 1 })
  expect(result.rows).toEqual([])
}, 240000)

it('a pending Z10 exchange leaves both days of supplied energy in a single draft', async () => {
  const { exchangeMeter } = await import('./helpers/invoiceMeterExchange')
  const oct = agentChain(stack, { start: '2026-10-30', end: '2026-11-02' })
  const a = await oct.switchIn(principals[1], 'unplanned')
  await oct.activate(a)
  const first = await ingest(a, 0.25, undefined, true)
  const z10 = await exchangeMeter(stack.db(), a)
  const second = await ingest({ ...a, start: '2026-10-31' }, 0.5, undefined, true)
  const result = await invoice(a)
  expect((await stack.db().query(`select status, proposed_action#>>'{objects,0,registers,0,meterNumber}' meter
    from ediel_inbound_cases where company_id=$1 and ediel_message_id=$2 and message_code='Z10'`,
  [a.c.id, z10])).rows).toEqual([{ status: 'pending_review', meter: 'NEW' }])
  expect((await stack.db().query(`select count(*)::int intervals, count(distinct period_start)::int instants
    from normalized_metering_values where company_id=$1 and customer_id=$2 and metering_point_id=$3
    and source_message_id in ($4,$5)`, [a.c.id, a.customer, a.pointId, first, second])).rows)
    .toEqual([{ intervals: 192, instants: 192 }])
  expect(result.underlays).toMatchObject({ sourceRows: 192, readyForPricing: 1, underlays: 1 })
  expect(result.rows).toEqual([{ kwh: 72, amount: 126, status: 'draft' }])
  expect((await stack.db().query(`select payload->'consumption_review' as facts from billing_underlays
    where company_id=$1 and customer_id=$2 and contract_id=$3`, [a.c.id,a.customer,a.contract])).rows)
    .toMatchObject([{facts:{held:false,noReference:true,maxHourKwh:expect.stringMatching(/^2(\.0+)?$/),maxDayKwh:expect.stringMatching(/^48(\.0+)?$/)}}])
}, 240000)
