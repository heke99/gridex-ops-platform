// 21.2. No external delivery, storage or shared services.
import { beforeEach, expect, it, vi } from 'vitest'
import { runPortalRetentionForCompanies } from '@/lib/gdpr/portalRetentionCron'
import { runCustomerDataFileDeletionJob } from '@/lib/gdpr/customerDataFileDeletionJob'
import { runEnergySharingRetentionForCompanies } from '@/lib/gdpr/energySharingRetention'
import { runDataAttributionRetentionForCompanies } from '@/lib/gdpr/dataAttributionRetention'
import { runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { processDueApprovedInvoiceRetries } from '@/lib/billing/invoiceApprovedDispatch'
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'

const io=vi.hoisted(()=>({ task:vi.fn(),rpc:vi.fn(),from:vi.fn(),locked:vi.fn(),park:vi.fn() }))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:io.from,rpc:io.rpc}}))
vi.mock('@/lib/tenant/governance',()=>({requireCompanyOperationalForWrites:async()=>{}}))
vi.mock('@/lib/customers/dataTasks',()=>({createCustomerDataTask:io.task}))
vi.mock('@/lib/automation/locks',()=>({withAutomationLock:io.locked}))
vi.mock('@/lib/supabase/tenantQuery',()=>({tenantUpdate:io.park}))

const id=(n:number)=>'21020000-0000-4000-8000-'+String(n).padStart(12,'0')
const companyId=id(1),actorUserId=id(2)
const ids=[3,4,5].map(id)
const detail='synthetic confidential'
function fail():never {throw new Error(detail)}
beforeEach(()=>{
  vi.resetAllMocks()
  io.task.mockResolvedValue(undefined)
})

it.each(['påminnelse','journal'])('behandlar även tredje kundens portalavisering när ett anrop kastar, %s',async phase=>{
  const recorded:string[]=[]
  const rpc=vi.fn().mockImplementation(async (name,args)=>{
    if(name==='gridex_portal_access_closure_status_v1') return {data:ids.map(customer_id=>({
      customer_id,stage:'notice_due',grace_anchor_at:'2027-01-01T00:00:00Z',
    }))}
    if(name==='gridex_record_portal_access_closure_notice_v1'){
      if(phase==='journal' && args.p_customer_id===ids[1]) fail()
      recorded.push(args.p_customer_id)
    }
    return {data:{}}
  })
  const sendNotice=vi.fn().mockImplementation(async ({customerId})=>
    phase==='påminnelse' && customerId===ids[1]?fail():{ok:true,communicationLogId:customerId})
  const result=await runPortalRetentionForCompanies({companyIds:[companyId],actorUserId,dryRun:false,rpc,sendNotice})
  expect(sendNotice.mock.calls.map(([r])=>r.customerId)).toEqual(ids)
  expect(recorded).toEqual([ids[0],ids[2]])
  expect(result).toMatchObject([{companyId,ok:false,notices:{due:3,recorded:2,failed:1}}])
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    companyId,customerId:ids[1],requirePersisted:true,matchDescription:true,
  }))
  expect(JSON.stringify({result,calls:io.task.mock.calls})).not.toContain(detail)
})

it('filarkivets omprövning stannar vid en felrad och lämnar alla filer orörda i provläge',async()=>{
  const storage={remove:vi.fn(),exists:vi.fn()}
  const rpc=vi.fn().mockImplementation(async(name,args)=>{
    if(name==='gridex_customer_data_purge_file_queue_v1') return {data:ids.map(queue_id=>({queue_id,path_sha256:'a'.repeat(64)}))}
    return args.p_queue_id===ids[1]?fail():{data:{decision:'allowed'}}
  })
  const result=await runCustomerDataFileDeletionJob({companyId,actorUserId,dryRun:true,rpc,storage})
  expect(result.map(r=>r.decision)).toEqual(['would_delete','failed','would_delete'])
  expect(result[1].queueId).toBe(ids[1])
  expect(storage.remove).not.toHaveBeenCalled()
})

it.each(['energi','arkiv','portal'])('nattjobb fortsätter efter ett bolagsfel, %s',async job=>{
  const rpc=vi.fn().mockImplementation(async(_name,args)=>args.p_company_id===ids[1]?fail():{data:{}})
  const input={companyIds:ids,dryRun:true,actorUserId,rpc}
  const result=job==='energi'?await runEnergySharingRetentionForCompanies(input)
    :job==='arkiv'?await runDataAttributionRetentionForCompanies(input)
    :await runPortalRetentionForCompanies({...input,sendNotice:vi.fn()})
  expect(result.map(r=>[r.companyId,r.ok])).toEqual(ids.map((c,i)=>[c,i!==1]))
  expect(JSON.stringify(result)).not.toContain(detail)
})

it.each(['analytics/daily','analytics/monthly','metering/deadline','forecast/run','data-quality/scan'])('bolagskön för %s går klart',async job=>{
  const log = vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    const {results,failed}=await runAnalyticsCompanyBatch(job,ids,async c=>c===ids[1]?fail():{})
    expect(results.map(r=>r.companyId)).toEqual([ids[0],ids[2]])
    expect(failed.map(r=>r.companyId)).toEqual([ids[1]])
  } finally {log.mockRestore()}
})

it.each(['export','konfiguration'])('fakturaexporten går vidare och ger kundärende, %s',async phase=>{
  const items=ids.map((customer_id,i)=>({company_id:companyId,customer_id,id:id(50+i),
    metadata:{approval:{status:'approved',approved_by:actorUserId}}}))
  const q={
    select:()=>q,eq:()=>q,lte:()=>q,regexMatch:()=>q,order:()=>q,or:()=>q,
    limit:async()=>({data:items}),abortSignal:async()=>({count:0}),
  }
  io.from.mockReturnValue(q)
  io.park.mockImplementation(fail)
  // Stop before any adapter may be called. Simulate sent receipts at either end.
  io.locked.mockImplementation(async ({metadata})=>{
    if(metadata.itemId===items[1].id){
      if(phase==='konfiguration') throw new InvoiceProviderConfigError('invoice_dispatch_disabled',detail)
      fail()
    }
    return {status:'sent'}
  })
  const result=await processDueApprovedInvoiceRetries()
  expect(result).toMatchObject({processed:3,sent:2,failed:1})
  expect(io.locked.mock.calls.map(([args])=>args.metadata.itemId)).toEqual(items.map(item=>item.id))
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    companyId,customerId:ids[1],taskType:'invoice_review_required',matchDescription:true,requirePersisted:true,
  }))
  expect(JSON.stringify({result,calls:io.task.mock.calls})).not.toContain(detail)
})

vi.mock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>{}}))

it.each(['ny','omtag'])('leverantörens fakturahändelser behåller ärendet och går vidare, %s',async phase=>{
  const {processPendingInvoiceProviderEvents,retryReviewableInvoiceProviderEvents} =
    await import('@/lib/billing/providerEventProcessor')
  io.rpc.mockResolvedValue({data:ids.map((eventId,i)=>({
    id:eventId,company_id:companyId,attempt_count:8,
    ...(i===1?{matched_invoice_export_item_id:id(90),provider:'file_export',environment:'test',provider_invoice_guid:id(91)}:{}),
  }))})
  const marked:string[]=[]
  io.from.mockImplementation(table=>{
    if(table==='invoice_export_items') fail()
    const q={eq:(column:string,value:string)=>{if(column==='id') marked.push(value);return q},
      update:()=>q,select:()=>q,maybeSingle:async()=>({data:{id:marked.at(-1)}})}
    return q
  })
  if(phase==='ny') await processPendingInvoiceProviderEvents()
  else await retryReviewableInvoiceProviderEvents()
  expect(marked).toEqual(ids)
})
