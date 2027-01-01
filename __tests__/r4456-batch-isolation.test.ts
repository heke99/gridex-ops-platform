// 21.2. Real batch loops with isolated storage. The middle item throws instead
// of returning PostgREST's ordinary { error } result.
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/cron/reconciliation/daily/route'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'
import { reviewBrpDays } from '@/lib/billing/brpDayReview'
import { prepareProductionMonth } from '@/lib/production/compensationMonth'
import { runManualGridOwnerFollowUpWatchdog } from '@/lib/customer-operations/manualGridOwnerFollowUps'
import { runInvoiceFileReconciliation } from '@/lib/billing/invoiceFileReconciliation'
import { runInvoiceDispatchPeriodReconciliation } from '@/lib/billing/invoiceDispatchPeriodReconciliation'

const io = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), task: vi.fn(), check: vi.fn(), readPoa: vi.fn(),
}))
vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: async () => true, meteringRequestEnvironment: async () => 'test' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', async original => ({ ...await original<object>(), staffE73Document: async () => 'document' }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.task }))
vi.mock('@/lib/cis/db', () => ({}))
vi.mock('@/lib/cis/edielAutomation', () => ({}))
vi.mock('@/lib/metering/validation', () => ({ evaluateMeteringCompletenessForMonth: io.check }))
vi.mock('@/lib/metering/contractMeteringResolution', () => ({ loadMeteringResolutionRequirements: async () => new Map() }))
vi.mock('@/lib/automation/scheduledAuth', () => ({ authorizeScheduledRequest: () => true }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: ({run}:{run:()=>Promise<unknown>}) => run() }))
vi.mock('@/lib/ops/reconciliation', () => ({ runProductionConsistencyChecks: async () => ({ checks: [] }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))
vi.mock('@/lib/customer-operations/manualGridOwnerSendGuards', () => ({
  isPartialManualSupplierReply: () => false, isManualSupplierInformationRequest: () => false, readPowerOfAttorneyForSend: io.readPoa,
}))
vi.mock('@/lib/email/manualOperationsMailbox', () => ({ resolveManualMailboxEnvironment: () => 'test' }))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformationCore', () => ({}))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({}))

const id = (n: number) => '21020000-0000-4000-8000-' + String(n).padStart(12, '0')
const companyId = id(90), actorUserId = id(91), billingMonth = '2027-01'
const input = { companyId, actorUserId, billingMonth }
const automationRun = { id: id(92), lockToken: id(93) }
const rows = [1,2,3].map(n => ({
  id: id(n), customer_id: id(10+n), metering_point_id: id(n), site_id: id(20+n),
  company_id: companyId, grid_owner_id: id(40), status: 'active',
}))
const ids = rows.map(r => r.id)
const secret = 'synthetic private detail'
const fail = () => { throw Error(secret) }
type RecordData = Record<string, unknown>
const updates: Array<{ table: string, filter: RecordData, change: RecordData }> = []

function query(table: string) {
  const filter: RecordData = {}
  let change: RecordData | undefined
  let single = false
  let after = ''
  const chain = {
    order: () => chain, limit: () => chain, range: () => chain, in: () => chain, select: () => chain,
    lt: () => chain, lte: () => chain, or: () => chain, neq: () => chain,
    update: (data: RecordData) => { change = data; return chain },
    gt: (_key: string, value: string) => { after = value; return chain },
    eq: (key: string, value: unknown) => { filter[key] = value; return chain },
    maybeSingle: () => { single = true; return chain },
    then(resolve: (result: unknown) => unknown) {
      if (change) updates.push({table, filter, change})
      const data = rows.filter(r => r.id > after && (!filter.id || filter.id === r.id))
      const results = table === 'grid_owner_information_requests'
        ? data.map(r => ({ ...r, status:'waiting_manual_response', sent_at:'2027-01-03T08:00:00Z',
          next_follow_up_at:'2027-01-12T08:00:00Z', poa_id:r.id })) : data
      return Promise.resolve({ data:single ? results[0] : results, error:null }).then(resolve)
    },
  }
  return chain
}

beforeEach(() => {
  vi.resetAllMocks()
  updates.length = 0
  io.from.mockImplementation(query)
  io.task.mockResolvedValue(undefined)
})

function middleTask() {
  expect(io.task).toHaveBeenCalledTimes(1)
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({
    companyId, customerId:rows[1].customer_id, meteringPointId:ids[1],
    taskType:'invoice_review_required', priority:'high', requirePersisted:true, matchDescription:true,
  }))
  expect(JSON.stringify(io.task.mock.calls)).not.toContain(secret)
}

it('månadskontrollen granskar nästa mätpunkt och lämnar ett ärende på den felande kunden', async () => {
  io.check.mockImplementation(async ({meteringPoints}) => meteringPoints[0].meteringPointId === ids[1] ? fail() : {issues:[]})
  const result = await runMeteringMarketDataAutopilot(input)
  expect(io.check).toHaveBeenCalledTimes(3)
  expect(result.decisions.map(d => d.decision)).toEqual(['AUTO','REVIEW','AUTO'])
  expect(result.review).toBe(1)
  middleTask()
})

it('BRP går vidare till tredje underlaget och lämnar ett kundärende även när RPC:n kastar', async () => {
  io.rpc.mockImplementation(async (_name,{p_underlay_id:underlayId}) => underlayId === ids[1] ? fail()
    : { data: {underlayId, heldDays:0, settledDays:1, days:[{}]}, error:null })
  const result = await reviewBrpDays(companyId,automationRun.id,automationRun.lockToken,ids.map(underlayId =>
    ({ underlayId, status:'ready_for_pricing', sourceTable:'normalized_metering_values', sourceRows:1, warnings:[] })))
  expect(result.receipts.map(row => row.underlayId)).toEqual(ids)
  expect(result.blocked).toBe(1)
  expect(result.receipts[1].reviewRequired).toBe(true)
  middleTask()
})

it('produktionsersättning behåller alla leveransperioder och lämnar en uppgift vid läsfel', async () => {
  io.rpc.mockImplementation(async (name,{p_supply_period_id:period}) => {
    if (name==='ediel_production_compensation_periods_v1') return {data:ids,error:null}
    if (period===ids[1]) fail()
    const row = rows.find(r=>r.id===period)!
    if (name==='ediel_production_compensation_inputs_v1') return {data:[{
      companyId,customerId:row.customer_id,meteringPointId:period,supplyPeriodId:period,periodMonth:billingMonth,
      firstDay:'2027-01-01',lastDay:'2027-01-31',cancelled:true,
    }],error:null}
    return {data:{id:period,invoiceable:false,replayed:false,alert:null},error:null}
  })
  const result = await prepareProductionMonth({...input, automationRun})
  expect(result.receipts.map(row=>row.id)).toEqual([ids[0],null,ids[2]])
  expect(result.receipts[1]).toMatchObject({supplyPeriodId:ids[1],failureStep:'read'})
  middleTask()
})

it('daglig avstämning bevarar båda lyckade svaren när ett bolagsanrop kastar', async () => {
  io.rpc.mockImplementation(async (_name,{p_company_id:c}) => c===ids[1] ? fail()
    : {data:{companies:{[c]:{count:0}}},error:null})
  const response = await GET(new NextRequest('https://fixture.invalid/api/cron/reconciliation/daily'))
  const body = await response.json()
  expect(body).toMatchObject({ok:false,code:'daily_reconciliation_incomplete',result:{canonicalArchitecture:{
    company_count:3, failed_count:1, companies:ids.map((company_id,i)=>({company_id,ok:i!==1})),
  }}})
  expect(response.status).toBe(503)
  expect(JSON.stringify(body)).not.toContain(secret)
})

it('påminnelsefel lämnar just det ärendet för granskning och nästa ärende hanteras',async()=>{
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT','safe@example.invalid')
  try {
    io.readPoa.mockImplementation(async ({poaId})=>poaId===ids[1]?fail():null)
    const result = await runManualGridOwnerFollowUpWatchdog({now:new Date('2027-01-20T08:00:00Z')})
    expect(io.readPoa).toHaveBeenCalledTimes(3)
    expect(updates.map(u=>u.filter.id)).toEqual([ids[0],ids[2]])
    expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId,customerId:rows[1].customer_id,taskType:'grid_owner_review_required',
      requirePersisted:true,matchDescription:true,
    }))
    expect(result.errors).toHaveLength(1)
    expect(JSON.stringify({updates,result})).not.toContain(secret)
  } finally { vi.unstubAllEnvs() }
})

it('båda filköerna och expedierade fakturaperioder går vidare efter kastade fel', async()=>{
  const seen: string[] = []
  io.rpc.mockImplementation((name,args) => ({abortSignal:async()=>{
    if (name.startsWith('gridex_list_due_')) return {data:ids.map(company_id=>({company_id,file_id:company_id,billing_month:billingMonth}))}
    const c = args.p_company_id ?? args.p_company
    seen.push(c)
    if (c===ids[1]) fail()
    return {data:{status:name.includes('legacy')?'applied':'locked',fileId:c,billingMonth}}
  }}))
  expect(await runInvoiceFileReconciliation()).toMatchObject({
    status:'partial',period:{locked:2,failed:1},legacy:{applied:2,failed:1},
  })
  expect(await runInvoiceDispatchPeriodReconciliation()).toMatchObject({locked:2,failed:1})
  expect(seen).toEqual([...ids,...ids,...ids])
})

it('fortsätter till sista exportkörningen när en antalskontroll kastar mitt i avstämningen', async()=>{
  const {runProductionConsistencyChecks} = await vi.importActual<typeof import('@/lib/ops/reconciliation')>('@/lib/ops/reconciliation')
  const runs=Array.from({length:9},(_,n)=>({id:id(70+n),company_id:companyId,total_items:1,sent_items:1}))
  const seen:string[]=[]
  io.from.mockImplementation(table=>{
    let runId=''
    const q={
      select:()=>q,limit:()=>q,order:()=>q,neq:()=>q,is:()=>q,lte:()=>q,in:()=>q,
      eq:(key:string,value:string)=>{if(key==='export_run_id') runId=value;return q},
      then(resolve:(value:unknown)=>unknown,reject:(error:Error)=>unknown){
        if(table==='invoice_export_items'&&runId){
          seen.push(runId)
          if(runId===runs[4].id)return reject(Error(detailForCount))
          return resolve({count:runId===runs.at(-1)?.id?0:1})
        }
        return resolve({data:table==='invoice_export_runs'?runs:[]})
      },
    }
    return q
  })
  const detailForCount='synthetic confidential'
  const result=await runProductionConsistencyChecks({companyId})
  const check=result.checks.find(c=>c.key==='invoice_run_totals_mismatch')
  expect(seen).toContain(runs[8].id)
  expect(check).toMatchObject({count:1,sampleIds:[runs[8].id],error:'invoice_export_run_counts_unavailable'})
  expect(JSON.stringify(check)).not.toContain(detailForCount)
})

it.each(['mätvärden','produktion','balansansvar'])('anslutningsfel i %s hör till körningen',async kind=>{
  const offline=()=>{throw new TypeError('fetch failed')}
  if(kind==='mätvärden'){
    io.check.mockImplementation(offline)
    await expect(runMeteringMarketDataAutopilot(input)).rejects.toThrow('fetch failed')
    expect(io.check).toHaveBeenCalledTimes(1)
  }else if(kind==='produktion'){
    io.rpc.mockImplementation(async name=>name==='ediel_production_compensation_periods_v1'?{data:ids}:offline())
    await expect(prepareProductionMonth({...input,automationRun})).rejects.toThrow('fetch failed')
    expect(io.rpc).toHaveBeenCalledTimes(2)
  }else{
    io.rpc.mockImplementation(offline)
    await expect(reviewBrpDays(companyId,automationRun.id,automationRun.lockToken,ids.map(underlayId=>
      ({underlayId,status:'ready_for_pricing',sourceTable:'normalized_metering_values',sourceRows:1,warnings:[]})))).rejects.toThrow('fetch failed')
    expect(io.rpc).toHaveBeenCalledTimes(1)
  }
  expect(io.task).not.toHaveBeenCalled()
})
