import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import type {PublishedBatch,ReviewedRoute} from '../lib/ediel/security/publishedRecipientBatch'
import {prepareRecipientSteps,readRecipientReceipt,runRecipientStep} from '../lib/ediel/security/publishedRecipientSteps'

const io=vi.hoisted(()=>({
  rpc:vi.fn(),guard:vi.fn(),from:vi.fn(),single:vi.fn(),load:vi.fn(),list:vi.fn(),review:vi.fn(),register:vi.fn(),after:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:io.guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:io.from,rpc:io.rpc}}))
vi.mock('@/lib/ediel/security/publishedRecipientPreview',()=>({loadPublishedRecipient:io.load,readPublishedSelection:io.list}))
vi.mock('@/lib/ediel/security/publishedRecipientBatchReview',()=>({reviewPublishedRecipientBatch:io.review}))
vi.mock('@/lib/ediel/security/publishedRecipientRegistration',()=>({registerPublishedRecipientLookup:io.register}))
vi.mock('@/lib/ediel/security/publishedRecipientComparison',()=>({comparePublishedRecipientRoute:io.after}))

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const hash=(n:number)=>n.toString(16).padStart(64,'0')
const now=1_800_000_000_000
const flags={approved:false,sendAuthorized:false} as const
const stop={...flags,status:'review_required'}
const none=(receiver='70001')=>({...flags,status:'not_recorded',id:receiver})
const who={companyId:id(2),adminId:id(1)}
const unavailable={...flags,status:'unavailable'}
const ctx={isAdmin:true,isPlatformAdmin:true,userId:id(1),companyId:id(2)}
const company={id:ctx.companyId,name:'Kort namn',legal_name:'  Provbolag AB  '}
const roots=[{version:'v3',decisionId:id(4),rootSha256:hash(5)}]
const rootsDigest='8224c0d4cbb6b3961db6b484245ee0f84d82f106c68ffbf6dc42a415cd29a1e7'
const actor=(n:number):ReviewedRoute=>({
  companyId:ctx.companyId,planId:id(3),actorId:id(10+n),ownerId:id(20+n),routeId:id(30+n),
  receiverEdielId:String(70000+n),wire:hash(40+n),address:'shared@example.invalid',
  subaddress:n===1?'SCH':null,previousAddress:null,family:'PRODAT',environment:'production',
  market:'EL',role:'Netowner',source:'verified',registration:'absent',
})
const source=(...routes:ReviewedRoute[])=>({batch:{companyId:ctx.companyId,planId:id(3),routes},rootsDigest})
const db={eq:vi.fn(),is:vi.fn(),select:vi.fn(),maybeSingle:io.single}
const compared=(n:number)=>({...flags,previewOnly:true,count:1,evidenceSha256:hash(n),status:'compared'} as const)
type Observer=Parameters<typeof import('../lib/ediel/security/publishedRecipientBatchReview').reviewPublishedRecipientBatch>[1]
async function review(batch:PublishedBatch,observe:NonNullable<Observer>){
  const {reportPublishedLookups}=await import('../lib/ediel/security/publishedRecipientBatch')
  if(batch.routes.length!==1) throw Error()
  const r=batch.routes[0],{companyId,routeId,receiverEdielId,actorId}=r
  const leaf={actorId,receiverEdielId,lookupEmail:r.address,validFromMs:now-5000,validToMs:now+2_000_000,
    fingerprintSha256:hash(99)}
  const checks=[{request:{companyId,routeId,receiverEdielId},
    lookup:{...flags,status:'logged' as const,count:1,registered:false as const},evidence:{
      scope:{...r,roots},leaves:[leaf],checkedAtMs:now-1,searchedAtMs:now-1000,
      directoryFingerprints:[leaf.fingerprintSha256],comparison:compared(88),
    }}]
  observe(ctx.userId,checks,new Map([[hash(88),hash(89)]]))
  return reportPublishedLookups(batch,checks,Date.now())
}
const successful={...flags,status:'recorded',count:1,evidenceSha256:hash(88),
  registrationId:id(90),recordedAt:new Date(now).toISOString()}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({now,toFake:['Date']})
  io.guard.mockResolvedValue(ctx)
  io.from.mockReturnValue(db)
  for(const method of [db.select,db.eq,db.is])method.mockReturnValue(db)
  io.single.mockResolvedValue({data:company,error:null})
  io.list.mockResolvedValue(source(actor(1),actor(2)))
  io.load.mockResolvedValue(source(actor(1)))
  io.review.mockImplementation(review)
  io.register.mockResolvedValue(successful)
  io.after.mockResolvedValue(compared(89))
})
afterEach(()=>vi.useRealTimers())
async function first(){
  const result=await prepareRecipientSteps()
  if(result.status!=='prepared')throw Error('missing preparation')
  return result.items[0]
}
it('prepares from active legal identity, returns only short-lived selectors and does no lookups',async()=>{
  const ready=await prepareRecipientSteps()
  const key=expect.stringMatching(/^[0-9a-f]{64}$/)
  expect(ready).toEqual({...flags,status:'prepared',companyName:'Provbolag AB',...who,planId:id(3),items:[{id:'70001',key},{id:'70002',key}]})
  if(ready.status!=='prepared') throw Error()
  expect(ready.items[0].key).not.toEqual(ready.items[1].key)
  expect(io.from.mock.calls).toEqual([['companies']])
  expect(db.eq.mock.calls).toEqual([['status','active'],['lifecycle_status','active'],['is_active',true],
    ['id',ctx.companyId],['is_paused',false]])
  expect(db.is.mock.calls).toEqual([['archived_at',null],['closed_at',null],['suspended_at',null]])
  expect(db.select).toHaveBeenLastCalledWith('id,legal_name,name')
  expect(io.list.mock.calls).toEqual([[ctx.userId,ctx.companyId]])
  expect(io.load).not.toHaveBeenCalled()
  expect(io.review).not.toHaveBeenCalled()
  expect(io.register).not.toHaveBeenCalled()
})
it('uses the saved company name when the legal name is blank',async()=>{
  io.single.mockResolvedValue({data:{...company,legal_name:' '}})
  expect(await prepareRecipientSteps()).toMatchObject({companyName:company.name})
})
it.each([{companyId:null},{isAdmin:false},{isPlatformAdmin:false},{userId:''}])('requires full session %j',async patch=>{
  io.guard.mockResolvedValue({...ctx,...patch})
  expect(await prepareRecipientSteps()).toEqual(unavailable)
  expect(await runRecipientStep({id:'70001',key:hash(1)})).toEqual(none())
  expect(io.load).not.toHaveBeenCalled()
  expect(io.from).not.toHaveBeenCalled()
})
it.each([{data:null},{data:{...company,id:id(44)}},{error:'private',data:company},
  {data:{...company,name:null,legal_name:' '}}])('cannot prepare an inactive or ambiguous company %#',async result=>{
  io.single.mockResolvedValue(result)
  expect(await prepareRecipientSteps()).toEqual(unavailable)
})
it.each([null,42,'',hash(77)+'\n','X'.repeat(64),{companyId:ctx.companyId,key:hash(1)},['a'.repeat(64)],hash(1),{id:'70001'},
  {id:'7000',key:hash(1)},{id:70001,key:hash(1)},{id:'70001',key:hash(1),routeId:id(31)}])(
  'refuses a malformed selector %#',async value=>{
    expect(await runRecipientStep(value)).toEqual(stop)
    expect(io.load).not.toHaveBeenCalled()
  })
it('processes the original route once despite reordering, and does not fall through after registration',async()=>{
  const key=await first()
  io.load.mockResolvedValueOnce(source(actor(2),actor(1))).mockResolvedValue(source(actor(2)))
  io.list.mockClear()
  expect(await runRecipientStep(key)).toEqual({...flags,status:'checked',id:'70001'})
  expect(await runRecipientStep(key)).toEqual(none())
  // Only the named recipient is read again, never the whole publication.
  expect(io.load.mock.calls).toEqual([[ctx.userId,ctx.companyId,'70001'],[ctx.userId,ctx.companyId,'70001']])
  expect(io.list).not.toHaveBeenCalled()
  expect(io.review).toHaveBeenCalledOnce()
  expect(io.review.mock.calls[0][0].routes).toEqual([actor(1)])
  expect(io.register.mock.calls).toEqual([[{companyId:ctx.companyId,routeId:id(31),receiverEdielId:'70001',expectedSha256:hash(88)}]])
  expect(io.after.mock.calls[0][2]).toEqual({phase:'recheck',expectedSha256:hash(89)})
})
it.each(['changed_user','changed_company','changed_name','ca','plan','address','subaddress','wire','duplicate',
  'removed','existing','expired','source','unavailable','slow','rollback'])('stops before lookup if %s',async change=>{
  const key=await first()
  const r=actor(1)
  if(change==='changed_user')io.guard.mockResolvedValue({...ctx,userId:id(8)})
  if(change==='changed_company')io.guard.mockResolvedValue({...ctx,companyId:id(8)})
  if(change==='changed_name')io.single.mockResolvedValue({data:{...company,legal_name:'Nytt namn'}})
  if(change==='ca')io.load.mockResolvedValue({...source(r),rootsDigest:hash(7)})
  if(change==='plan')io.load.mockResolvedValue({batch:{companyId:r.companyId,planId:id(9),routes:[{...r,planId:id(9)}]},rootsDigest})
  if(change==='address')io.load.mockResolvedValue(source({...r,address:'new@example.invalid'}))
  if(change==='subaddress')io.load.mockResolvedValue(source({...r,subaddress:null}))
  if(change==='wire')io.load.mockResolvedValue(source({...r,wire:hash(9)}))
  if(change==='duplicate')io.load.mockResolvedValue(source(r,r))
  if(change==='removed')io.load.mockResolvedValue(source(actor(2)))
  if(change==='existing')io.load.mockResolvedValue(source({...r,registration:'present'}))
  if(change==='expired')vi.setSystemTime(now+1_200_000)
  if(change==='source')io.load.mockResolvedValue(source({...r,market:'GAS'}))
  if(change==='unavailable')io.load.mockRejectedValue(Error('private'))
  if(change==='slow'||change==='rollback')io.load.mockImplementation(async()=>{
    vi.setSystemTime(now+(change==='slow'?60_000:-1))
    return source(r)
  })
  // Nothing was attempted, so the answer is certain.
  expect(await runRecipientStep(key)).toEqual(none())
  expect(io.review).not.toHaveBeenCalled()
  expect(io.register).not.toHaveBeenCalled()
})
it('never applies a selector to another recipient than the one it was made for',async()=>{
  const {key}=await first()
  io.load.mockResolvedValue(source(actor(2)))
  expect(await runRecipientStep({id:'70002',key})).toEqual(none('70002'))
  io.load.mockResolvedValue(source(actor(1)))
  expect(await runRecipientStep({id:'70002',key})).toEqual(none('70002'))
  expect(io.review).not.toHaveBeenCalled()
})
it('accepts a key from the previous time window',async()=>{
  const key=await first()
  vi.setSystemTime(now+600_000)
  expect(await runRecipientStep(key)).toEqual({...flags,status:'checked',id:'70001'})
})
it.each(['slow','switched','inactive'])('rechecks the session and remaining time after a %s review',async change=>{
  const key=await first()
  io.review.mockImplementation(async(batch,observe)=>{
    const report=await review(batch,observe)
    if(change==='slow')vi.setSystemTime(now+120_000)
    if(change==='switched')io.guard.mockResolvedValue({...ctx,companyId:id(77)})
    if(change==='inactive')io.single.mockResolvedValue({data:null})
    return report
  })
  expect(await runRecipientStep(key)).toEqual(none())
  expect(io.register).not.toHaveBeenCalled()
})
it('redacts a failed comparison and never registers it',async()=>{
  const key=await first()
  io.review.mockImplementation(async(batch,observe)=>{
    const {reportPublishedLookups}=await import('../lib/ediel/security/publishedRecipientBatch')
    const {companyId,routeId,receiverEdielId}=batch.routes[0]
    const checks=[{request:{companyId,routeId,receiverEdielId},
      lookup:{...flags,registered:false as const,status:'held' as const,reason:'unusable_set' as const}}]
    observe(ctx.userId,checks,new Map())
    return reportPublishedLookups(batch,checks,now)
  })
  expect(await runRecipientStep(key)).toEqual({...flags,status:'held',id:'70001'})
  expect(io.register).not.toHaveBeenCalled()
})
it.each(['receipt_unknown','recorded_unconfirmed'])('reports %s without another attempt',async status=>{
  const key=await first()
  if(status==='receipt_unknown')io.register.mockResolvedValue({...flags,status:'held'})
  if(status==='recorded_unconfirmed')io.after.mockResolvedValue({...flags,status:'held'})
  expect(await runRecipientStep(key)).toEqual({...flags,status,id:'70001'})
  expect(io.register).toHaveBeenCalledOnce()
})

it('confirms the active company even when no new recipients are eligible',async()=>{
  io.list.mockResolvedValue(null)
  expect(await prepareRecipientSteps()).toEqual({...flags,status:'empty',companyName:'Provbolag AB',...who})
  io.single.mockResolvedValue({data:null,error:null})
  expect(await prepareRecipientSteps()).toEqual(unavailable)
  expect(io.review).not.toHaveBeenCalled()
  expect(io.register).not.toHaveBeenCalled()
})

it('never says that nothing was saved once a registration was attempted',async()=>{
  const key=await first()
  io.register.mockImplementation(async()=>{io.guard.mockResolvedValue({...ctx,companyId:id(77)});return successful})
  expect(await runRecipientStep(key)).toEqual(stop)
  expect(io.register).toHaveBeenCalledOnce()
})
it('reads the receipt of one recipient for the current company and administrator only',async()=>{
  const data={companyId:id(2),planId:id(3),receiverEdielId:'70001',ageMs:1200}
  io.rpc.mockResolvedValue({data,error:null})
  expect(await readRecipientReceipt('70001')).toEqual({...flags,...who,status:'read',id:'70001',planId:id(3),ageMs:1200})
  expect(io.rpc.mock.calls).toEqual([['ediel_registry_recipient_receipt_v1',
    {p_actor_user_id:id(1),p_company_id:id(2),p_receiver:'70001'}]])
  io.rpc.mockResolvedValue({data:{...data,ageMs:null},error:null})
  expect(await readRecipientReceipt('70001')).toMatchObject({status:'read',ageMs:null})
  for(const reply of [{data:null,error:null},{data,error:'private'},{data:{...data,companyId:id(9)},error:null},
    {data:{...data,receiverEdielId:'70002'},error:null},{data:{...data,ageMs:-1},error:null}]) {
    io.rpc.mockResolvedValue(reply)
    expect(await readRecipientReceipt('70001')).toEqual(unavailable)
  }
  io.guard.mockResolvedValue({...ctx,isPlatformAdmin:false})
  expect(await readRecipientReceipt('70001')).toEqual(unavailable)
  expect(io.register).not.toHaveBeenCalled()
})
