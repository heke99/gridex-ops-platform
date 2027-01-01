// Offline, synthetic PKIX integration. Only LDAP and the future SQL ports
// are replaced. No private material enters the binding or a test snapshot.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { comparePublishedRecipients } from '../lib/ediel/security/publishedRecipientEvidence'
import { comparePublishedRecipientRoute, comparePublishedRecipientCandidates, comparePublishedRecipientLookup } from '../lib/ediel/security/publishedRecipientComparison'

const { search, rpc, guard } = vi.hoisted(() => ({ search: vi.fn(), rpc: vi.fn(), guard: vi.fn() }))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:guard}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('ldapts', () => ({
  Client: class {
    search = search
    async unbind() {}
  },
}))

const mailbox = 'synthetic-shared@example.invalid'
const receiver = '98765'
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
const fingerprint = (c: X509Certificate) => sha(c.raw)
const flags = { previewOnly: true, approved: false, sendAuthorized: false }
const held = { ...flags, status: 'held' }
const phase = { phase: 'binding' } as const
const version = ['v2','v3'] as const
type Version = typeof version[number]

// Generate expendable material only inside a new process-private directory.
// Subject and public profile match the existing verifier. No directory,
// real issuer, Ediel mailbox or repository certificate is used as input.
function synthetic(v: Version) {
  const org = v === 'v2' ? 'Steria AB' : 'Expisoft AB'
  const dn = 'cn=EDIEL CA '+v+',o='+org+',c=SE'
  const cwd = mkdtempSync(join(tmpdir(), 'published-pkix-'))
  const run = (...args: string[]) => execFileSync('openssl',args,{
    cwd, stdio:['ignore','pipe','pipe'], timeout:30_000, maxBuffer:131072,
  })
  const write = (file:string, value:string) => writeFileSync(join(cwd,file),value,{mode:0o600})
  const read = (file:string) => readFileSync(join(cwd,file))
  try {
    run('req','-x509','-newkey',v==='v2'?'rsa:2048':'rsa:4096','-nodes',
      '-keyout','issuer.key','-out','issuer.pem','-days','30',v==='v2'?'-sha1':'-sha256',
      '-subj','/C=SE/O='+org+'/CN=EDIEL CA '+v,
      '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign')
    write('serial','1000\n')
    write('index','')
    write('ca.cnf',[
      '[ca]', 'default_ca=main', '[main]', 'database=index','new_certs_dir=.',
      'certificate=issuer.pem','private_key=issuer.key','serial=serial','default_days=10',
      'default_crl_days=1','default_md=sha256','policy=policy',
      '[policy]','commonName=supplied','emailAddress=supplied',
    ].join('\n'))
    function leaf(name:string, email=mailbox, policy='1.2.752.54.9.2.16.'+(v==='v3'?'2':'1'), usage='keyEncipherment') {
      run('req','-new','-newkey','rsa:2048','-nodes','-keyout','one.key','-out','request',
        '-subj','/CN=Synthetic '+name+'/emailAddress='+email)
      write('extensions',['basicConstraints=critical,CA:FALSE','keyUsage=critical,'+usage,
        'extendedKeyUsage=emailProtection','certificatePolicies='+policy].join('\n'))
      run('ca','-config','ca.cnf','-batch','-in','request','-out',name,'-notext','-extfile','extensions')
      return new X509Certificate(read(name))
    }
    const first=leaf('first'), second=leaf('second')
    const invalid=v==='v3'?{
      wrongAddress:leaf('wrong-address','different@example.invalid'),
      wrongPolicy:leaf('wrong-policy',mailbox,'1.2.752.54.9.2.16.1'),
      signingOnly:leaf('signing',mailbox,undefined,'digitalSignature'),
    }:null
    const list=(days:number)=>{
      run('ca','-config','ca.cnf','-gencrl','-crldays',String(days),'-out','list')
      return run('crl','-in','list','-outform','DER')
    }
    const clean=list(1), renewed=list(2)
    run('ca','-config','ca.cnf','-revoke','second')
    const revoked=list(1)
    return {dn,root:new X509Certificate(read('issuer.pem')),first,second,invalid,clean,renewed,revoked}
  } finally { rmSync(cwd,{recursive:true,force:true}) }
}
let certs:Record<Version,ReturnType<typeof synthetic>>
beforeAll(()=>{certs={v2:synthetic('v2'),v3:synthetic('v3')}},90_000)

function directory(crl?:Buffer) {
  search.mockImplementation(async (dn:string)=>{
    const v=version.find(key=>certs[key].dn===dn)
    if (!v) throw Error('unexpected synthetic issuer')
    const ca=certs[v]
    return {searchEntries:[{dn,cACertificate:ca.root.raw,
      certificateRevocationList:v==='v3'&&crl?crl:ca.clean}],searchReferences:[]}
  })
}
beforeEach(()=>{
  search.mockReset()
  rpc.mockReset().mockRejectedValue(Error('unexpected database access'))
  directory()
})

function fixture(second=certs.v3.second, first=certs.v3.first, useBoth=false) {
  const scope={companyId:randomUUID(),ownerId:randomUUID(),planId:randomUUID(),routeId:randomUUID(),
    environment:'production' as const,receiverEdielId:receiver,family:'PRODAT' as const,
    address:mailbox,subaddress:'SCH',routeSha256:sha('synthetic route')}
  const recipients=[first,second].map(c=>({
    id:randomUUID(),fingerprintSha256:fingerprint(c),publicCertificatePem:c.toString(),
    addresses:[mailbox],registryIds:[scope.routeId],family:'PRODAT',kind:null,businessCode:null,subaddress:'SCH',
    rowProof:[null,receiver,mailbox,null,null,null,null,Date.parse(c.validFrom)/1000,Date.parse(c.validTo)/1000],
  }))
  const roots=version.filter(v=>useBoth || v==='v3').map(v=>({
    version:v,decisionId:randomUUID(),rootSha256:fingerprint(certs[v].root),
  }))
  const binding={ownerId:scope.ownerId,actorId:randomUUID(),recipientCertificateIds:recipients.map(r=>r.id),
    routes:[{registryId:scope.routeId,family:scope.family,address:mailbox,subaddress:scope.subaddress}],recipients}
  const source={scope,sourceSha256:sha('synthetic publication'),fileDecisionId:randomUUID(),binding,roots}
  const io={readCurrent:vi.fn().mockResolvedValue(source),
    compareCurrent:vi.fn().mockResolvedValue({...flags,comparison:'matches'})}
  return {scope,io,source}
}

it('revalidates every leaf and binds two signed lists to the correct independent roots',async()=>{
  const {scope,io,source}=fixture(certs.v3.first,certs.v2.first,true)
  const result=await comparePublishedRecipients(io,scope,phase)
  expect(result).toEqual({...flags,status:'compared',count:2,evidenceSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})
  if(result.status!=='compared') throw Error('failed synthetic binding')
  expect(io.compareCurrent).toHaveBeenCalledWith(scope,expect.objectContaining({
    receiverEdielId:receiver,companyId:scope.companyId,ownerId:scope.ownerId,planId:scope.planId,routeId:scope.routeId,
    leaves:source.binding.recipients.map((row,i)=>({id:row.id,fingerprintSha256:row.fingerprintSha256,...source.roots[i]})),
  }))
  const repeat=await comparePublishedRecipients(io,scope,{phase:'recheck',expectedSha256:result.evidenceSha256})
  expect(repeat).toEqual(result)
  expect(search).toHaveBeenCalledTimes(4)
  expect(io.readCurrent).toHaveBeenCalledTimes(4)
  expect(io.compareCurrent).toHaveBeenCalledTimes(2)
  expect(rpc).not.toHaveBeenCalled()
},30_000)

it('holds the complete set when the new signed list revokes only the second leaf',async()=>{
  const {io,scope}=fixture()
  const before=await comparePublishedRecipients(io,scope,phase)
  if(before.status!=='compared') throw Error('failed synthetic binding')
  directory(certs.v3.revoked)
  // Even an entirely new binding must fail. A mismatched proof alone would not demonstrate revocation.
  expect(await comparePublishedRecipients(io,scope,phase)).toEqual(held)
  expect(await comparePublishedRecipients(io,scope,{phase:'recheck',expectedSha256:before.evidenceSha256})).toEqual(held)
  expect(io.compareCurrent).toHaveBeenCalledTimes(1)
  const control=fixture(certs.v3.first,certs.v2.first,true)
  expect(await comparePublishedRecipients(control.io,control.scope,phase)).toMatchObject({...flags,status:'compared'})
},30_000)

it('requires a new comparison on legitimate signed CRL renewal even when both leaves are still valid',async()=>{
  const {io,scope}=fixture()
  const before=await comparePublishedRecipients(io,scope,phase)
  if(before.status!=='compared') throw Error('failed synthetic binding')
  directory(certs.v3.renewed)
  expect(await comparePublishedRecipients(io,scope,{phase:'recheck',expectedSha256:before.evidenceSha256})).toEqual(held)
  const next=await comparePublishedRecipients(io,scope,phase)
  expect(next.status).toBe('compared')
  expect(next).not.toEqual(before)
},30_000)

it.each(['wrongAddress','wrongPolicy','signingOnly'] as const)('rejects a signed but ineligible second recipient %s',async name=>{
  const {io,scope}=fixture(certs.v3.invalid![name])
  expect(await comparePublishedRecipients(io,scope,phase)).toEqual(held)
  expect(io.compareCurrent).not.toHaveBeenCalled()
},15_000)

it('refuses a second issuer without its own decision and a mismatched root fingerprint',async()=>{
  const foreign=fixture(certs.v2.second)
  expect(await comparePublishedRecipients(foreign.io,foreign.scope,phase)).toEqual(held)
  const local=fixture()
  local.source.roots[0].rootSha256=fingerprint(certs.v2.root)
  expect(await comparePublishedRecipients(local.io,local.scope,phase)).toEqual(held)
},15_000)

it('requires a correctly signed list from the selected root',async()=>{
  const {io,scope}=fixture()
  const broken=Buffer.from(certs.v3.clean)
  broken[broken.length-1]^=1
  for(const list of [broken,certs.v2.clean]) {
    directory(list)
    expect(await comparePublishedRecipients(io,scope,phase)).toEqual(held)
  }
  expect(io.compareCurrent).not.toHaveBeenCalled()
})

it('rejects the same mailbox for another Ediel identity before any issuer read',async()=>{
  const {io,scope,source}=fixture()
  expect(await comparePublishedRecipients(io,{...scope,receiverEdielId:'98766'},phase)).toEqual(held)
  source.binding.recipients[1].rowProof[1]='98766'
  expect(await comparePublishedRecipients(io,scope,phase)).toEqual(held)
  expect(search).not.toHaveBeenCalled()
  expect(io.compareCurrent).not.toHaveBeenCalled()
})

it('holds if the recorded decision is withdrawn after real PKIX verification',async()=>{
  const {io,scope}=fixture()
  io.compareCurrent.mockResolvedValueOnce({...flags,comparison:'held'})
  expect(await comparePublishedRecipients(io,scope,phase)).toEqual(held)
  expect(io.compareCurrent).toHaveBeenCalledTimes(1)
},15_000)

it('binds two real signed lists and both leaves to three authenticated RPC reads without granting trust',async()=>{
  const {scope,source}=fixture(certs.v3.first,certs.v2.first,true)
  const actor = randomUUID()
  const {companyId,routeId,family,receiverEdielId}=scope
  const rpcName='ediel_registry_recipient_comparison_v1'
  const args={p_actor_user_id:actor,p_company_id:companyId,p_route_id:routeId,p_family:family,p_receiver:receiverEdielId}
  const params={companyId,routeId,family,receiverEdielId}
  const reading={data:source,error:null}
  const match={data:{...flags,comparison:'matches'},error:null}
  rpc.mockResolvedValueOnce(reading).mockResolvedValueOnce(reading).mockResolvedValueOnce(match)
  const report=await comparePublishedRecipientRoute(actor,params,phase)
  expect(report).toEqual({...flags,status:'compared',count:2,evidenceSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})
  expect(rpc).toHaveBeenCalledTimes(3)
  for(const n of [1,2]) expect(rpc).toHaveBeenNthCalledWith(n,rpcName,{...args,p_snapshot:null,p_expected:null})
  expect(rpc).toHaveBeenNthCalledWith(3,rpcName,{...args,p_snapshot:source,p_expected:{
    ...scopeToProof(scope),binding:source.binding,
    leaves:source.binding.recipients.map((row,i)=>({id:row.id,fingerprintSha256:row.fingerprintSha256,...source.roots[i]})),
  }})
  if(report.status!=='compared') throw Error('failed synthetic binding')
  const recheck={phase:'recheck' as const,expectedSha256:report.evidenceSha256}
  rpc.mockResolvedValueOnce(reading).mockResolvedValueOnce(reading).mockResolvedValueOnce({data:null,error:{}})
  expect(await comparePublishedRecipientRoute(actor,params,recheck)).toEqual(held)
  rpc.mockResolvedValueOnce(reading).mockResolvedValueOnce({data:{...source,fileDecisionId:randomUUID()}})
  expect(await comparePublishedRecipientRoute(actor,params,recheck)).toEqual(held)
  expect(rpc).toHaveBeenCalledTimes(8)
  function scopeToProof(value:typeof scope) {
    const {companyId,ownerId,planId,routeId,receiverEdielId,environment,routeSha256}=value
    return {companyId,ownerId,planId,routeId,receiverEdielId,environment,routeSha256}
  }
},30_000)

it('requires the selected Ediel-id, company, family and route before reading either list',async()=>{
  const {scope,source}=fixture()
  const actor = randomUUID()
  const {companyId,routeId,family,receiverEdielId}=scope
  const params={companyId,routeId,family,receiverEdielId}
  for(const patch of [{companyId:randomUUID()},{routeId:randomUUID()},{receiverEdielId:'98766'},{family:'UTILTS' as const}]) {
    rpc.mockResolvedValueOnce({data:source,error:null})
    expect(await comparePublishedRecipientRoute(actor,{...params,...patch},phase)).toEqual(held)
  }
  expect(search).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledTimes(4)
})

it('separates candidate and live comparisons and refuses directory changes after PKIX',async()=>{
  const {scope,source}=fixture(certs.v3.first,certs.v2.first,true)
  const actor = randomUUID()
  const {companyId,routeId,family,receiverEdielId}=scope
  const params={companyId,routeId,family,receiverEdielId}
  const projection={searchId:randomUUID(),fingerprints:source.binding.recipients.map(r=>r.fingerprintSha256)}
  const candidate={data:{projection,snapshot:source},error:null}
  const next={data:{projection:{...projection,searchId:randomUUID()},snapshot:source},error:null}
  const live={data:source,error:null}
  const match={data:{...flags,comparison:'matches'},error:null}
  const test=()=>comparePublishedRecipientCandidates(actor,params,phase)
  rpc.mockResolvedValueOnce(candidate).mockResolvedValueOnce(candidate).mockResolvedValueOnce(match)
  const result=await test()
  expect(result).toEqual({...flags,status:'compared',count:2,evidenceSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})
  expect(rpc).toHaveBeenNthCalledWith(3,'ediel_registry_recipient_candidates_v1',expect.objectContaining({
    p_snapshot:candidate.data,p_company_id:companyId,p_route_id:routeId,p_receiver:receiverEdielId,
  }))
  if(result.status!=='compared') throw Error('failed synthetic binding')
  rpc.mockResolvedValueOnce(candidate).mockResolvedValueOnce(next)
  expect(await test()).toEqual(held)
  expect(rpc).toHaveBeenCalledTimes(5)
  const recheck={phase:'recheck' as const,expectedSha256:result.evidenceSha256}
  rpc.mockResolvedValueOnce(live)
  expect(await comparePublishedRecipientRoute(actor,params,recheck)).toEqual(held)
  rpc.mockResolvedValueOnce(next)
  expect(await comparePublishedRecipientCandidates(actor,params,recheck)).toEqual(held)
  expect(rpc).toHaveBeenCalledTimes(7)
  directory(certs.v3.revoked)
  const revoked=fixture().source
  const selection=revoked.scope
  rpc.mockResolvedValueOnce({data:{snapshot:revoked,projection:{...projection,
    fingerprints:revoked.binding.recipients.map(r=>r.fingerprintSha256)}}})
  expect(await comparePublishedRecipientCandidates(actor,{...params,companyId:selection.companyId,
    routeId:selection.routeId},phase)).toEqual(held)
  expect(rpc).toHaveBeenCalledTimes(8)
},30_000)

it('requires a complete ordered projected set and a PRODAT address before reading lists',async()=>{
  const {scope,source}=fixture()
  const {companyId,routeId,family,receiverEdielId}=scope
  const actor = randomUUID(), params={companyId,routeId,family,receiverEdielId}
  expect(await comparePublishedRecipientCandidates(actor,{...params,family:'UTILTS'},phase)).toEqual(held)
  expect(rpc).not.toHaveBeenCalled()
  const complete=source.binding.recipients.map(r=>r.fingerprintSha256)
  for(const fingerprints of [[],[complete[0]],[...complete].reverse(),[...complete,complete[0]]]) {
    rpc.mockResolvedValueOnce({data:{snapshot:source,projection:{searchId:randomUUID(),fingerprints}}})
    expect(await comparePublishedRecipientCandidates(actor,params,phase)).toEqual(held)
  }
  expect(search).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledTimes(4)
})
function pairedFixture() {
  const {scope,source}=fixture()
  for(const entry of source.binding.recipients) {
    entry.rowProof[5]=entry.rowProof[7]
    entry.rowProof[6]=entry.rowProof[8]
  }
  const actor=randomUUID()
  const {companyId,routeId,family,receiverEdielId,ownerId,planId,address,subaddress,routeSha256:wire}=scope
  const projection={searchId:randomUUID(),fingerprints:source.binding.recipients.map(r=>r.fingerprintSha256),
    method:'lookup-v1',metadataRepairs:[] as string[]}
  const reviewed={companyId,routeId,family,receiverEdielId,ownerId,planId,address,subaddress,wire,actorId:source.binding.actorId}
  const query={companyId,routeId,family,receiverEdielId}
  const candidate={data:{projection,snapshot:source},error:null}
  const match={data:{...flags,comparison:'matches'},error:null}
  return {actor,query,candidate,match,reviewed,projection,source}
}
it('pins the exact inventory amendment set and lookup method even when no amendment was required',async()=>{
  const {actor,query,candidate,match,projection,source}=pairedFixture()
  const ordinary={data:{snapshot:source,projection:{searchId:projection.searchId,fingerprints:projection.fingerprints}},error:null}
  const changed={data:{snapshot:source,projection:{...projection,metadataRepairs:[source.binding.recipients[0].id]}},error:null}
  const plan=async (record:unknown,normal=false)=>{
    rpc.mockResolvedValueOnce(record).mockResolvedValueOnce(record).mockResolvedValueOnce(match)
    const result=await (normal?comparePublishedRecipientCandidates:comparePublishedRecipientLookup)(actor,query,phase)
    if(result.status!=='compared') throw Error('missing proof')
    return result.evidenceSha256
  }
  const initial=await plan(candidate)
  expect(await plan(ordinary,true)).not.toBe(initial)
  expect(await plan(changed)).not.toBe(initial)
  rpc.mockResolvedValueOnce(changed)
  expect(await comparePublishedRecipientLookup(actor,query,{phase:'recheck',expectedSha256:initial})).toEqual(held)
})
it('combines TR.15 with the actual PKIX proof and returns only a sanitized report',async()=>{
  const {reviewPublishedRecipientBatch}=await import('../lib/ediel/security/publishedRecipientBatchReview')
  const {actor,candidate,match,reviewed,source}=pairedFixture()
  guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:actor,companyId:reviewed.companyId})
  const {family,...binding}=reviewed
  const response={searchId:randomUUID(),searchedAt:new Date(Date.now()-1000).toISOString(),
    result:'found',certificates:[certs.v3.first,certs.v3.second].map(c=>c.raw.toString('base64'))}
  const row={...reviewed,family,market:'EL',role:'Netowner',source:'verified' as const,
    environment:'production',previousAddress:null,registration:'absent' as const}
  const batch={companyId:row.companyId,planId:row.planId,routes:[row]}
  const scope={...binding,roots:source.roots}
  rpc.mockResolvedValueOnce({data:{scope,answer:{...response,search:false}},error:null})
    .mockResolvedValueOnce({data:{scope,answer:response},error:null})
    .mockResolvedValueOnce(candidate).mockResolvedValueOnce(candidate).mockResolvedValueOnce(match)
  const report=await reviewPublishedRecipientBatch(batch)
  expect(report).toMatchObject({...flags,status:'compared',total:1,held:0,compared:1,registered:false})
  expect(search).toHaveBeenCalledOnce()
  expect(rpc.mock.calls.map(([name])=>name)).toEqual([
    'ediel_registry_recipient_lookup_v1','ediel_registry_recipient_lookup_v1',
    ...Array(3).fill('ediel_registry_recipient_lookup_projection_v1'),
  ])
  for(const value of [mailbox,actor,reviewed.actorId,reviewed.wire,source.roots[0].rootSha256,response.searchId,
    'BEGIN CERTIFICATE','evidenceSha256',fingerprint(certs.v3.first)]) expect(JSON.stringify(report)).not.toContain(value)
})
it.each(['inventory','route_mismatch','comparison'] as const)('reports a distinct %s hold without accepting the recipient',async reason=>{
  const {reviewPublishedRecipientBatch}=await import('../lib/ediel/security/publishedRecipientBatchReview')
  const {actor,candidate,reviewed,source}=pairedFixture()
  guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:actor,companyId:reviewed.companyId})
  const {family,...binding}=reviewed
  const answer={searchId:randomUUID(),searchedAt:new Date(Date.now()-1000).toISOString(),
    result:'found',certificates:[certs.v3.first,certs.v3.second].map(c=>c.raw.toString('base64'))}
  const scope={...binding,roots:source.roots}
  const row={...reviewed,family,market:'EL',role:'Netowner',source:'verified' as const,
    environment:'production',previousAddress:null,registration:'absent' as const}
  rpc.mockResolvedValueOnce({data:{scope,answer:{...answer,search:false}},error:null})
    .mockResolvedValueOnce({data:{scope,answer},error:null})
  if(reason==='comparison') {
    directory(certs.v3.revoked)
    rpc.mockResolvedValueOnce(candidate)
  } else {
    rpc.mockResolvedValueOnce({data:null,error:{code:reason==='route_mismatch'?'GX273':'GX274'}})
  }
  const report=await reviewPublishedRecipientBatch({companyId:row.companyId,planId:row.planId,routes:[row]})
  expect(report).toMatchObject({...flags,status:'review',total:1,held:1,compared:0,registered:false})
  expect(report.rows[0].reason).toBe(reason)
  expect(rpc).toHaveBeenCalledTimes(3)
  expect(search).toHaveBeenCalledTimes(reason==='comparison'?1:0)
})
