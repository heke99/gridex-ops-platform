// Synthetic 84-row publication across all server adapters. No live PKIX,
// directory or DB. Exercise actual bindings, registration and recheck hashes.
import {createHash} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {load} from '../lib/ediel/security/publishedRecipientPreview'
import {reviewPublishedRecipientBatch} from '../lib/ediel/security/publishedRecipientBatchReview'
import {executePublishedRecipients} from '../lib/ediel/security/publishedRecipientExecution'
import {runPublishedRecipientLookup,type PublishedLookupInput} from '../lib/ediel/security/publishedRecipientLookup'

const io=vi.hoisted(()=>({guard:vi.fn(),rpc:vi.fn(),consume:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:io.guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory',()=>({
  lookupPublishedRecipientDirectory:(request:PublishedLookupInput,observe:Parameters<typeof runPublishedRecipientLookup>[2])=>
    runPublishedRecipientLookup(request,io.consume,observe),
}))
vi.mock('@/lib/ediel/security/certificateTrust',()=>({proposedProductionLeafValid:()=>true}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerEvidence:()=>({
  candidate:{version:'v3',certificatePem:'root',sha256:sha('root'),crlSha256:sha('list'),
    crlThisUpdate:new Date(from).toISOString(),crlNextUpdate:new Date(to).toISOString()},crlPem:'list',
})}))
vi.mock('@/lib/ediel/security/crl/derCrl',()=>({
  parseCrl:(der:Buffer)=>({der,thisUpdate:new Date(from),nextUpdate:new Date(to)}),
  crlDerToPem:(der:Buffer)=>der.toString(),verifyCrlSignature:()=>true,
}))
vi.mock('node:crypto',async original=>({
  ...await original<typeof import('node:crypto')>(),
  X509Certificate:class {
    constructor(private pem:string|Buffer) {}
    get raw(){return Buffer.from(this.pem)}
    get ca(){return String(this.pem)==='root'}
    get fingerprint256(){return sha(String(this.pem))}
    get validFrom(){return new Date(from).toISOString()}
    get validTo(){return new Date(to).toISOString()}
    checkEmail(s:string){return s===String(this.pem).split('|')[0]}
    checkIssued(){return true}
    verify(){return true}
    toString(){return String(this.pem)}
  },
}))

const sha=(v:string)=>createHash('sha256').update(v).digest('hex')
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [userId,companyId,planId,decisionId]=[1,2,3,4].map(id)
const roots=[{version:'v3',decisionId,rootSha256:sha('root')}]
const rootsDigest=sha(JSON.stringify([[decisionId,'v3',sha('root')]]).replaceAll(',',', '))
const now=1_800_000_000_000, from=now-86400000, to=now+86400000
const flags={approved:false,sendAuthorized:false}
const run=()=>executePublishedRecipients(companyId,{load,reviewPublishedRecipientBatch})
const rows=Array.from({length:84},(_,n)=>{
  const changed=n>=5&&n<8
  const route={companyId,planId,receiverEdielId:String(70000+n),ownerId:id(1000+n),actorId:id(2000+n),
    routeId:id(3000+n),wire:sha('wire'+n),family:'PRODAT',source:'verified',market:'EL',role:'Netowner',
    registration:'absent',environment:'production',
    address:changed?'new'+n+'@example.invalid':n===8?'new5@example.invalid':'shared@example.invalid',
    previousAddress:changed?'old'+n+'@example.invalid':null,subaddress:n%2?'SCH':null}
  return {state:'selected',route,inventory:n<5?'route_mismatch':changed?'refresh':'candidate',leaves:n<5?0:1}
})

function fixture(change='') {
  const writes:string[]=[], checked:string[]=[], unexpected:string[]=[]
  io.consume.mockImplementation((_address,answer)=>answer.certificates.map((v:string)=>Buffer.from(v,'base64')))
  io.rpc.mockImplementation((name,a)=>{
    if(name==='ediel_registry_recipient_preview_v1') return {error:null,data:{
      companyId,planId,rootsDigest,total:84,offset:a.p_offset,hasPriorPublication:true,
      startedAtMs:now,finishedAtMs:now,rows:rows.slice(a.p_offset,a.p_offset+8),
    }}
    const n=Number(a.p_receiver)-70000
    const {receiverEdielId,ownerId,actorId,routeId,address,subaddress,wire,family,environment}=rows[n].route
    if(a.p_route_id!==routeId||a.p_company_id!==companyId||a.p_actor_user_id!==userId||n<5)
      unexpected.push(name)
    const fault=n===5?change:''
    const scope={companyId,planId,receiverEdielId,ownerId,actorId,routeId,address,subaddress,wire,roots}
    const pem=address+'|'+receiverEdielId, leaf=id(4000+n),searchId=id(5000+n)
    if(name==='ediel_registry_recipient_lookup_v1') {
      const cert=fault==='previous leaf'?'old5@example.invalid|'+receiverEdielId:
        fault==='shared mailbox' ? address+'|'+rows[8].route.receiverEdielId : pem
      if(fault==='other Ediel id') scope.receiverEdielId=rows[8].route.receiverEdielId
      if(fault==='old route') scope.routeId=rows[0].route.routeId
      if(fault==='old address') scope.address='old5@example.invalid'
      return {error:null,data:{scope,answer:{...(a.p_existing?{}:{search:false}),searchId,
        searchedAt:new Date(now-1000).toISOString(),result:'found',certificates:[Buffer.from(cert).toString('base64')]}}}
    }
    const snapshot={
      scope:{companyId,planId,receiverEdielId,ownerId,routeId,routeSha256:wire,address,subaddress,family,environment},
      roots,sourceSha256:sha('file'),fileDecisionId:id(9),binding:{
        ownerId,actorId,recipientCertificateIds:[leaf],routes:[{registryId:routeId,family,address,subaddress}],
        recipients:[{id:leaf,fingerprintSha256:sha(pem),publicCertificatePem:pem,addresses:[address],
          registryIds:[routeId],family,kind:family,businessCode:null,subaddress,
          rowProof:[null,receiverEdielId,address,null,null,from/1000,to/1000,from/1000,to/1000]}],
      },
    }
    const projection={searchId,fingerprints:[sha(pem)],method:'lookup-v1',metadataRepairs:n<8?[leaf]:[]}
    const matches={previewOnly:true,...flags,comparison:'matches'}
    if(name==='ediel_registry_recipient_lookup_projection_v1') {
      if(fault==='GX273') return {error:{code:'GX273'},data:null}
      if(fault==='other actor') snapshot.binding.actorId=rows[8].route.actorId
      if(fault==='other proof') snapshot.binding.recipients[0].rowProof[1]=rows[8].route.receiverEdielId
      if(fault==='old lookup') snapshot.binding.recipients[0].rowProof[2]='old5@example.invalid'
      if(fault==='new wire') snapshot.scope.routeSha256=sha('different')
      return {error:null,data:a.p_expected?matches:{snapshot,projection}}
    }
    if(name==='ediel_register_recipient_lookup_v1') {
      if(!a.p_verified) return {error:null,data:null}
      const proof=a.p_verified.expected
      if(proof.receiverEdielId!==receiverEdielId||proof.binding.actorId!==actorId||proof.routeId!==routeId||
          proof.binding.recipients[0].rowProof[2]!==address||proof.leaves[0].fingerprintSha256!==sha(pem))
        unexpected.push('proof')
      writes.push(receiverEdielId)
      return {error:null,data:{...flags,registrationId:id(6000+n),recordedAt:new Date(now).toISOString(),
        evidenceSha256:a.p_evidence_sha256,count:1}}
    }
    if(name==='ediel_registry_recipient_comparison_v1') {
      if(fault==='after receipt') snapshot.scope.receiverEdielId=rows[8].route.receiverEdielId
      if(a.p_expected) checked.push(receiverEdielId)
      return {error:null,data:a.p_expected?matches:snapshot}
    }
    unexpected.push(name)
    throw Error('unplanned operation')
  })
  return {writes,checked,unexpected}
}

beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(now)
  io.guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId,companyId})
})
afterEach(()=>vi.useRealTimers())

it('skips five historical matches and binds the remaining 79 by exact ID, including three changed addresses',async()=>{
  const ioProof=fixture()
  const result=await run()
  const ids=rows.slice(5).map(r=>r.route.receiverEdielId)
  expect(ioProof).toEqual({writes:ids,checked:ids,unexpected:[]})
  expect(result).toEqual({...flags,status:'checked',attempted:true,rows:ids.map(receiverEdielId=>({receiverEdielId,status:'checked'}))})
  const addresses=io.consume.mock.calls.map(([address])=>address)
  expect(addresses).toHaveLength(79)
  expect(addresses.slice(0,4)).toEqual(['new5','new5','new6','new7'].map(name=>name+'@example.invalid'))
  expect(addresses.some(a=>a.startsWith('old'))).toBe(false)
})

it.each(['other Ediel id','old route','old address','previous leaf','shared mailbox',
  'GX273','other actor','other proof','old lookup','new wire'])(
  'never transfers the proof of another route or old address (%s)',async fault=>{
    const ioProof=fixture(fault)
    const result=await run()
    const ids=rows.slice(6).map(r=>r.route.receiverEdielId)
    expect(ioProof).toEqual({writes:ids,checked:ids,unexpected:[]})
    expect(result).toMatchObject({...flags,status:'review',attempted:true})
    if(result.status!=='review') throw Error('review required')
    expect(result.rows[0]).toEqual({receiverEdielId:rows[5].route.receiverEdielId,status:'held'})
  })

it('stops at a changed receiver on the live recheck without attempting the next route',async()=>{
  const ioProof=fixture('after receipt')
  const result=await run()
  expect(ioProof).toEqual({writes:['70005'],checked:[],unexpected:[]})
  if(result.status!=='review') throw Error('review required')
  expect(result.rows[0]).toEqual({receiverEdielId:'70005',status:'recorded_unconfirmed'})
  expect(result.rows.slice(1).every(row=>row.status==='held')).toBe(true)
})
