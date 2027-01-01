// r4456: 14.2, G2-BRP-ANSVAR
import { expect, it, vi } from 'vitest'
import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'

const io = vi.hoisted(() => ({ events: [] as string[], finish: vi.fn() }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: vi.fn() }))
vi.mock('@/lib/production/compensationMonth', () => ({ prepareProductionMonth: async () => ({ receipts: [], blocked: 0 }) }))
vi.mock('@/lib/automation/locks', () => ({ releaseAutomationLock: vi.fn() }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ getBillingPeriodLock: async () => null }))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [] }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({
  results: ['missing','failed','ok','ok'].map(underlayId => ({underlayId,status:'ready_for_pricing'})),
}) }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: async () => {
  io.events.push('drafts')
  return {underlays:3,created:3,blocked:0,failed:0}
} }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name:string, args:Record<string,unknown>) => {
    if(name==='gridex_reconcile_brp_days_v1') {
      const underlayId = args.p_underlay_id
      io.events.push(String(args.p_company_id)+'/'+underlayId)
      if(underlayId==='failed') throw Error('unlogged detail')
      return {data:{underlayId,days:[{day:'2027-07-01'}],heldDays:underlayId==='missing'?1:0,settledDays:underlayId==='ok'?1:0}}
    }
    if(name==='ediel_stale_production_periods_v1') return {data:[]}
    if(args.p_metadata) io.finish(args.p_metadata)
    return {data:'run'}
  },
} }))

it.each(['A','B','own'])('avstämning före utkast, lokalt stopp och bevarade dygn för %s', async companyId => {
  io.events.length=0
  const companyConfig = {id:companyId,status:'active',is_active:true,billing_automation_enabled:true,
    invoice_export_enabled:true,invoice_export_target_system:'file_export',billing_provider_environment:'production'}
  const run = await runMonthlyBillingAutomationForCompany({companyId,companyConfig,billingMonth:'2027-07',actorUserId:'actor'})
  expect(io.events).toEqual(['missing','failed','ok'].map(id=>companyId+'/'+id).concat('drafts'))
  expect(run).toMatchObject({prepared:3,blocked:2,status:'completed_with_blockers'})
  expect(io.finish).toHaveBeenLastCalledWith(expect.objectContaining({brp_days:[
    expect.objectContaining({heldDays:1}), {underlayId:'failed',reviewRequired:true},expect.objectContaining({settledDays:1}),
  ]}))
})
