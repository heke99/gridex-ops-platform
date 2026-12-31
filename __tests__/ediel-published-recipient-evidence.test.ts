// Synthetic orchestration tests only. No issuer, directory, database, network,
// private key, transport or real certificate. PKIX and CRL verification are
// explicit boundaries here. Genuine signed-fixture tests remain mandatory.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { comparePublishedRecipients } from '../lib/ediel/security/publishedRecipientEvidence'

const controls=vi.hoisted(()=>({
  read:vi.fn(), verify:vi.fn(), signature:vi.fn(), signatureOfLeaf:vi.fn(),
  dates:{from:0,to:0}, email:'shared@example.invalid',
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerEvidence:controls.read}))
vi.mock('@/lib/ediel/security/certificateTrust',()=>({proposedProductionLeafValid:controls.verify}))
vi.mock('@/lib/ediel/security/crl/derCrl',()=>({
  parseCrl:(der:Buffer)=>({der,thisUpdate:new Date(controls.dates.from),nextUpdate:new Date(controls.dates.to)}),
  crlDerToPem:(der:Buffer)=>der.toString(),verifyCrlSignature:controls.signature,
}))
vi.mock('node:crypto',async importOriginal=>{
  const original=await importOriginal<typeof import('node:crypto')>()
  return {...original,X509Certificate:class {
    pem:string
    constructor(pem:string){this.pem=pem}
    get ca(){return this.pem.startsWith('root')}
    get publicKey(){return this.pem}
    get fingerprint256(){return original.createHash('sha256').update(this.pem).digest('hex')}
    get validFrom(){return '2026-01-01T00:00:00Z'}
    get validTo(){return '2028-01-01T00:00:00Z'}
    checkEmail(email:string){return email===controls.email?email:undefined}
    checkIssued(){return true}
    verify(issuer:string){return controls.signatureOfLeaf(this.pem,issuer)}
    toString(){return this.pem}
  }}
})
const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [companyId,ownerId,planId,routeId,actorId,decisionId,first,second]=Array.from({length:8},(_,n)=>id(n+1))
const scope={companyId,ownerId,planId,routeId,receiverEdielId:'70101',environment:'production' as const,
  family:'PRODAT' as const,address:controls.email,subaddress:'SCH',routeSha256:sha('route')}
const root={version:'v3',decisionId,rootSha256:sha('root-v3')}
const flags={previewOnly:true,approved:false,sendAuthorized:false}
const stop={...flags,status:'held'}
function source() {
  const ids=[first,second]
  const recipients=ids.map((key,i)=>({
    id:key,fingerprintSha256:sha('leaf'+i),publicCertificatePem:'leaf'+i,
    family:'PRODAT',kind:'PRODAT',businessCode:null,subaddress:'SCH',
    registryIds:[routeId],addresses:[scope.address],
    rowProof:[actorId,scope.receiverEdielId,scope.address,null,null,1767225600,1830297600,null,null],
  }))
  return {scope:{...scope},fileDecisionId:id(15),sourceSha256:sha('file'),roots:[{...root}],
    binding:{ownerId,actorId,recipientCertificateIds:ids,recipients,
      routes:[{registryId:routeId,family:scope.family,address:scope.address,subaddress:scope.subaddress}]}}
}
function directory(list='signed-list') {
  return {candidate:{
    version:'v3',sha256:sha('root-v3'),certificatePem:'root-v3',crlSha256:sha(list),
    crlThisUpdate:new Date(controls.dates.from).toISOString(),
    crlNextUpdate:new Date(controls.dates.to).toISOString(),
  },crlPem:list}
}
function ports(row=source()) {
  return {readCurrent:vi.fn().mockResolvedValue(row),compareCurrent:vi.fn().mockResolvedValue({...flags,comparison:'matches'})}
}
const binding={phase:'binding' as const}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))
  controls.dates={from:Date.now()-1_000,to:Date.now()+60_000}
  controls.read.mockImplementation(()=>directory())
  controls.verify.mockResolvedValue(true)
  controls.signature.mockReturnValue(true)
  controls.signatureOfLeaf.mockReturnValue(true)
})
afterEach(()=>{vi.useRealTimers()})

it('binds every leaf to its exact root and rereads everything at the second comparison',async()=>{
  const io=ports()
  const a=await comparePublishedRecipients(io,scope,binding)
  expect(a).toEqual({...flags,status:'compared',count:2,evidenceSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})
  if(a.status!=='compared') throw Error('test setup')
  expect(io.compareCurrent).toHaveBeenCalledWith(scope,{
    companyId,ownerId,planId,routeId,receiverEdielId:'70101',environment:'production',routeSha256:scope.routeSha256,
    binding:source().binding, leaves:[first,second].map((key,i)=>({id:key,fingerprintSha256:sha('leaf'+i),...root})),
  })
  for(const [i,pem] of ['leaf0','leaf1'].entries()) {
    expect(controls.verify).toHaveBeenNthCalledWith(i+1,{leafPem:pem,authority:{
      registrationId:decisionId,registerVersion:sha('file'),recipientFingerprints:[sha('leaf0'),sha('leaf1')],
      anchors:['root-v3'],intermediates:[],crls:['signed-list'],
    }})
  }
  expect(await comparePublishedRecipients(io,scope,{phase:'recheck',expectedSha256:a.evidenceSha256})).toEqual(a)
  expect(io.readCurrent).toHaveBeenCalledTimes(4)
  expect(controls.verify).toHaveBeenCalledTimes(4)
  expect(controls.read).toHaveBeenCalledTimes(2)
  expect(io.compareCurrent).toHaveBeenCalledTimes(2)
})
it('never accepts a different legal recipient even with the same mailbox and a matching certificate',async()=>{
  const io=ports()
  expect(await comparePublishedRecipients(io,{...scope,receiverEdielId:'70202'},binding)).toEqual(stop)
  const data=source()
  data.binding.recipients[1].rowProof[1]='70202'
  expect(await comparePublishedRecipients(ports(data),scope,binding)).toEqual(stop)
  expect(controls.read).not.toHaveBeenCalled()
})
it.each([
  {companyId:id(19)},{ownerId:id(20)},{planId:id(21)},{routeId:id(22)},
  {routeSha256:sha('different')},{address:'different@example.invalid'},{subaddress:null},
])('rejects a scope change before reading the issuer %#',async delta=>{
  expect(await comparePublishedRecipients(ports(),{...scope,...delta},binding)).toEqual(stop)
  expect(controls.read).not.toHaveBeenCalled()
})
it('holds the whole set when only the second leaf fails verification',async()=>{
  controls.verify.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const io=ports()
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
  expect(controls.verify).toHaveBeenCalledTimes(2)
  expect(io.compareCurrent).not.toHaveBeenCalled()
})
it('rejects a nonmatching leaf signature even when its subject and fingerprint are unchanged', async()=>{
  controls.signatureOfLeaf.mockReturnValueOnce(true).mockReturnValueOnce(false)
  expect(await comparePublishedRecipients(ports(),scope,binding)).toEqual(stop)
})
it('rejects incomplete membership, repeated leaf, invalid row date and substituted leaf',async()=>{
  for(const mutate of [
    (s:ReturnType<typeof source>)=>s.binding.recipients.pop(),
    (s:ReturnType<typeof source>)=>{s.binding.recipients[1]=s.binding.recipients[0]},
    (s:ReturnType<typeof source>)=>{s.binding.recipients[1].rowProof[8]=Date.now()/1000},
    (s:ReturnType<typeof source>)=>{s.binding.recipients[1].publicCertificatePem='different'},
  ]) {
    const s=source()
    mutate(s)
    expect(await comparePublishedRecipients(ports(s),scope,binding)).toEqual(stop)
  }
})
it('stops if the authority is revoked or the source changes within a comparison',async()=>{
  const io=ports()
  const changed=source()
  changed.roots=[]
  io.readCurrent.mockResolvedValueOnce(source()).mockResolvedValueOnce(changed)
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
  expect(io.compareCurrent).not.toHaveBeenCalled()
  io.compareCurrent.mockResolvedValueOnce({...flags,comparison:'held'})
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
})
it('does not use a previous CRL, a future one or an invalid signature',async()=>{
  controls.signature.mockReturnValueOnce(false)
  expect(await comparePublishedRecipients(ports(),scope,binding)).toEqual(stop)
  controls.dates.to=Date.now()
  expect(await comparePublishedRecipients(ports(),scope,binding)).toEqual(stop)
  controls.dates={from:Date.now()+1,to:Date.now()+5_000}
  expect(await comparePublishedRecipients(ports(),scope,binding)).toEqual(stop)
  expect(controls.verify).not.toHaveBeenCalled()
})
it('rechecks list expiry after the last SQL comparison',async()=>{
  const io=ports()
  io.compareCurrent.mockImplementationOnce(async()=>{
    vi.setSystemTime(controls.dates.to)
    return {...flags,comparison:'matches'}
  })
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
})
it('does not reuse a comparison across changed evidence or a renewed signed list',async()=>{
  const a=await comparePublishedRecipients(ports(),scope,binding)
  if(a.status!=='compared') throw Error('test setup')
  const recheck={phase:'recheck' as const,expectedSha256:a.evidenceSha256}
  controls.read.mockResolvedValueOnce(directory('new-signed-list'))
  expect(await comparePublishedRecipients(ports(),scope,recheck)).toEqual(stop)
  const renewal=source()
  renewal.binding.recipientCertificateIds.pop()
  renewal.binding.recipients.pop()
  expect(await comparePublishedRecipients(ports(renewal),scope,recheck)).toEqual(stop)
})
it('rejects a fabricated delivery permission and never returns an internal error payload',async()=>{
  const io=ports()
  io.compareCurrent.mockResolvedValueOnce({...flags,comparison:'matches',sendAuthorized:true})
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
  controls.read.mockRejectedValueOnce(Error('private fixture'))
  expect(await comparePublishedRecipients(io,scope,binding)).toEqual(stop)
})
