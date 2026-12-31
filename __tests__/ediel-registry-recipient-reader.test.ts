import {beforeEach, expect, it, vi} from 'vitest'
import {load, loadPublishedRecipient, previewPublishedRecipients, readPublishedSelection} from '../lib/ediel/security/publishedRecipientPreview'

const {admin,rpc}=vi.hoisted(()=>({admin:vi.fn(),rpc:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:admin}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('../lib/ediel/security/publishedRecipientRegistration',()=>{throw Error('no registration')})
vi.mock('../lib/ediel/security/publishedRecipientBatchReview',()=>{throw Error('no directory calls')})

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [companyId,planId,userId]=[1,2,3].map(id)
const who={companyId,userId,isPlatformAdmin:true,isAdmin:true}
const rootsDigest='b'.repeat(64)
const route=(n:number)=>({companyId,planId,routeId:id(1000+n),ownerId:id(2000+n),actorId:id(3000+n),
  receiverEdielId:String(70000+n),wire:n.toString(16).padStart(64,'0'),market:'EL',role:'Netowner',
  environment:'production',family:'PRODAT',source:'verified',registration:'absent',
  address:'same@example.invalid',previousAddress:null,subaddress:null})
const row=(n:number)=>({state:'selected',inventory:'candidate',leaves:1,route:route(n)})
const page=(rows:unknown[],patch:Record<string,unknown>={})=>({
  error:null,data:{rows,companyId,planId,rootsDigest,hasPriorPublication:true,
    offset:0,total:rows.length,startedAtMs:100,finishedAtMs:100,...patch},
})
const first=()=>page(Array.from({length:8},(_,n)=>row(n)),{total:9})
const last=(patch:Record<string,unknown>={})=>page([row(8)],{total:9,offset:8,...patch})
const read=()=>load(userId,companyId)
const stopped='registry_recipient_batch_unavailable'
beforeEach(()=>{
  vi.resetAllMocks()
  admin.mockResolvedValue(who)
})

it('loads only unique current candidates across pages and excludes the private batch from the UI',async()=>{
  const refresh={...route(2),previousAddress:'prior@example.invalid',subaddress:'SCH'}
  const source=page([row(1),{...row(2),inventory:'refresh',route:refresh},
    {state:'held',receiverEdielId:'91100',reason:'source'},
    {...row(3),inventory:'existing',leaves:0,route:{...route(3),registration:'present'}},
    ...['absent','inventory','route_mismatch'].map((inventory,n)=>({...row(n+4),inventory,leaves:0})),
    {...row(7),route:{...route(7),receiverEdielId:'91999'}}],{total:9})
  rpc.mockResolvedValueOnce(source).mockResolvedValueOnce(last())
  expect(await read()).toStrictEqual({rootsDigest,batch:{companyId,planId,routes:[route(1),refresh,route(8)]}})
  expect(rpc.mock.calls).toStrictEqual([0,8].map(offset=>['ediel_registry_recipient_preview_v1',{
    p_actor_user_id:userId,p_company_id:companyId,p_plan_id:offset?planId:null,p_offset:offset,
  }]))
  rpc.mockResolvedValueOnce(source).mockResolvedValueOnce(last())
  const report=await previewPublishedRecipients(companyId)
  expect(report).toMatchObject({status:'inventory_only',possible:3,total:9,addressGroups:1,
    lookupPerformed:false,approved:false,registered:false,sendAuthorized:false,certificateValidationPerformed:false})
  for(const key of ['@',rootsDigest,'00000000-','batch','rootsDigest','wire','evidenceSha256','SCH']) {
    expect(JSON.stringify(report)).not.toContain(key)
  }
})

it.each(['actorId','ownerId','routeId'] as const)('keeps duplicates out even if one %s is held on the next page',async key=>{
  rpc.mockResolvedValueOnce(first()).mockResolvedValueOnce(last({rows:[
    {...row(8),inventory:'inventory',leaves:0,route:{...route(8),[key]:route(0)[key]}},
  ]}))
  expect((await read()).batch.routes).toEqual(Array.from({length:7},(_,n)=>route(n+1)))
})

it.each([{companyId:null},{companyId:id(10)},{companyId:undefined},{userId:id(10)},
  {isPlatformAdmin:false},{isAdmin:false},{isAdmin:'true'}])('checks the selected company and actor before every page and at return %j',async patch=>{
  for (const stage of [0,1,2]) {
    rpc.mockReset().mockResolvedValueOnce(first()).mockResolvedValueOnce(last())
    admin.mockReset()
    for (let n=0;n<stage;n++) admin.mockResolvedValueOnce(who)
    admin.mockResolvedValue({...who,...patch})
    await expect(read()).rejects.toThrow(stopped)
    expect(rpc).toHaveBeenCalledTimes(stage)
  }
})

it.each([{rootsDigest:null},{rootsDigest:'A'.repeat(64)},{rootsDigest:'a'.repeat(63)},
  {rows:[{...row(1),inventory:'absent',leaves:0}]},{rows:[{...row(1),leaves:0}]},
  {rows:[{...row(1),route:{...route(1),companyId:id(70)}}]},{total:4097}])(
  'refuses a missing issuer, empty candidate set or malformed source %j',async patch=>{
    rpc.mockResolvedValue(page([row(1)],patch))
    await expect(read()).rejects.toThrow(stopped)
  })

it.each([{rootsDigest:null},{rootsDigest:'d'.repeat(64)},{companyId:id(50)},{planId:id(50)},
  {rows:[row(0)]},{rows:[]},{offset:0},{total:8},{startedAtMs:99}])(
  'never returns a partial batch after a changed publication %j',async patch=>{
    rpc.mockResolvedValueOnce(first()).mockResolvedValueOnce(last(patch))
    await expect(read()).rejects.toThrow(stopped)
  })

it('rejects invalid input without querying and replaces upstream errors with a constant',async()=>{
  await expect(load(undefined as unknown as string,companyId)).rejects.toThrow(stopped)
  await expect(load(userId,{companyId} as unknown as string)).rejects.toThrow(stopped)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockRejectedValue(Error('private@example.invalid'))
  await expect(read()).rejects.toEqual(Error(stopped))
})

it('separates an authorized empty selection from missing trust or incomplete reads',async()=>{
  const existing={...row(1),inventory:'existing',leaves:0,route:{...route(1),registration:'present'}}
  rpc.mockResolvedValueOnce(page([existing]))
  expect(await readPublishedSelection(userId,companyId)).toBeNull()
  expect(rpc).toHaveBeenCalledOnce()
  rpc.mockResolvedValueOnce(page([existing],{rootsDigest:null})).mockResolvedValueOnce(page([existing],{total:2}))
  await expect(readPublishedSelection(userId,companyId)).rejects.toThrow(stopped)
  await expect(readPublishedSelection(userId,companyId)).rejects.toThrow(stopped)
})

const one=(rows:unknown[],patch:Record<string,unknown>={})=>{
  const data:Record<string,unknown>={...page(rows,{total:173}).data,...patch}
  if(!("offset" in patch)) delete data.offset
  return {error:null,data}
}
const step=(n=1)=>loadPublishedRecipient(userId,companyId,route(n).receiverEdielId)
it('reads one named recipient with one call and gives the same route as the full list',async()=>{
  rpc.mockResolvedValue(one([row(1)]))
  expect(await step()).toStrictEqual({rootsDigest,batch:{companyId,planId,routes:[route(1)]}})
  expect(rpc.mock.calls).toStrictEqual([['ediel_registry_recipient_row_v1',{
    p_actor_user_id:userId,p_company_id:companyId,p_receiver:'70001'}]])
  // A held recipient without a usable route cannot make another one ambiguous.
  rpc.mockResolvedValue(one([row(1),{state:'held',receiverEdielId:'70002',reason:'route'}]))
  expect((await step()).batch.routes).toEqual([route(1)])
})
it.each(['actorId','ownerId','routeId'] as const)('refuses a recipient whose %s is shared with a blocked one',async key=>{
  rpc.mockResolvedValue(one([row(1),{...row(2),inventory:'inventory',leaves:0,route:{...route(2),[key]:route(1)[key]}}]))
  await expect(step()).rejects.toThrow(stopped)
})
it.each([[{rootsDigest:null}],[{companyId:id(50)}],[{planId:id(50)}],[{startedAtMs:101}],[{rows:[]}],[{rows:[row(2)]}],
  [{rows:[row(1),row(1)]}],[{rows:[row(2),row(1)]}],[{rows:[{...row(1),inventory:'absent',leaves:0}]}],[{offset:0}],
  [{rows:[{state:'held',receiverEdielId:'70001',reason:'route'}]}]])('refuses a changed or ambiguous single read %j',async patch=>{
  rpc.mockResolvedValue(one([row(1)],patch))
  await expect(step()).rejects.toThrow(stopped)
})
it('checks the administrator and company around the single read',async()=>{
  rpc.mockResolvedValue(one([row(1)]))
  for(const stage of [0,1]) {
    rpc.mockClear(); admin.mockReset()
    if(stage) admin.mockResolvedValueOnce(who)
    admin.mockResolvedValue({...who,companyId:id(9)})
    await expect(step()).rejects.toThrow(stopped)
    expect(rpc).toHaveBeenCalledTimes(stage)
  }
  await expect(loadPublishedRecipient(userId,companyId,'7000')).rejects.toThrow(stopped)
})
