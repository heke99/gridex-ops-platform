// 21.2. One real monthly planner, three customers, synthetic reads and RPCs.
import { beforeEach, expect, it, vi } from 'vitest'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'

type Row = Record<string,unknown>
const io = vi.hoisted(() => ({ task:vi.fn(), rpc:vi.fn(), lock:vi.fn(), capture:vi.fn() }))
// Rättelsen av fakturerade uppskattningar har egna prov (ratta-u-estimate-calculation och ratta-u-estimate-sql).
vi.mock('@/lib/billing/estimateCorrections', () => ({ saveEstimateCorrections: async () => [] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/financeCopyRetention',()=>({requireInvoiceSourceCopiesAvailable:async()=>{}}))
vi.mock('@/lib/events/domainEvents',()=>({emitDomainEvent:async()=>{}}))
vi.mock('@/lib/pricing/underlayPricingAdapter',()=>({
  loadLockedUnderlayPricingWithCore:async()=>({locked:true,pricingRunId:id(171),engine:'synthetic',lines:[],
    intervalEvidence:{},subtotalSekExVat:100,vatSek:25,totalSekIncVat:125}),
}))
vi.mock('@/lib/customers/dataTasks',()=>({createCustomerDataTask:io.task}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:(table:string)=>query(table),rpc:io.rpc}}))
vi.mock('@/lib/tenant/governance',()=>({requireCompanyOperationalForWrites:async()=>{}}))
vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>{}}))
vi.mock('@/lib/billing/invoiceReadiness',()=>({
  getBillingPeriodLock:io.lock,assertBillingPeriodOpen:async()=>{},captureTestPriceSeriesBillingConfiguration:io.capture,
}))
vi.mock('@/lib/billing/sourceBasis',()=>({
  loadQualifiedBillingValues:async (_c:string,ids:string[])=>new Map(ids.map(id=>[id,tables.normalized_metering_values.find(row=>row.id===id)])),
}))
vi.mock('@/lib/billing/consumptionEstimate',()=>({ companyEstimatesMissingConsumption:async()=>false, missingWindows:()=>[] }))
vi.mock('@/lib/billing/billingGate',()=>({evaluateBillingGate:()=>({eligible:true,reasons:[]})}))

const id = (n:number) => '21020000-0000-4000-8000-'+String(n).padStart(12,'0')
const companyId=id(1), actorUserId=id(2), billingMonth='2026-09'
const automationRun={id:id(3),lockToken:id(4)}
const input={companyId,billingMonth,createdBy:actorUserId,automationRun}
const start='2026-08-31T22:00:00Z',end='2026-09-30T22:00:00Z'
const scope=[1,2,3].map(n=>({
  company_id:companyId,customer_id:id(10+n),metering_point_id:id(20+n),contract_id:id(30+n),supply_period_id:id(40+n),site_id:id(50+n),
}))
const customers=scope.map(r=>r.customer_id)
const tables:Record<string,Row[]>={}
const detail='synthetic confidential'
// Lagringen måste uttryckligen ha nekat uppgifterna. Ett okänt fel kan även komma efter att de sparats.
const refusedSegment = { error: { code: '22023', message: 'billing_underlay_invalid_segment', details: null, hint: detail } }
const fail=()=>{throw new Error(detail)}

function query(table:string) {
  const tests:Array<(r:Row)=>boolean>=[]
  let single=false, exact=false
  const chain={
    eq:(k:string,v:unknown)=>{tests.push(r=>r[k]===v);return chain},
    gt:(k:string,v:string)=>{tests.push(r=>String(r[k])>v);return chain},
    lt:(k:string,v:string)=>{tests.push(r=>String(r[k])<v);return chain},
    in:(k:string,vs:unknown[])=>{tests.push(r=>vs.includes(r[k]));return chain},
    order:()=>chain, limit:()=>chain, select:()=>chain, not:()=>chain, range:()=>chain,
    is:()=>chain, or:()=>chain, lte:()=>chain, gte:()=>chain, neq:()=>chain,
    single:()=>{single=true;exact=true;return chain},
    maybeSingle:()=>{single=true;return chain},
    then(resolve:(result:unknown)=>unknown) {
      const rows=(tables[table]??[]).filter(r=>tests.every(check=>check(r)))
      if(exact&&rows.length!==1)return Promise.resolve({data:null,error:{code:'PGRST116',message:detail}}).then(resolve)
      return Promise.resolve({data:single?rows[0]??null:rows,error:null}).then(resolve)
    },
  }
  return chain
}

beforeEach(()=>{
  vi.resetAllMocks()
  io.task.mockResolvedValue(undefined)
  io.capture.mockResolvedValue(true)
  io.lock.mockResolvedValue({status:'locked'})
  tables.customer_supply_periods=scope.map(s=>({...s,id:s.supply_period_id,status:'active',start_date:'2026-09-01'}))
  tables.normalized_metering_values=scope.map((s,i)=>({
    ...s,id:id(60+i),period_start:start,period_end:end,quantity_kwh:'320',unit:'kWh',price_area:'SE3',direction:'consumption',
    revision_status:'current',billing_status:'billable',billing_gate_status:'eligible',billing_gate_snapshot:{status:'eligible'},
  }))
  tables.customer_contracts=scope.map(s=>({...s,id:s.contract_id,status:'active',starts_at:'2026-09-01',energy_direction:'consumption',price_plan_id:id(90)}))
  tables.contract_price_snapshots=scope.map((s,i)=>({...s,id:id(70+i),price_plan_version_id:id(91),valid_from:'2026-09-01',
    valid_to:null,pricing_model:'spot',snapshot_schema_version:'gridex_contract_pricing_v7_signed_receipt',
    snapshot_json:{snapshot_schema:'gridex_contract_pricing_v7_signed_receipt',pricing_model:'spot',price_area:'SE3',
      energy_direction:'consumption',markup_ore_per_kwh:4,interval_resolution:'monthly',vat_rate:25},
    base_price_components_snapshot:[{source_type:'spot',weight_percent:100}],price_components_snapshot:[],
  }))
  tables.billing_underlays=[]
})

function review() {
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    companyId,customerId:customers[1],meteringPointId:scope[1].metering_point_id,taskType:'invoice_review_required',
    requirePersisted:true,matchDescription:true,
  }))
  expect(JSON.stringify(io.task.mock.calls)).not.toContain(detail)
}

it.each(['pris','lagring','utan fel'])('sparar underlagen runt fel på en mätpunkt, %s',async phase=>{
  const saved:string[]=[]
  io.rpc.mockImplementation(async(name,args)=>{
    if (name==='gridex_read_metering_value_versions_v1') return {data:{}}
    if (name==='gridex_read_effective_contract_price_timeline_v1') {
      if(phase==='pris' && args.p_customer_id===customers[1]) fail()
      return {data:{kind:'legacy'}}
    }
    if(name!=='gridex_store_billing_underlay_batch') throw new Error(name)
    const customer=args.p_commands[0].underlay.customer_id
    if(phase==='lagring' && customer===customers[1]) return refusedSegment
    saved.push(customer)
    return {data:[id(100+customers.indexOf(customer))]}
  })
  const result=await generateBillingUnderlaysForMonth(input)
  expect(saved).toEqual(phase==='utan fel'?customers:[customers[0],customers[2]])
  expect(result.results.filter(row=>row.underlayId).map(row=>row.underlayId))
    .toEqual(phase==='utan fel'?[id(100),id(101),id(102)]:[id(100),id(102)])
  if(phase==='utan fel') expect(io.task).not.toHaveBeenCalled()
  else {
    expect(result.needsReview).toBe(1)
    expect(result.failedCustomerIds).toEqual([customers[1]])
    expect(JSON.stringify(result)).not.toContain(detail)
    review()
  }
})

it('avstämning av låsta preliminärdebiteringar fortsätter till tredje kreditunderlaget',async()=>{
  tables.customer_supply_periods=[]
  tables.normalized_metering_values=[]
  const months=['2026-06','2026-07','2026-08']
  tables.billing_underlays=scope.map((s,i)=>({...s,id:id(100+i),source_system:'consumption_estimate',energy_direction:'consumption',
    underlay_year:2026,underlay_month:6+i,payload:{billing_period_start_instant:months[i]+'-01T00:00Z',billing_period_end_instant:months[i]+'-28T00:00Z'},
  }))
  io.lock.mockImplementation(async({billingMonth:month})=>month===months[1]?fail():{status:'locked'})
  const result=await generateBillingUnderlaysForMonth(input)
  expect(io.lock.mock.calls.map(([args])=>args.billingMonth)).toEqual(months)
  expect(result.lockedEstimateReconciliationReviewCount).toBe(1)
  expect(JSON.stringify(result)).not.toContain(detail)
  review()
})

it.each(['utkastfel','äldre underlag'])('flera prisperioder hos en kund stoppar inte nästa kund, %s',async phase=>{
  tables.billing_underlays=scope.flatMap((s,i)=>[0,1].map(n=>({...s,id:id(100+2*i+n),underlay_year:2026,underlay_month:9,
    status:'validated',readiness_status:'ready',settlement_type:'invoice',energy_direction:'consumption',
    billing_block_reason:'price_timeline_invoice_review_required',price_timeline_basis_sha256:'a'.repeat(64),
  })))
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='gridex_billing_month_ready_v1') return {data:true}
    if(name==='ediel_plan_production_offsets_v1') return {data:[]}
    if(name!=='gridex_prepare_test_price_series_by_underlays_v1') throw new Error(name)
    if(args.p_underlay_ids[0]===id(102)) fail()
    return {data:{invoiceId:args.p_underlay_ids[0],existing:false}}
  })
  const result=await prepareInvoiceDraftsForReview({companyId,billingMonth,actorUserId,provider:'file_export',environment:'test',
    failedCustomerIds:phase==='äldre underlag'?[customers[1]]:undefined,
    freshPriceableUnderlayIds:tables.billing_underlays.map(r=>String(r.id)),priceTimelineReviewContractIds:scope.map(s=>s.contract_id),
  },automationRun)
  expect(io.capture.mock.calls.map(([args])=>args.underlayIds)).toEqual([[id(100),id(101)],[id(104),id(105)]])
  expect(result).toMatchObject({created:2,blocked:phase==='utkastfel'?2:0})
  expect(JSON.stringify(result)).not.toContain(detail)
  if(phase==='utkastfel') review()
  else {
    expect(io.task).not.toHaveBeenCalled()
    expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_prepare_test_price_series_by_underlays_v1')
      .map(([,args])=>args.p_underlay_ids)).toEqual([[id(100),id(101)],[id(104),id(105)]])
  }
})

it.each(['behörighet','databaskrav','förlorat lås','okänt kvitto','okänt skrivfel','manuell'])('fortsätter inte på osäker grund, %s',async kind=>{
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='gridex_read_metering_value_versions_v1') return {data:{}}
    if(name==='gridex_read_effective_contract_price_timeline_v1') return {data:{kind:'legacy'}}
    if(name!=='gridex_store_billing_underlay_batch') throw new Error(name)
    if(kind==='manuell') fail()
    if(args.p_commands[0].underlay.customer_id!==customers[1]) return {data:[id(100)]}
    if(kind==='förlorat lås') throw Error('Månadskörningen avbröts. En annan körning kan ha tagit över.')
    if(kind==='okänt kvitto') return {data:[]}
    if(kind==='okänt skrivfel') fail()
    return {error:{code:kind==='behörighet'?'42501':'23514'}}
  })
  await expect(generateBillingUnderlaysForMonth(kind==='manuell'?{...input,automationRun:undefined}:input)).rejects.toBeDefined()
  expect(io.task).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_store_billing_underlay_batch')).toHaveLength(kind==='manuell'?1:2)
})

it.each(['fetch', 'timeout', 'ärendet saknas'])('avbryter månadens lagring när %s inträffar hos andra kunden',async kind=>{
  const attempted:string[]=[]
  if(kind==='ärendet saknas') io.task.mockRejectedValue(new Error(detail))
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='gridex_read_metering_value_versions_v1') return {data:{}}
    if(name==='gridex_read_effective_contract_price_timeline_v1') return {data:{kind:'legacy'}}
    if(name!=='gridex_store_billing_underlay_batch') throw new Error(name)
    const customer=args.p_commands[0].underlay.customer_id
    attempted.push(customer)
    if(customer===customers[0]) return {data:[id(100)]}
    if(kind==='ärendet saknas') return refusedSegment
    if(kind==='timeout') throw Object.assign(new Error(detail),{cause:{code:'ETIMEDOUT'}})
    throw new TypeError('fetch failed')
  })
  await expect(generateBillingUnderlaysForMonth(input)).rejects.toBeDefined()
  expect(attempted).toEqual(customers.slice(0,2))
  expect(io.task).toHaveBeenCalledTimes(kind==='ärendet saknas'?1:0)
})

it.each(['behörighet', 'kvitto', 'förbindelse', 'betalvillkor', 'ärendet saknas'])('avbryter prisserien vid gemensamt fel eller osäkert utfall, %s',async kind=>{
  tables.billing_underlays=scope.flatMap((s,i)=>[0,1].map(n=>({...s,id:id(100+2*i+n),underlay_year:2026,underlay_month:9,
    status:'validated',readiness_status:'ready',settlement_type:'invoice',energy_direction:'consumption',
    billing_block_reason:'price_timeline_invoice_review_required',price_timeline_basis_sha256:'a'.repeat(64),
  })))
  if(kind==='ärendet saknas') io.task.mockRejectedValue(new Error(detail))
  if(kind==='betalvillkor') io.capture.mockResolvedValueOnce(true).mockRejectedValue({code:'42501',message:detail})
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='gridex_billing_month_ready_v1') return {data:true}
    if(name==='ediel_plan_production_offsets_v1') return {data:[]}
    if(name!=='gridex_prepare_test_price_series_by_underlays_v1') throw new Error(name)
    if(args.p_underlay_ids[0]===id(102)) {
      if(kind==='behörighet') return {error:{code:'42501',message:detail}}
      if(kind==='kvitto') return {data:{existing:false}}
      if(kind==='förbindelse') throw new TypeError('fetch failed')
      if(kind==='ärendet saknas') fail()
    }
    return {data:{invoiceId:args.p_underlay_ids[0],existing:false}}
  })
  await expect(prepareInvoiceDraftsForReview({companyId,billingMonth,actorUserId,provider:'file_export',environment:'test',
    freshPriceableUnderlayIds:tables.billing_underlays.map(r=>String(r.id)),priceTimelineReviewContractIds:scope.map(s=>s.contract_id),
  },automationRun)).rejects.toBeDefined()
  expect(io.rpc.mock.calls.filter(([name])=>name==='gridex_prepare_test_price_series_by_underlays_v1')
    .map(([,args])=>args.p_underlay_ids)).toEqual([[id(100),id(101)],[id(102),id(103)]])
  expect(io.task).toHaveBeenCalledTimes(kind==='ärendet saknas'?1:0)
})

it.each(['kundprofil','anläggning','samlingskvitto','enskilt kvitto','enskild behörighet'])('avgränsar fel i fakturaberedningen, %s',async phase=>{
  const grouped=!phase.startsWith('enskil')
  const local=phase==='kundprofil'||phase==='anläggning'
  tables.customers=scope.flatMap((s,i)=>i===1&&phase==='kundprofil'?[]:[
    {company_id:companyId,id:s.customer_id,billing_profile_revision:1,full_name:'Test',invoice_email:'test@example.invalid'}])
  tables.customer_sites=scope.flatMap((s,i)=>i===1&&phase==='anläggning'?[]:[{...s,id:s.site_id},{...s,id:id(180+i)}])
  tables.customer_contracts=tables.customer_contracts.map((row,i)=>({...row,consolidated_invoice:grouped,
    invoice_recipient:'Test',invoice_email:'test@example.invalid',contract_price_snapshot_id:id(70+i)}))
  tables.contract_price_snapshots=tables.contract_price_snapshots.map(row=>({...row,invoice_delivery_method:'email'}))
  tables.billing_underlays=scope.flatMap((s,i)=>(grouped?[0,1]:[0]).map(n=>({...s,site_id:n===0?s.site_id:id(180+i),
    id:id(100+2*i+n),underlay_year:2026,underlay_month:9,status:'validated',readiness_status:'ready',settlement_type:'invoice',
    energy_direction:'consumption',price_area:'SE3',total_kwh:20,billing_configuration_snapshot_sha256:'a'.repeat(64),
    billing_configuration_snapshot:{schema:'billing_configuration_v1',company_id:companyId,payment_terms:{dueDays:30,defaulted:false},
      invoice_profile:{profileId:'synthetic',status:'active',distributionMethod:'email'}}})))
  const writes:string[]=[]
  io.rpc.mockImplementation(async(name,args)=>{
    if(name==='gridex_billing_month_ready_v1')return {data:true}
    if(name==='ediel_plan_production_offsets_v1') return {data:[]}
    if(name!==(grouped?'gridex_prepare_consolidated_invoice_v1':'gridex_create_invoice_review_draft_v1'))throw Error(name)
    const customer=grouped?args.p_customer_id:args.p_invoices[0].customer_id
    writes.push(customer)
    if(customer===customers[1])return phase==='enskild behörighet'?{error:{code:'42501',message:detail}}:{data:null}
    return {data:{invoice_id:id(160+customers.indexOf(customer)),existing:false}}
  })
  const run=prepareInvoiceDraftsForReview({companyId,billingMonth,actorUserId,provider:'file_export',environment:'test'},automationRun)
  if(local){
    await expect(run).resolves.toMatchObject({created:2,failed:1})
    expect(writes).toEqual([customers[0],customers[2]])
    review()
  } else {
    await expect(run).rejects.toBeDefined()
    expect(writes).toEqual(customers.slice(0,2))
    expect(io.task).not.toHaveBeenCalled()
  }
})
