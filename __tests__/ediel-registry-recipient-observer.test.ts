// Private server handoff. Exercise the real two-read comparison and digest
// with synthetic boundary values. The separate PKIX suite checks signed data.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reviewPublishedRecipientBatch } from '../lib/ediel/security/publishedRecipientBatchReview'
import { comparePublishedRecipientRoute } from '../lib/ediel/security/publishedRecipientComparison'

const io=vi.hoisted(()=>({guard:vi.fn(), lookup:vi.fn(), rpc:vi.fn(), pkix:vi.fn(), list:'list'}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:io.guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory',()=>({lookupPublishedRecipientDirectory:io.lookup}))
vi.mock('@/lib/ediel/security/certificateTrust',()=>({proposedProductionLeafValid:io.pkix}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerEvidence:()=>({
  candidate:{version:'v3',certificatePem:'root',sha256:sha('root'),crlSha256:sha(io.list),
    crlThisUpdate:new Date(from).toISOString(),crlNextUpdate:new Date(to).toISOString()},crlPem:io.list,
})}))
vi.mock('@/lib/ediel/security/crl/derCrl',()=>({
  parseCrl:(der:Buffer)=>({der,thisUpdate:new Date(from),nextUpdate:new Date(to)}),
  crlDerToPem:(der:Buffer)=>der.toString(),verifyCrlSignature:()=>true,
}))
vi.mock('node:crypto',async load=>({
  ...await load<typeof import('node:crypto')>(),
  X509Certificate:class {
    constructor(private pem:string) {}
    get ca(){return this.pem==='root'}
    get fingerprint256(){return sha(this.pem)}
    get validFrom(){return new Date(from).toISOString()}
    get validTo(){return new Date(to).toISOString()}
    checkEmail(s:string){return s===address}
    checkIssued(){return true}
    verify(){return true}
    toString(){return this.pem}
  },
}))

const sha=(v:string)=>createHash('sha256').update(v).digest('hex')
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [actor,companyId,planId,routeId,ownerId,actorId,leaf]=[1,2,3,4,5,6,7].map(id)
const from=Date.parse('2026-01-01Z'),to=Date.parse('2028-01-01Z')
const receiverEdielId='70101', address='grid@example.invalid', wire=sha('wire'), subaddress=null
const request={companyId,routeId,receiverEdielId}
const query={...request,family:'PRODAT' as const}
const row={...query,planId,ownerId,actorId,address,wire,subaddress,environment:'production',
  role:'Netowner',market:'EL',source:'verified' as const,registration:'absent' as const,previousAddress:null}
const batch={companyId,planId,routes:[row]}
const roots=[{version:'v3',decisionId:id(8),rootSha256:sha('root')}]
const scope={...request,ownerId,planId,actorId,address,subaddress,wire,roots}
const snapshot={
  scope:{...query,planId,ownerId,routeSha256:wire,address,subaddress,environment:'production'},
  roots,sourceSha256:sha('file'),fileDecisionId:id(9),binding:{
    ownerId,actorId,recipientCertificateIds:[leaf],routes:[{registryId:routeId,family:'PRODAT',address,subaddress}],
    recipients:[{id:leaf,fingerprintSha256:sha('leaf'),publicCertificatePem:'leaf',addresses:[address],
      registryIds:[routeId],family:'PRODAT',kind:'PRODAT',businessCode:null,subaddress,
      rowProof:[null,receiverEdielId,address,null,null,from/1000,to/1000,from/1000,to/1000]}],
  },
}
const projection={searchId:id(10),fingerprints:[sha('leaf')],method:'lookup-v1',metadataRepairs:[] as string[]}
const admin={companyId,isAdmin:true,isPlatformAdmin:true,userId:actor}
const match={previewOnly:true,approved:false,sendAuthorized:false,comparison:'matches'}
type Observer=NonNullable<Parameters<typeof reviewPublishedRecipientBatch>[1]>
beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))
  io.list='list'
  io.guard.mockResolvedValue(admin)
  io.pkix.mockResolvedValue(true)
  io.lookup.mockImplementation((_query,capture)=>{
    capture({scope,searchedAtMs:Date.now()-1_000,directoryFingerprints:[sha('leaf')]})
    return {status:'logged',count:1,approved:false,sendAuthorized:false,registered:false}
  })
  io.rpc.mockImplementation((name,args)=>{
    const preview=name==='ediel_registry_recipient_lookup_projection_v1'
    if(!preview&&name!=='ediel_registry_recipient_comparison_v1') throw Error('unexpected write')
    return {error:null,data:args.p_expected ? match : preview ? {snapshot,projection} : snapshot}
  })
})
afterEach(()=>{vi.useRealTimers()})

async function capture(repairs:string[]) {
  projection.metadataRepairs=repairs
  const observe=vi.fn<Observer>()
  const report=await reviewPublishedRecipientBatch(batch,observe)
  expect(report).toMatchObject({status:'compared',compared:1,approved:false,registered:false,sendAuthorized:false})
  expect(observe).toHaveBeenCalledOnce()
  const [user,checks,map]=observe.mock.calls[0]
  expect(user).toBe(actor)
  expect(checks).toHaveLength(1)
  expect(checks[0].request).toEqual(request)
  const proof=checks[0].evidence?.comparison
  if(proof?.status!=='compared') throw Error('missing proof')
  const candidate=proof.evidenceSha256
  const live=map.get(candidate)
  if(!live) throw Error('missing expected live proof')
  expect(map.size).toBe(1)
  expect(live).not.toBe(candidate)
  for(const item of [actor,leaf,wire,address,candidate,live,projection.searchId,sha('leaf'),'evidenceSha256'])
    expect(JSON.stringify(report)).not.toContain(item)
  return {candidate,live}
}

it('keeps lookup repairs in the candidate only and checks the actual route against the same basis',async()=>{
  const plain=await capture([])
  const repaired=await capture([leaf])
  expect(repaired.candidate).not.toBe(plain.candidate)
  expect(repaired.live).toBe(plain.live)
  expect(io.rpc).toHaveBeenCalledTimes(6)
  expect(io.pkix).toHaveBeenCalledTimes(2)
  const recheck=(expectedSha256:string)=>comparePublishedRecipientRoute(actor,query,{phase:'recheck',expectedSha256})
  expect(await recheck(repaired.live)).toMatchObject({status:'compared',evidenceSha256:repaired.live})
  expect(await recheck(repaired.candidate)).toMatchObject({status:'held'})
  io.rpc.mockResolvedValueOnce({data:{...snapshot,scope:{...snapshot.scope,routeSha256:sha('changed')}}})
  expect(await recheck(repaired.live)).toMatchObject({status:'held'})
  io.list='renewed-list'
  expect(await recheck(repaired.live)).toMatchObject({status:'held'})
})
it('passes no data if the final guard changes after the comparison',async()=>{
  io.guard.mockResolvedValueOnce(admin).mockResolvedValueOnce(admin).mockResolvedValueOnce(admin)
    .mockResolvedValueOnce({...admin,userId:id(44)})
  const observe=vi.fn<Observer>()
  await expect(reviewPublishedRecipientBatch(batch,observe)).rejects.toThrow('registry_reviewer_changed')
  expect(io.rpc).toHaveBeenCalledTimes(3)
  expect(observe).not.toHaveBeenCalled()
})
it('never emits a pair for a failed certificate check',async()=>{
  io.pkix.mockResolvedValue(false)
  const observe=vi.fn<Observer>()
  expect(await reviewPublishedRecipientBatch(batch,observe)).toMatchObject({held:1,compared:0})
  expect(observe).toHaveBeenCalledExactlyOnceWith(actor,[expect.objectContaining({comparisonHold:'comparison'})],new Map())
})
it('observes an empty batch once after both guards without a database call',async()=>{
  const observe=vi.fn<Observer>()
  expect(await reviewPublishedRecipientBatch({...batch,routes:[]},observe)).toMatchObject({status:'empty'})
  expect(observe).toHaveBeenCalledExactlyOnceWith(actor,[],new Map())
  expect(io.guard).toHaveBeenCalledTimes(2)
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.lookup).not.toHaveBeenCalled()
})

it('checks the selected company again before starting a directory lookup',async()=>{
  io.guard.mockResolvedValueOnce(admin).mockResolvedValueOnce({...admin,companyId:id(73)})
  const observe=vi.fn<Observer>()
  await expect(reviewPublishedRecipientBatch(batch,observe)).rejects.toThrow('registry_reviewer_required')
  expect(io.lookup).not.toHaveBeenCalled()
  expect(observe).not.toHaveBeenCalled()
})
