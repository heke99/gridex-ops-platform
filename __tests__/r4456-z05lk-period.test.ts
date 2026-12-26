// r4456: 13.7b, NY.63, PM.10
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Only the live deployment's capability attestation is absent in this in-memory schema.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-01' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try { await chain.start() } finally { clock.mockRestore() }
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})


it.each(principals)('Z05LK binds the exact contract window at month-end for $key',async c=>{
  const received = new Date(c.n===1 ? '2026-12-01T10:00:00+01:00' : '2026-12-10T10:00:00+01:00')
  vi.setSystemTime(received)
  expect((await stack.db().query('select clock_timestamp() as at')).rows).toEqual([{at:received}])
  const a=await chain.switchIn(c)
  const p=await chain.activate(a)
  const db=stack.db()
  const quarter=c.n>2, count=quarter ? 96 : 24
  const late=c.n%2===0
  if (!late) await chain.moveOut(a,p)
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  await chain.readings(a,'2026-11-30',count,{quarter})
  const outside=await chain.readings(a,'2026-12-01')
  if (late) await chain.moveOut(a,p)

  expect((await db.query(`select
    gridex_billing_source.ordinary_ended_supply_v1(sp,c,sp.market_start_at,sp.market_end_at) as whole,
    gridex_billing_source.ordinary_ended_supply_v1(sp,c,sp.market_end_at,sp.market_end_at+interval '15 minutes') as after,
    gridex_billing_source.ordinary_ended_supply_v1(sp,c,sp.market_start_at,sp.market_end_at+interval '1 microsecond') as overlap,
    gridex_billing_source.ordinary_ended_supply_v1(sp,jsonb_populate_record(c,jsonb_build_object('ended_at','2026-12-03')),sp.market_start_at,sp.market_end_at) as wrong
    from customer_supply_periods sp join customer_contracts c on c.id=sp.contract_id and c.company_id=sp.company_id
    where sp.id=$1 and sp.company_id=$2`,[p,c.id])).rows).toEqual([{whole:true,after:false,overlap:false,wrong:false}])
  await chain.invoice(a,'2026-11',p,24)
  const {generateBillingUnderlaysForMonth}=await import('@/lib/billing/underlayEngine')
  const next=await generateBillingUnderlaysForMonth({companyId:c.id,billingMonth:'2026-12',createdBy:c.actor})
  expect(next.readyForPricing).toBe(0)
  expect((await db.query(`select count(distinct item.source_normalized_metering_value_id)::int as sources,
    min(item.period_start) as start,max(item.period_end) as stop
    from invoice_export_items i join billing_underlay_items item on item.company_id=i.company_id and item.billing_underlay_id=i.billing_underlay_id
    where i.company_id=$1 and i.customer_id=$2 and i.customer_contract_id=$3`,[c.id,a.customer,a.contract])).rows)
    .toEqual([{sources:count,start:new Date('2026-11-29T23:00Z'),stop:new Date('2026-11-30T23:00Z')}])
  const issues=(await db.query(`select id from ediel_unresolved_items where company_id=$1 and source_message_id=$2
    and issue_type='billing_period_missing' and status='open'`,[c.id,outside])).rows
  // Ett ärende per anläggning och månad, inte ett per timme (NY.59).
  expect(issues.length).toBe(1)
},240000)
