import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { ACTOR, rows, service } from './billingUnderlayFixture'

export async function prepare(companyId:string,billingMonth:string) {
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

export async function issueNumber(companyId:string,billingMonth:string,expectedNumber:string) {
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
  return entry
}
