import AuditPage from '@/app/admin/audit/page'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { rebuildPlatformAnalyticsAction as rebuild, runPlatformForecastAction, runPlatformForecastReceiptAction as forecast } from '@/app/admin/platform/analytics/actions'
import { GET as scheduled } from '@/app/api/cron/analytics/daily/route'
import PlatformAnalyticsPage from '@/app/admin/platform/analytics/page'

const actor = '10000000-0000-4000-8000-000000000001'
const A = '10000000-0000-4000-8000-000000000002'
const B = '10000000-0000-4000-8000-000000000003'
const C = '10000000-0000-4000-8000-000000000004'
const D = '10000000-0000-4000-8000-000000000005'
const phase = {
  monthly:'gridex_rebuild_company_analytics_month',
  quality:'gridex_scan_data_quality_v1',
  source:'gridex_company_has_customer_data',
  inventory:'gridex_forecast_point_inventory_v2',
  periodTotal:'gridex_forecast_metering_period_totals_v1',
}
const io = vi.hoisted(()=>({
  overview:vi.fn().mockResolvedValue([]), guard:vi.fn(), revalidate:vi.fn(), fetch:vi.fn<typeof fetch>(), alerts:vi.fn(),
  roster:[] as string[], timeline:[] as string[],
  fail:new Set<string>(), skipped:new Set<string>(),
  skippedMonthly:new Set<string>(),
  audit:[] as Array<Record<string,unknown>>,
  forecastWrites:[] as Array<Record<string,unknown>>,
  usage:[] as Array<Record<string,unknown>>,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/analytics/platformOverview',()=>({readPlatformOverview:io.overview}))
vi.mock('next/cache', async original => ({ ...await original<typeof import('next/cache')>(), revalidatePath: io.revalidate }))
vi.mock('@/lib/admin/guards',()=>({
  requirePlatformAdminAccess:io.guard, requireAdminPageKeyAccess:io.guard, isPlatformAdminContext:()=>true,
}))
vi.mock('@/lib/tenant/adminScope',()=>({resolveAdminTenantReadScope:async()=>({companyId:null})}))
vi.mock('@/components/admin/CompanySelect',()=>({default:()=>null}))
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/lib/analytics/alerts',()=>({refreshDashboardAlerts:io.alerts}))
vi.mock('@/lib/forecasting/meteringPointForecast',async original=>({
  ...await original<typeof import('@/lib/forecasting/meteringPointForecast')>(),
  calculateMeteringPointForecast:async()=>({forecastKwh:100,confidenceScore:1,method:'history',issues:[]}),
}))
vi.mock('@/lib/supabase/service',async()=>{
  const {createClient} = await import('@supabase/supabase-js')
  return {supabaseService:createClient('http://127.0.0.1:1','synthetic-service-auth',{
    auth:{autoRefreshToken:false,persistSession:false},global:{fetch:io.fetch},
  })}
})

const fail = () => Response.json({code:'XX000',message:'SYNTHETIC secret error detail'},{status:400})
async function fetchFixture(input:Parameters<typeof fetch>[0], init?:RequestInit) {
  const request = new Request(input,init)
  const url = new URL(request.url)
  expect(url.origin).toBe('http://127.0.0.1:1')
  const name = url.pathname.split('/').at(-1)
  const method = request.method
  const body = method==='GET' ? {} : await request.json() as Record<string,unknown>
  if(name==='companies') {
    // Listan läses sida för sida tills en tom sida kommer.
    const after = url.searchParams.get('id')?.replace('gt.','') ?? ''
    if(!after) io.timeline.push('roster')
    expect(url.searchParams.get('status')).toBe('in.(active,onboarding)')
    return io.fail.has('roster') ? fail() : Response.json(io.roster.filter(id=>id>after).sort().map(id=>({id})))
  }
  if(name==='audit_logs') {
    if(method==='GET') return Response.json(io.audit)
    const action = String(body.action)
    io.timeline.push('audit:'+action)
    if (io.fail.has('audit:'+action) || io.fail.has('audit:any')) return fail()
    io.audit.push({...body,id:A+'-'+io.audit.length,created_at:'2026-12-12T00:30:00Z'})
    return new Response(null,{status:201})
  }
  if(name==='platform_usage_events') {
    io.usage.push(body)
    return new Response(null,{status:201})
  }
  if(name==='forecast_runs') {
    const companyId = String(body.company_id ?? url.searchParams.get('company_id')?.slice(3))
    const id = companyId+'-run'
    if(method==='GET') {
      if(io.fail.has('read:'+companyId)) return fail()
      if(url.searchParams.get('id')!=='eq.'+id || url.searchParams.get('forecast_run_items.company_id')!=='eq.'+companyId ||
          url.searchParams.get('select')!=='id,status,forecast_run_items(count)') return fail()
      const count=io.forecastWrites.filter(row=>row.forecast_run_id===id && row.company_id===companyId).length
      const status=io.forecastWrites.findLast(row=>row.runId===id)?.status
      return Response.json([{id,status,forecast_run_items:[{count}]}])
    }
    // Städningen före start gäller bara bolagets egna körningar som har stått länge.
    if(method==='PATCH' && !url.searchParams.has('id')) {
      expect(body.status).toBe('failed')
      expect(url.searchParams.get('company_id')).toBe('eq.'+companyId)
      expect(url.searchParams.get('status')).toBe('eq.running')
      expect(url.searchParams.get('created_at')).toBe('lt.2026-12-12T06:00:00.000Z')
      return new Response(null,{status:204})
    }
    if(io.fail.has('create:'+companyId)) return fail()
    io.forecastWrites.push({companyId,runId:id,method,status:body.status})
    if(method==='POST') return Response.json({id},{status:201})
    return new Response(null,{status:204})
  }
  if(name==='forecast_run_items') {
    if (io.fail.has(`item:${body.company_id}:${body.metering_point_id}`)) return fail()
    io.forecastWrites.push(body)
    return new Response(null,{status:201})
  }
  const companyId = String(body.p_company_id ?? body.p_company)
  io.timeline.push(name+':'+companyId+':'+String(body.p_month ?? ''))
  if (io.fail.has(name+':'+companyId)) return fail()
  if(name===phase.monthly) return Response.json({
    month:body.p_month, forecast_run_id:null, customers:io.skippedMonthly.has(companyId)?0:1,
    bidding_zones:0,grid_owners:0,...(io.skippedMonthly.has(companyId)?{skipped:'no_customer_data'}:{}),
  })
  if(name===phase.quality) return Response.json({issues:companyId===A?4:7})
  if(name==='gridex_resolve_managed_quality_rule_v1') return new Response(null,{status:204})
  if(name===phase.source) return Response.json(!io.skipped.has(companyId))
  if(name===phase.inventory) {
    const point = {
      id:companyId+'-point',customer_id:companyId+'-customer',site_id:null,grid_owner_id:null,
      bidding_zone_code:'SE3',lifecycle_supply_fraction:null,source_customer:{company_id:companyId,source:'manual'},
    }
    const points = io.fail.has(`item:${companyId}:${companyId}-point-2`)
      ? [point, {...point, id:companyId+'-point-2'}] : [point]
    return Response.json([{total_count:points.length,points}])
  }
  if(name===phase.periodTotal) return Response.json([{total_kwh:110,value_count:1}])
  throw new Error('Unexpected synthetic query '+name)
}

beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2026-12-12T12:00:00Z'))
  io.roster=[A,B,C]
  io.timeline=[];io.fail.clear();io.skipped.clear();io.skippedMonthly.clear();io.audit=[];io.forecastWrites=[];io.usage=[]
  io.guard.mockReset().mockResolvedValue({userId:actor,email:'synthetic@example.invalid'})
  io.revalidate.mockReset()
  io.alerts.mockReset().mockResolvedValue(undefined)
  io.fetch.mockReset().mockImplementation(fetchFixture)
})
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllEnvs()})

function summary() {
  const [initial,final] = io.audit
  expect(initial?.metadata).toMatchObject({status:'started',month:'2026-12-01',operationId:expect.any(String)})
  expect(final?.entity_id).toBe(initial?.entity_id)
  expect((final?.metadata as Record<string, unknown>).operationId).toBe(initial?.entity_id)
  expect(initial?.actor_user_id).toBe(actor)
  expect(final?.actor_user_id).toBe(actor)
  expect(initial?.company_id).toBeNull()
  expect(io.audit).toHaveLength(2)
  return final
}


const emptyCounts = { completedCompanyCount:0,partialCompanyCount:0,failedCompanyCount:0,
  skippedCompanyCount:0,unconfirmedCompanyCount:0,companyCount:1 }

it('renders the actual page with two receipt forms even when refreshing the overview returns no data', async()=>{
  const page = renderToStaticMarkup(await PlatformAnalyticsPage())
  expect(page).toContain('Bygg om analytics')
  expect(page).toContain('Kör prognos')
  expect(page).toContain('role="status"')
  io.overview.mockResolvedValueOnce(null)
  const degraded = renderToStaticMarkup(await PlatformAnalyticsPage())
  expect(degraded).toContain('Bolagsunderlaget kunde inte bekräftas')
  expect(degraded).toContain('Bygg om analytics')
  expect(degraded).toContain('Kör prognos')
})

it('returns actionable first-party receipts for all analytical failures, empty roster and roster failure',async()=>{
  io.roster=[A]
  io.fail.add(phase.monthly+':'+A)
  const failed=await rebuild()
  expect(failed).toMatchObject({status:'failed',operationId:expect.any(String),
    counts:{...emptyCounts,failedCompanyCount:1}})
  expect(JSON.stringify(failed)).not.toContain(A)
  expect(summary().entity_id).toBe(failed.operationId)
  expect(io.timeline).not.toContain(phase.monthly+':'+B+':2026-12-01')
  io.audit=[]
  io.roster=[]
  await expect(rebuild()).resolves.toMatchObject({status:'skipped',counts:{...emptyCounts,companyCount:0}})
  io.audit=[]
  io.fail.add('roster')
  await expect(rebuild()).resolves.toMatchObject({status:'failed',reason:'inventory',counts:null})
  expect(summary().metadata).toMatchObject({failureStage:'inventory'})
})

it('reports unknown outcome after the first forecast item has already been durably accepted', async()=>{
  const logged=vi.spyOn(console,'error').mockImplementation(()=>undefined)
  io.roster=[A]
  io.fail.add(`item:${A}:${A}-point-2`)
  const receipt=await forecast()
  expect(io.forecastWrites).toEqual([
    expect.objectContaining({companyId:A,method:'POST',status:'running',runId:A+'-run'}),
    expect.objectContaining({company_id:A,forecast_run_id:A+'-run',metering_point_id:A+'-point'}),
    expect.objectContaining({companyId:A,method:'PATCH',status:'failed',runId:A+'-run'}),
  ])
  expect(receipt).toMatchObject({status:'unconfirmed',counts:{...emptyCounts,unconfirmedCompanyCount:1}})
  expect(JSON.stringify(receipt)).not.toContain(A+'-run')
  expect(summary()).toMatchObject({action:'platform_forecast_run_unconfirmed', metadata:{
    status:'unconfirmed', companyResults:[{companyId:A,status:'unconfirmed',errorCode:'forecast_unconfirmed'}]
  }})
  expect(summary().metadata).toMatchObject({companyResults:[{forecastRunId:A+'-run',lastConfirmedPhase:'items_persisted',persistedItems:1}]})
  expect(JSON.stringify(logged.mock.calls)).not.toContain('SYNTHETIC secret error detail')
})

it('distinguishes known completions from a technical error even after a forecast was marked completed', async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>undefined)
  io.roster=[A,B,C]
  io.fail.add(phase.monthly+':'+B)
  io.skipped.add(C)
  const receipt=await forecast()
  expect(io.forecastWrites).toContainEqual(expect.objectContaining({companyId:B,method:'PATCH',status:'completed',runId:B+'-run'}))
  // Utan nyckeltal är körningen misslyckad, även om alla rader är sparade.
  expect(io.forecastWrites.findLast(row=>row.runId===B+'-run')).toMatchObject({method:'PATCH',status:'failed'})
  expect(receipt).toMatchObject({status:'partial',counts:{...emptyCounts,companyCount:3,
    completedCompanyCount:1,skippedCompanyCount:1,unconfirmedCompanyCount:1}})
  const final=summary()
  expect((final.metadata as Record<string, unknown>).companyResults).toEqual(expect.arrayContaining([
    expect.objectContaining({companyId:A,status:'completed',forecastRunId:A+'-run'}),
    expect.objectContaining({companyId:B,status:'unconfirmed',errorCode:'forecast_unconfirmed'}),
    {companyId:C,status:'skipped',reason:'no_customer_data'},
  ]))
  expect(final.metadata).toMatchObject({companyResults:expect.arrayContaining([
    expect.objectContaining({companyId:B,forecastRunId:B+'-run',lastConfirmedPhase:'items_persisted',persistedItems:1}),
  ])})
  expect(JSON.stringify(receipt)).not.toContain(B+'-run')
})

it('retains only acknowledged IDs on unavailable readback and never guesses a failed creation',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>undefined)
  io.roster=[A,B,C]
  io.fail.add(phase.inventory+':'+A)
  io.fail.add('read:'+A)
  io.fail.add('create:'+B)
  await expect(forecast()).resolves.toMatchObject({status:'partial',counts:{unconfirmedCompanyCount:2,completedCompanyCount:1}})
  const rows=(summary().metadata as {companyResults:Record<string,unknown>[]}).companyResults
  const ack=rows.find(row=>row.companyId===A)
  expect(ack).toMatchObject({forecastRunId:A+'-run',lastConfirmedPhase:'run_created'})
  expect(ack).not.toHaveProperty('persistedItems')
  const unknown=rows.find(row=>row.companyId===B)
  expect(unknown).toMatchObject({status:'unconfirmed'})
  expect(unknown).not.toHaveProperty('forecastRunId')
  expect(unknown).not.toHaveProperty('lastConfirmedPhase')
})

it('returns different user receipts for unavailable start and final audit',async()=>{
  io.fail.add('audit:any')
  await expect(rebuild()).resolves.toMatchObject({status:'failed',reason:'start_audit',counts:null,
    operationId:expect.any(String)})
  expect(io.timeline).toEqual(['audit:platform_analytics_rebuilt_started'])
  expect(io.audit).toHaveLength(0)
  io.fail.clear()
  io.fail.add('audit:platform_analytics_rebuilt')
  const postWrite=await rebuild()
  expect(postWrite).toMatchObject({status:'unconfirmed',reason:'final_audit',counts:null,
    operationId:expect.any(String)})
  expect(io.audit).toHaveLength(1)
  expect(postWrite.operationId).toBe(io.audit[0].entity_id)
  expect(io.timeline).toContain(phase.quality+':'+C+':2026-12-01')
})

it('keeps both the normal page and submitted action behind the ordinary guard',async()=>{
  io.guard.mockRejectedValue(new Error('synthetic platform redirect'))
  await expect(PlatformAnalyticsPage()).rejects.toThrow('synthetic platform redirect')
  await expect(rebuild()).rejects.toThrow('synthetic platform redirect')
  expect(io.timeline).toEqual([])
  expect(io.revalidate).not.toHaveBeenCalled()
})

it('continues after a partial analysis and renders the operation status in the existing revisions page', async()=>{
  io.fail.add(phase.quality+':'+B)
  await expect(rebuild()).resolves.toMatchObject({operationId:expect.any(String)})
  const final=summary()
  expect(final.action).toBe('platform_analytics_rebuilt_partial')
  expect(final.metadata).toMatchObject({status:'partial',companyCount:3,completedCompanyCount:2,
    partialCompanyCount:1,failedCompanyCount:0,skippedCompanyCount:0,
    companyResults:expect.arrayContaining([
      {companyId:A,status:'completed',issues:4,metricsStatus:'completed'},
      {companyId:B,status:'partial',errorCode:'data_quality_failed',metricsStatus:'completed'},
      {companyId:C,status:'completed',issues:7,metricsStatus:'completed'},
    ]),
  })
  expect(io.timeline[0]).toBe('audit:platform_analytics_rebuilt_started')
  expect(io.timeline.at(-1)).toBe('audit:platform_analytics_rebuilt_partial')
  expect(io.timeline).toContain(phase.quality+':'+C+':2026-12-01')
  expect(io.revalidate.mock.calls).toEqual([['/admin/platform/analytics'],['/admin/audit']])
  const html = renderToStaticMarkup(await AuditPage({searchParams:Promise.resolve({q:final.entity_id as string})}))
  expect(html).toContain('platform_analytics_rebuilt_partial')
  expect(html).not.toContain('SYNTHETIC secret error detail')
})

it('distinguishes a forecast write failure, intentional skip and verified continuation', async()=>{
  const logged=vi.spyOn(console,'error').mockImplementation(()=>undefined)
  io.roster=[A,B,C,D]
  io.fail.add(phase.inventory+':'+B)
  io.skipped.add(D)
  await expect(forecast()).resolves.toMatchObject({operationId:expect.any(String)})
  const final=summary()
  expect(final.action).toBe('platform_forecast_run_partial')
  expect(final.metadata).toMatchObject({status:'partial',companyCount:4,completedCompanyCount:2,
    partialCompanyCount:0,failedCompanyCount:0,skippedCompanyCount:1,unconfirmedCompanyCount:1,
    companyResults:expect.arrayContaining([
      expect.objectContaining({companyId:A,status:'completed',forecastRunId:A+'-run'}),
      expect.objectContaining({companyId:B,status:'unconfirmed',errorCode:'forecast_unconfirmed',traceId:expect.any(String),forecastRunId:B+'-run',lastConfirmedPhase:'run_created',persistedItems:0}),
      expect.objectContaining({companyId:C,status:'completed',forecastRunId:C+'-run'}),
      {companyId:D,status:'skipped',reason:'no_customer_data'},
    ]),
  })
  // Bolagen körs samtidigt. Varje bolag har exakt sina två skrivningar, oavsett ordning mellan bolagen.
  expect(io.forecastWrites.map(row=>row.companyId).filter(Boolean).sort()).toEqual([A,A,B,B,C,C])
  expect(JSON.stringify(io.audit)).not.toContain('SYNTHETIC secret error detail')
  expect(JSON.stringify(logged.mock.calls)).not.toContain('SYNTHETIC secret error detail')
})

it('retains the ordinary committed action key for a clean independent run',async()=>{
  await expect(rebuild()).resolves.toMatchObject({operationId:expect.any(String)})
  const final=summary()
  expect(final.action).toBe('platform_analytics_rebuilt')
  expect(final.metadata).toMatchObject({status:'completed',companyCount:3,completedCompanyCount:3,
    partialCompanyCount:0,failedCompanyCount:0,skippedCompanyCount:0})
  expect(io.usage.every(row=>row.is_billable===false)).toBe(true)
})

it('marks all failures and all skips with different audit statuses',async()=>{
  io.roster=[A]
  io.fail.add(phase.monthly+':'+A)
  await expect(rebuild()).resolves.toMatchObject({operationId:expect.any(String)})
  expect(summary().action).toBe('platform_analytics_rebuilt_failed')
  expect(summary().metadata).toMatchObject({status:'failed',failedCompanyCount:1})
  expect(io.timeline.some(value=>value.startsWith(phase.quality))).toBe(false)
  io.audit=[]
  io.skipped.add(A)
  await expect(forecast()).resolves.toMatchObject({operationId:expect.any(String)})
  expect(summary().action).toBe('platform_forecast_run_skipped')
  expect(summary().metadata).toMatchObject({status:'skipped',skippedCompanyCount:1})
  expect(io.forecastWrites).toHaveLength(0)
})

it('distinguishes a skipped monthly write from partial success when the scan fails',async()=>{
  io.roster=[A,B]
  io.skippedMonthly.add(A)
  io.skippedMonthly.add(B)
  io.fail.add(phase.quality+':'+A)
  await rebuild()
  const receipt=summary()
  expect(receipt.metadata).toMatchObject({status:'partial',companyCount:2,completedCompanyCount:1,
    partialCompanyCount:0,failedCompanyCount:1,skippedCompanyCount:0,
    companyResults:expect.arrayContaining([
      expect.objectContaining({companyId:A,status:'failed',metricsStatus:'skipped',errorCode:'data_quality_failed'}),
      {companyId:B,status:'completed',issues:7,metricsStatus:'skipped'},
    ]),
  })
  expect(io.timeline.filter(entry=>entry.startsWith(phase.monthly))).toHaveLength(2)
})

it('keeps the scheduled route, its per-company 500 contract and absence of manual audit',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>undefined)
  vi.stubEnv('ANALYTICS_CRON_SECRET','synthetic-cron-only')
  io.fail.add(phase.quality+':'+B)
  const response=await scheduled(new NextRequest('https://synthetic.invalid/api/cron/analytics/daily?month=2026-12',{
    headers:{authorization:'Bearer synthetic-cron-only'},
  }))
  expect(response.status).toBe(500)
  expect(await response.json()).toMatchObject({ok:false,code:'analytics_cron_incomplete',results:[
    {companyId:A,issues:4},{companyId:C,issues:7},
  ],failed:[{companyId:B}]})
  expect(io.audit).toHaveLength(0)
  expect(io.revalidate).not.toHaveBeenCalled()
})

it('rejects an incomplete forecast for callers without a receipt while continuing later companies', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.fail.add(phase.monthly + ':' + A)
  await expect(runPlatformForecastAction()).rejects.toThrow('Plattformsprognosen')
  expect(summary().metadata).toMatchObject({ status: 'partial', completedCompanyCount: 2 })
})

it('retains the acknowledged run when the recovery module cannot load', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.roster = [A]
  io.fail.add(phase.inventory + ':' + A)
  vi.doMock('@/lib/analytics/forecastProgress', () => { throw new Error('module unavailable') })
  try {
    await forecast()
    expect(summary()).toMatchObject({ metadata: { companyResults: [{
      companyId: A, status: 'unconfirmed', errorCode: 'forecast_unconfirmed',
      forecastRunId: A + '-run', lastConfirmedPhase: 'run_created',
    }] } })
  } finally {
    vi.doUnmock('@/lib/analytics/forecastProgress')
  }
})
