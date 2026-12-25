// r4456: 18.6
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { ACTOR, rows, service } from './helpers/billingUnderlayFixture'
import { readings, setupYear, stack } from './helpers/invoiceYear'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))

beforeAll(setupYear,180_000)
afterAll(async()=> { await stack.stop() })

// Independently calculated with Python Decimal ROUND_HALF_UP on net öre, then VAT.
// 743 × 1 + 3.25 and 4.75 + 743 × 2 kWh. Prices 81/97, 95/111 and 119/135 öre.
const expected = [
  [[60446,15112,75558],[144603,36151,180754]],
  [[70894,17724,88618],[165473,41368,206841]],
  [[88804,22201,111005],[201251,50313,251564]],
]

async function prepare(companyId:string,billingMonth:string) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const { withBillingLease } = await import('@/lib/billing/monthLease')
  const { calculatePricingPreviewForBillingMonth, lockPricingPreview } = await import('@/lib/pricing/engine')
  const lockToken = randomUUID()
  const id = await service<string>('select gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) r',[companyId,billingMonth,ACTOR,lockToken])
  const run = {id,lockToken}
  expect(id).toBeTruthy()
  const generated = await generateBillingUnderlaysForMonth({companyId,billingMonth,createdBy:ACTOR,automationRun:run})
  expect(generated,JSON.stringify(generated)).toMatchObject({readyForPricing:1})
  await withBillingLease({companyId,periodMonth:billingMonth,runId:id,lockToken}, async () => {
    const prices = await calculatePricingPreviewForBillingMonth({companyId,billingMonth,persist:true})
    expect(prices,JSON.stringify(prices).slice(0,800)).toMatchObject({priced:1})
    for (const row of prices.results) {
      if (!row.pricingRunId) throw new Error('pricing_run_missing')
      await lockPricingPreview({companyId,pricingRunId:row.pricingRunId,actorUserId:ACTOR})
    }
  })
  const invoice = await prepareInvoiceDraftsForReview({companyId,billingMonth,provider:'nordfin',environment:'test',actorUserId:ACTOR},run)
  expect(invoice,JSON.stringify(invoice)).toMatchObject({created:1,failed:0,blocked:0})
  await service("select gridex_finish_monthly_billing_run_v1($1,$2,$3,$4,$5,'completed',1,0,1,null,'{}') r",[companyId,billingMonth,id,ACTOR,lockToken])
  await service('select gridex_release_automation_lock($1,$2) r',['billing-monthly-prepare:'+companyId+':'+billingMonth,lockToken])
}

async function number(companyId:string,billingMonth:string,expectedNumber:string) {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  const { isFileProvider } = await import('@/lib/billing/providers/registry')
  const expectedPath = {provider:'nordfin',environment:'test'} as const
  expect(isFileProvider(expectedPath.provider)).toBe(true)
  const selection=await readInvoiceApprovalSelection({companyId,billingMonth,...expectedPath})
  expect(selection.entries).toHaveLength(1)
  // File mode only approves. No file generation, export or dispatch.
  const approved=await approveAndSendReadyInvoicesForMonth({companyId,billingMonth,actorUserId:ACTOR,
    reviewedSelectionSha256:selection.sha256,expectedPath})
  expect(approved,JSON.stringify(approved)).toMatchObject({approved:1,failed:0,sent:0,approveOnly:true})
  const entry=selection.entries[0]
  for(let n=0;n<2;n++){
    const result = await service("select gridex_issue_nordfin_invoice_numbers_v1($1,'test',$2,$3) r",[companyId,[entry.invoiceExportItemId],ACTOR])
    const issued = [{itemId:entry.invoiceExportItemId,invoiceNumber:expectedNumber}]
    expect(result).toEqual(n===0?{issued,existing:[]}:{issued:[],existing:issued})
    expect(await rows('select invoice_number from customer_invoices where company_id=$1 and id=$2',
      [companyId,entry.customerInvoiceId])).toEqual([{invoice_number:expectedNumber}])
  }
}

it('prices the last December hour received in January under the expiring terms in three companies',async()=>{
  await readings('dec')
  expect(await rows(`select count(*)::int hours, max(period_end)='2026-12-31 22:00Z' last_missing
    from normalized_metering_values join cohort on company_id=c group by c`)).toEqual(
      Array(3).fill({hours:743,last_missing:true}))
  const companies=await rows<{c:string,i:number}>('select c,i from cohort order by i')
  expect(companies).toHaveLength(3)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  for (const {c} of companies) {
    const incomplete = await generateBillingUnderlaysForMonth({companyId:c,billingMonth:'2026-12',createdBy:ACTOR})
    expect(incomplete,JSON.stringify(incomplete).slice(0,600)).toMatchObject({readyForPricing:0,needsReview:1})
    expect(await rows('select id from customer_invoices where company_id=$1',[c])).toEqual([])
  }
  await readings('late')
  await readings('jan')
  for(const [n,billingMonth] of ['2026-12','2027-01'].entries()){
    for(const {c,i} of companies){
      await prepare(c,billingMonth)
      const saved=await rows(`select (amount_ex_vat*100)::int ex,(vat_amount*100)::int vat,(amount_inc_vat*100)::int inc,
        total_kwh::float kwh from customer_invoices where company_id=$1 and invoice_number is null and status='draft'`,[c])
      const [ex,vat,inc]=expected[i-1][n]
      expect(saved).toEqual([{ex,vat,inc,kwh:n===0?746.25:1490.75}])
      await number(c,billingMonth,n===0?'OWN-000100009':'OWN-000100010')
    }
  }
  // Trace the two boundary hours back through each stored invoice to the source message.
  const boundary = await rows(`
    select r.i,r.n,count(*)::int hours,count(distinct x.source_normalized_metering_value_id)::int sources,
      count(*) filter(where x.period_start='2026-12-31 22:00Z' and x.quantity=3.25
        and m.message_received_at='2027-01-04 10:00Z')::int late,
      count(*) filter(where x.period_start='2026-12-31 23:00Z' and x.quantity=4.75)::int first
    from rates r
    join billing_underlays b on (b.company_id,b.customer_id,b.supply_period_id,b.contract_price_snapshot_id)=(r.c,r.u,r.sp,r.pr)
    join customer_invoices a on (a.company_id,a.customer_id,a.billing_underlay_id)=(r.c,r.u,b.id)
    join billing_underlay_items x on (x.company_id,x.billing_underlay_id)=(r.c,b.id)
    join normalized_metering_values v on (v.company_id,v.id)=(r.c,x.source_normalized_metering_value_id)
    join ediel_messages m on (m.company_id,m.id)=(r.c,v.source_message_id)
    where (b.underlay_year,b.underlay_month)=(2026+r.n,12-11*r.n)
    group by r.i,r.n order by r.i,r.n`)
  expect(boundary).toEqual([1,2,3].flatMap(i=>[
    {i,n:0,hours:744,sources:744,late:1,first:0},
    {i,n:1,hours:744,sources:744,late:0,first:1},
  ]))
  expect(await rows(`select next_number::int n from company_number_sequences join cohort on company_id=c
    where sequence_key='nordfin_issuer_test'`)).toEqual(Array(3).fill({n:100011}))
  expect(stack.unsupported).toEqual([])
},240_000)

// SV.09. A date for bookkeeping is explicit, never inferred from the receipt or delivery date.
it('distinguishes calendar and split fiscal years at the same December boundary',async()=>{
  expect(await rows(`select i,
      gridex_metering_earliest_erasure_day_v1(c,'2026-12-31 23:00Z','supplier','2026-12-31')::text dec,
      gridex_metering_earliest_erasure_day_v1(c,'2026-12-31 23:00Z','supplier','2027-01-01')::text late,
      gridex_metering_earliest_erasure_day_v1(c,'2027-01-31 23:00Z','supplier','2027-01-31')::text jan
    from cohort order by i`)).toEqual([
    {i:1,dec:'2034-01-01',late:'2035-01-01',jan:'2035-01-01'},
    {i:2,dec:'2035-01-01',late:'2035-01-01',jan:'2035-01-01'},
    {i:3,dec:'2035-01-01',late:'2035-01-01',jan:'2035-01-01'},
  ])
})
