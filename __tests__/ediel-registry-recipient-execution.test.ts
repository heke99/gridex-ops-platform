import {createHash} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {reviewPublishedRecipientBatch} from '../lib/ediel/security/publishedRecipientBatchReview'
import {executePublishedRecipients} from '../lib/ediel/security/publishedRecipientExecution'
import {planPublishedLookups,reportPublishedLookups,type Observation,type ReviewedRoute} from '../lib/ediel/security/publishedRecipientBatch'

const {guard,register,after,directory,lookup}=vi.hoisted(()=>({
  guard:vi.fn(),register:vi.fn(),after:vi.fn(),directory:vi.fn(),lookup:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:guard}))
vi.mock('@/lib/ediel/security/publishedRecipientRegistration',()=>({registerPublishedRecipientLookup:register}))
vi.mock('@/lib/ediel/security/publishedRecipientComparison',()=>({
  comparePublishedRecipientRoute:after, comparePublishedRecipientLookup:lookup,
}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory',()=>({lookupPublishedRecipientDirectory:directory}))

type Source=Parameters<typeof executePublishedRecipients>[1]
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const hash=(n:number)=>n.toString(16).padStart(64,'0')
const now=1_800_000_000_000
const flags={approved:false,sendAuthorized:false} as const
const admin={userId:id(1),companyId:id(2),isAdmin:true,isPlatformAdmin:true}
const companyId=id(2),planId=id(3)
const roots=[{version:'v3',decisionId:id(4),rootSha256:hash(5)}]
const rootsDigest=createHash('sha256').update('[["'+id(4)+'", "v3", "'+hash(5)+'"]]').digest('hex')
const route=(n:number):ReviewedRoute=>({
  companyId,planId,routeId:id(10+n),actorId:id(20+n),ownerId:id(30+n),receiverEdielId:String(70000+n),
  wire:hash(40+n),address:'shared@example.invalid',subaddress:n===1?'SCH':null,previousAddress:null,
  family:'PRODAT',market:'EL',role:'Netowner',source:'verified',environment:'production',registration:'absent',
})
const compared=(evidenceSha256:string)=>({...flags,previewOnly:true,status:'compared',count:1,evidenceSha256} as const)
const recorded=(n:number)=>({...flags,status:'recorded',count:1,evidenceSha256:hash(n),registrationId:id(50+n),
  recordedAt:new Date(now).toISOString()})
function fixture() {
  const routes=[route(1),route(2)],batch={companyId,planId,routes}
  const live=new Map([[hash(1),hash(101)],[hash(2),hash(102)]])
  const checks=planPublishedLookups(batch).flat().map((request,i)=>{
    const row=routes[i]
    const leaf={actorId:row.actorId,receiverEdielId:row.receiverEdielId,lookupEmail:row.address,
      validFromMs:now-5000,validToMs:now+60_000,fingerprintSha256:hash(99)}
    return {request,lookup:{...flags,status:'logged' as const,count:1,registered:false as const},evidence:{
      scope:{...row,roots},leaves:[leaf],checkedAtMs:now-1,searchedAtMs:now-1000,
      directoryFingerprints:[leaf.fingerprintSha256],comparison:compared(hash(i+1)),
    }}
  })
  const load=vi.fn<Source['load']>(async()=>({batch,rootsDigest}))
  const review=vi.fn<Source['reviewPublishedRecipientBatch']>(async(input,observe)=>{
    observe(admin.userId,checks,live)
    return reportPublishedLookups(input,checks,Date.now())
  })
  const source={load,reviewPublishedRecipientBatch:review}
  return {checks,live,routes,batch,load,review,run:()=>executePublishedRecipients(companyId,source)}
}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({now,toFake:['Date']})
  guard.mockResolvedValue(admin)
  register.mockImplementation(async ({receiverEdielId})=>recorded(Number(receiverEdielId)-70000))
  after.mockImplementation(async (_actor,_route,phase)=>compared(phase.expectedSha256))
})
afterEach(()=>vi.useRealTimers())

it('uses distinct paired proofs at a shared address and matches each receipt to a fresh live recheck',async()=>{
  const {run,load,checks}=fixture(),result=await run()
  expect(load).toHaveBeenCalledWith(admin.userId,companyId)
  expect(register.mock.calls).toEqual(checks.map((o,i)=>[{...o.request,expectedSha256:hash(i+1)}]))
  expect(after.mock.calls).toEqual(checks.map((o,i)=>[admin.userId,{...o.request,family:'PRODAT'},
    {phase:'recheck',expectedSha256:hash(i+101)}]))
  expect(after.mock.invocationCallOrder[0]).toBeLessThan(register.mock.invocationCallOrder[1])
  expect(result).toEqual({...flags,status:'checked',attempted:true,rows:checks.map(o=>({
    receiverEdielId:o.request.receiverEdielId,status:'checked',
  }))})
})
it.each(['admin','tenant','duplicate','plan','test','no_ca'])('blocks %s before directory review',async problem=>{
  const {run,batch,review,load}=fixture()
  if(problem==='admin') guard.mockResolvedValue({...admin,isPlatformAdmin:false})
  if(problem==='tenant') batch.routes[0]={...route(1),companyId:id(6)}
  if(problem==='duplicate') batch.routes[1]=route(1)
  if(problem==='plan') batch.routes[0]={...route(1),planId:id(6)}
  if(problem==='test') batch.routes[0]={...route(1),receiverEdielId:'91999'}
  if(problem==='no_ca') load.mockResolvedValue({batch,rootsDigest:''})
  expect(await run()).toEqual({...flags,status:'unavailable',attempted:false})
  if(problem==='admin') expect(load).not.toHaveBeenCalled()
  expect(review).not.toHaveBeenCalled()
  expect(register).not.toHaveBeenCalled()
})
it.each(['missing','actor','multiple','summary','missing_hash','wrong_phase','reused_hash','changed_roots','scope'])(
  'rejects an incomplete or inconsistent private review (%s)',async flaw=>{
    const {run,review,live,checks,load,batch}=fixture()
    if(flaw==='missing_hash') live.delete(hash(2))
    if(flaw==='wrong_phase') live.set(hash(1),hash(1))
    if(flaw==='reused_hash') live.set(hash(2),hash(101))
    if(flaw==='changed_roots') load.mockResolvedValue({batch,rootsDigest:hash(88)})
    review.mockImplementation(async(input,observe)=>{
      const report=reportPublishedLookups(input,checks,now)
      if(flaw==='scope') checks[0].evidence.scope={...checks[0].evidence.scope,wire:hash(100)}
      if(flaw!=='missing') observe(flaw==='actor'?id(8):admin.userId,checks,live)
      if(flaw==='multiple') observe(admin.userId,checks,live)
      return flaw==='summary'?{...report,compared:99}:report
    })
    expect(await run()).toMatchObject({...flags,attempted:false})
    expect(register).not.toHaveBeenCalled()
    expect(after).not.toHaveBeenCalled()
  })
it('keeps a failed observation separate from another actor sharing the mailbox',async()=>{
  const {run,checks,review,live}=fixture()
  const pending:Observation={request:checks[0].request,lookup:checks[0].lookup,comparisonHold:'route_mismatch'}
  review.mockImplementation(async(input,observe)=>{
    const list=[pending,checks[1]]
    live.delete(hash(1))
    observe(admin.userId,list,live)
    return reportPublishedLookups(input,list,now)
  })
  expect(await run()).toMatchObject({status:'review',rows:[{status:'held'},{status:'checked'}]})
  expect(register.mock.calls).toEqual([[{...checks[1].request,expectedSha256:hash(2)}]])
})
it.each([{status:'held'},{count:2},{evidenceSha256:hash(2)},{approved:true},{sendAuthorized:true},{registrationId:''}])(
  'never assumes success from a bad or missing receipt %j',async patch=>{
    register.mockResolvedValueOnce({...recorded(1),...patch})
    expect(await fixture().run()).toMatchObject({status:'review',rows:[{status:'receipt_unknown'},{status:'held'}]})
    expect(register).toHaveBeenCalledOnce()
    expect(after).not.toHaveBeenCalled()
  })
it.each([{status:'held'},{count:2},{evidenceSha256:hash(1)},{sendAuthorized:true},{previewOnly:false}])(
  'distinguishes a receipt from a failed live recheck %j',async patch=>{
    after.mockResolvedValueOnce({...compared(hash(101)),...patch})
    expect(await fixture().run()).toMatchObject({status:'review',rows:[{status:'recorded_unconfirmed'},{status:'held'}]})
    expect(register).toHaveBeenCalledOnce()
  })
it('stops on permission change after committing, with no retry or leaked evidence',async()=>{
  register.mockImplementationOnce(async()=>{
    guard.mockResolvedValue({...admin,userId:id(77)})
    return recorded(1)
  })
  expect(await fixture().run()).toEqual({...flags,status:'unavailable',attempted:true})
  expect(register).toHaveBeenCalledOnce()
  expect(after).not.toHaveBeenCalled()
})
it('checks dates again before each registration',async()=>{
  after.mockImplementationOnce(async()=>{vi.setSystemTime(now+60_000);return compared(hash(101))})
  expect(await fixture().run()).toMatchObject({status:'review',rows:[{status:'checked'},{status:'held'}]})
  expect(register).toHaveBeenCalledOnce()
})

it('uses the real review observer and binds both CA decisions in the order used by SQL',async()=>{
  const {batch,checks}=fixture()
  const steria={version:'v2',decisionId:id(6),rootSha256:hash(7)}
  const pgText='[["'+id(6)+'", "v2", "'+hash(7)+'"], ["'+id(4)+'", "v3", "'+hash(5)+'"]]'
  const both=createHash('sha256').update(pgText).digest('hex')
  for(const [i,entry] of checks.entries()){
    const {scope,leaves,comparison,searchedAtMs,directoryFingerprints}=entry.evidence
    const observed={...scope,roots:[...roots,steria]}
    directory.mockImplementationOnce(async(_request,observe)=>{
      observe({scope:observed,searchedAtMs,directoryFingerprints})
      return entry.lookup
    })
    lookup.mockImplementationOnce(async(_actor,_request,_use,observe)=>{
      observe({scope:observed,leaves,expectedLiveSha256:hash(101+i)})
      return comparison
    })
  }
  const result=await executePublishedRecipients(companyId,{
    load:async()=>({batch,rootsDigest:both}),reviewPublishedRecipientBatch,
  })
  expect(result).toMatchObject({...flags,status:'checked',attempted:true})
  expect(directory).toHaveBeenCalledTimes(2)
  expect(register).toHaveBeenCalledTimes(2)
  expect(after.mock.calls.map(call=>call[2].expectedSha256)).toEqual([hash(101),hash(102)])
})
it('refuses the whole run if only a later observation has changed CA decisions',async()=>{
  const {checks,run}=fixture()
  checks[1].evidence.scope.roots=[{...roots[0],decisionId:id(9)}]
  expect(await run()).toEqual({...flags,status:'unavailable',attempted:false})
  expect(register).not.toHaveBeenCalled()
})
it('never counts the same receipt for a second route',async()=>{
  register.mockResolvedValueOnce(recorded(1)).mockResolvedValueOnce({...recorded(2),registrationId:id(51)})
  expect(await fixture().run()).toMatchObject({status:'review',rows:[{status:'checked'},{status:'receipt_unknown'}]})
  expect(after).toHaveBeenCalledOnce()
})

it.each([0,1,2,3,4,5])('stops without retry when the same reviewer switches company at guard %i',async step=>{
  for(let i=0;i<step;i++) guard.mockResolvedValueOnce(admin)
  guard.mockResolvedValueOnce({...admin,companyId:id(22)})
  const {run,load}=fixture()
  expect(await run()).toEqual({...flags,status:'unavailable',attempted:step>=4})
  expect(load).toHaveBeenCalledTimes(step===0?0:1)
  expect(register).toHaveBeenCalledTimes(step>=4?1:0)
  expect(after).toHaveBeenCalledTimes(step>=5?1:0)
})
