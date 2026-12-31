import {beforeEach, expect, it, vi} from 'vitest'
import {previewPublishedRecipients} from '../lib/ediel/security/publishedRecipientPreview'
const {admin,rpc} = vi.hoisted(()=>({admin:vi.fn(),rpc:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:admin}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('../lib/ediel/security/publishedRecipientBatchReview',()=>{throw Error('catalog runner not allowed')})
vi.mock('../lib/ediel/security/publishedRecipientRegistration',()=>{throw Error('registration not allowed')})

const uuid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const companyId=uuid(1), planId=uuid(2), actor=uuid(3)
const login = {companyId,userId:actor,isAdmin:true,isPlatformAdmin:true}
const profile = 'ediel_registry_recipient_preview_v1'
const root='a'.repeat(64)
const route=(n:number)=>({companyId,planId,receiverEdielId:String(70000+n),actorId:uuid(1000+n),
  ownerId:uuid(2000+n),routeId:uuid(3000+n),wire:n.toString(16).padStart(64,'0'),
  address:'same@example.invalid',subaddress:null,source:'verified',previousAddress:null,
  family:'PRODAT',environment:'production',market:'EL',role:'Netowner',registration:'absent'})
const row=(n:number)=>({state:'selected',inventory:'candidate',leaves:1,route:route(n)})
const stamp=1_800_000_000_000
const response=(rows:unknown[],patch:Record<string,unknown>={})=>({
  error:null,data:{rows,offset:0,total:rows.length,companyId,planId,rootsDigest:root,hasPriorPublication:true,
    startedAtMs:stamp+Number(patch.offset??0),finishedAtMs:stamp+Number(patch.offset??0)+1,...patch},
})
const off = {previewOnly:true, lookupPerformed:false, registered:false, approved:false,
  sendAuthorized:false, certificateValidationPerformed:false}
beforeEach(()=>{
  vi.resetAllMocks()
  admin.mockResolvedValue(login)
})
const blocked=async()=>{
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({...off,status:'unavailable'})
  expect(result).not.toHaveProperty('rows')
  expect(JSON.stringify(result)).not.toContain('private')
}

it('reads one approved publication in short pages, groups 84 receivers and returns no lookup material',async()=>{
  const rows=Array.from({length:84},(_,n)=>row(n))
  for(let n=0;n<rows.length;n+=8) rpc.mockResolvedValueOnce(response(rows.slice(n,n+8),{offset:n,total:84}))
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({...off,status:'inventory_only',total:84,possible:84,addressGroups:1,hasIssuerDecision:true})
  if(result.status!=='inventory_only') throw Error('complete report required')
  expect(result.rows[83]).toMatchObject({receiverEdielId:'70083',addressChanged:null})
  expect(result.observation).toBe('per_page')
  expect(result.notice).toContain('mellan sidorna')
  expect(result.pages).toHaveLength(11)
  expect(result.pages[10]).toEqual({firstRow:81,lastRow:84,startedAtMs:stamp+80,finishedAtMs:stamp+81})
  expect(rpc).toHaveBeenCalledTimes(11)
  for(let n=0;n<11;n++) expect(rpc).toHaveBeenNthCalledWith(n+1,profile,{
    p_company_id:companyId,p_actor_user_id:actor,p_plan_id:n?planId:null,p_offset:n*8,
  })
  for(const secret of ['@','00000000-0000-',root,'wire','routeId','ownerId','actorId','planId']) {
    expect(JSON.stringify(result)).not.toContain(secret)
  }
})
it('reports pending checks even without a CA decision and never initiates a lookup',async()=>{
  rpc.mockResolvedValue(response([row(1),{...row(2),inventory:'refresh',leaves:16,
    route:{...route(2),previousAddress:'old@example.invalid',address:'changed@example.invalid',subaddress:'SCH'}}],
    {rootsDigest:null}))
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({...off,possible:2,addressGroups:2,hasIssuerDecision:false})
  if(result.status!=='inventory_only') throw Error('complete report required')
  expect(result.rows[1]).toMatchObject({addressChanged:true,reason:'refresh',leaves:16})
  expect(rpc).toHaveBeenCalledOnce()
  expect(rpc.mock.calls[0][0]).toBe(profile)
})
it('separates stopped, existing and previously held routes from possible future checks',async()=>{
  const rows=[{state:'held',reason:'source',receiverEdielId:'91999'},
    {state:'held',reason:'route',receiverEdielId:null},
    {...row(1),inventory:'existing',leaves:0,route:{...route(1),registration:'present'}},
    ...['route_mismatch','inventory','absent'].map((inventory,n)=>({...row(n+2),inventory,leaves:0})),
    {...row(6),route:{...route(6),receiverEdielId:'91100'}},row(7)]
  rpc.mockResolvedValue(response(rows))
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({...off,total:8,possible:1,addressGroups:1})
  if(result.status!=='inventory_only') throw Error('complete report required')
  expect(result.rows.map(x=>x.reason)).toEqual(['source','route','existing','route_mismatch','inventory','absent','identity','candidate'])
})
it.each(['ownerId','actorId','routeId'])('a duplicate %s holds both rows before filtering inventory',async key=>{
  rpc.mockResolvedValue(response([row(1),{...row(2),leaves:0,inventory:'absent',route:{...route(2),[key]:route(1)[key as keyof ReturnType<typeof route>]}}]))
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({...off,possible:0,addressGroups:0})
  if(result.status!=='inventory_only') throw Error('complete report required')
  expect(result.rows.map(x=>x.reason)).toEqual(['duplicate','duplicate'])
})
it.each([{companyId:uuid(6)},{planId:uuid(8)},{market:'GAS'},{role:'Supplier'},{environment:'test'},
  {family:'UTILTS'},{registration:'present'},{source:'test'},{secret: 'REDACTED'}])('rejects invalid scope %j',async patch=>{
  rpc.mockResolvedValue(response([{...row(1),route:{...route(1),...patch}}]))
  await blocked()
})
it.each([{planId:uuid(8)},{companyId:uuid(6)},{offset:0},{total:10},{rootsDigest:null},{extra:'private'},
  {startedAtMs:stamp-1},{finishedAtMs:stamp},{startedAtMs:null},{hasPriorPublication:false},
  {rows:[row(0)]},{rows:[]},{rows:[{...row(8),leaves:17}]}])('rejects changed or partial pages %j',async patch=>{
  rpc.mockResolvedValueOnce(response(Array.from({length:8},(_,n)=>row(n)),{total:9}))
  rpc.mockResolvedValueOnce(response([row(8)],{total:9,offset:8,...patch}))
  await blocked()
})
it('fails closed if the server administrator changes on the last page',async()=>{
  rpc.mockResolvedValue(response([row(1)]))
  admin.mockResolvedValueOnce(login).mockResolvedValueOnce({...login,userId:uuid(77)})
  await blocked()
})
it('rejects a tenant-only admin before any request',async()=>{
  admin.mockResolvedValue({...login,isPlatformAdmin:false})
  await blocked()
  expect(rpc).not.toHaveBeenCalled()
})
it('never accepts a caller-supplied route or admin',async()=>{
  expect(await previewPublishedRecipients({actor,companyId,route:route(1)} as unknown as string)).toMatchObject({...off,status:'unavailable'})
  expect(rpc).not.toHaveBeenCalled()
})
it('does not expose RPC errors or report zero when the snapshot could not be read',async()=>{
  rpc.mockResolvedValue({...response([row(1)]),error:{message:'private'}})
  await blocked()
})
it('does not count the five synthetic prior routes among the 79 candidates',async()=>{
  const rows=Array.from({length:84},(_,n)=>n<79?row(n):{...row(n),inventory:'route_mismatch',leaves:0})
  for(let n=0;n<rows.length;n+=8) rpc.mockResolvedValueOnce(response(rows.slice(n,n+8),{offset:n,total:84}))
  const result=await previewPublishedRecipients(companyId)
  if(result.status!=='inventory_only') throw Error('complete report required')
  expect(result).toMatchObject({...off,total:84,possible:79,addressGroups:1})
  expect(result.rows.filter(x=>x.reason==='route_mismatch')).toHaveLength(5)
})
it('reports an unknown prior address for the first publication',async()=>{
  rpc.mockResolvedValue(response([row(1)],{hasPriorPublication:false}))
  const result=await previewPublishedRecipients(companyId)
  expect(result).toMatchObject({status:'inventory_only',hasPriorPublication:false,rows:[{addressChanged:null}]})
})
it('never accepts a prior comparison without a preceding publication',async()=>{
  rpc.mockResolvedValue(response([{...row(1),route:{...route(1),previousAddress:'old@example.invalid'}}],
    {hasPriorPublication:false}))
  await blocked()
})

it('returns no inventory if the selected company changes during the last page',async()=>{
  rpc.mockResolvedValue(response([row(1)]))
  admin.mockResolvedValueOnce(login).mockResolvedValueOnce({...login,companyId:uuid(900)})
  await blocked()
})
