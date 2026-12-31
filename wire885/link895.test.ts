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
let receiver = '98765'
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
    const keys: Record<string,Buffer>={}
    function leaf(name:string, email=mailbox, policy='1.2.752.54.9.2.16.1', usage='keyEncipherment') {
      run('req','-new','-newkey','rsa:2048','-nodes','-keyout','one.key','-out','request',
        '-subj','/CN=Synthetic '+name+'/emailAddress='+email)
      write('extensions',['basicConstraints=critical,CA:FALSE','keyUsage=critical,'+usage,
        'extendedKeyUsage=emailProtection','certificatePolicies='+policy].join('\n'))
      run('ca','-config','ca.cnf','-batch','-in','request','-out',name,'-notext','-extfile','extensions')
      keys[name]=read("one.key")
      return new X509Certificate(read(name))
    }
    const first=leaf('first'), second=leaf('second')
    const invalid=v==='v3'?{
      wrongAddress:leaf('wrong-address','different@example.invalid'),
      wrongPolicy:leaf('wrong-policy',mailbox,'1.2.752.54.9.2.16.2'),
      signingOnly:leaf('signing',mailbox,undefined,'digitalSignature'),
    }:null
    const list=(days:number)=>{
      run('ca','-config','ca.cnf','-gencrl','-crldays',String(days),'-out','list')
      return run('crl','-in','list','-outform','DER')
    }
    const clean=list(1), renewed=list(2)
    run('ca','-config','ca.cnf','-revoke','second')
    const revoked=list(1)
    return {keys,dn,root:new X509Certificate(read('issuer.pem')),first,second,invalid,clean,renewed,revoked}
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

vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
import { buildServiceReportingContext } from '@/lib/ediel/services/reporting'
import { assertReportingAuthority } from '@/lib/ediel/prodat/prodatReportingPermissionAuthority'
import { validateProdatReportingPermission } from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { applyPermissionEvent } from '@/lib/ediel/permissions/permissionEngine'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type { ProdatDateEventRow } from '@/lib/ediel/prodat/prodatDateEventAuthority'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function supplied<T>(value: T | undefined): T {
  if (value === undefined) throw Error('rendered authority row field required')
  return value
}
function permission891() {
  // Same declared input contract used by the existing service-origin suite;
  // these values do not stand in for the private origin RPC's authorization.
  const basis: ServicePermissionOriginBasis = {
    status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 1,
    scopeBasisVersion: 1, permissionId: uid(3), permissionStateVersion: 0, code: 'Z13',
    environment: 'test', providerActorId: uid(4), dsoActorId: uid(5), legalSenderId: '21660',
    legalReceiverId: '54321', customerId: uid(6),
    customer: { org_number: '5560360793', company_name: 'Synthetic Customer', country: 'SE', birth_date: '1990-01-01' },
    mode: 'V', requestedMethod: 'Z04', agreementReference: 'SOURCE-AGREEMENT', purposeCode: 'B72',
    frequency: 'D', reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: null,
    evidenceId: uid(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'DECLARED-FIXTURE', li: null,
    objects: [{ point: null, permissionId: null, product: '8716867000030', gridArea: 'TES',
      reportStart: '2026-09-01T00:00:00+01:00', reportEnd: '2027-01-01T00:00:00+01:00' }],
  }
  const intent: EdielMessageIntent = {
    market: 'electricity', messageFamily: 'PRODAT', businessProcess: 'metering_permission', direction: 'outbound',
    senderEdielId: '99111', receiverEdielId: '54321', idempotencyKey: 'DECLARED-INTENT',
    validationStatus: 'validated', renderStatus: 'not_rendered', outboxStatus: 'not_queued',
    id: uid(8), routeProfileId: uid(9), companyId: uid(1), environment: 'test', messageCode: 'Z13',
    transactionReference: 'OWN-Z13-LI', interchangeReference: 'OWN-UNB', messageReference: '1',
    applicationReference: '23-DGI-PRODAT', payload: { externalReference: 'OWN-DOCUMENT', authorizationReference: 'SOURCE-AGREEMENT' },
  }
  const routeContext = {
    companyId: uid(1), environment: 'test', actor: { tenantIdentity: { legalActorId: uid(4) }, legalActorEdielId: '21660' },
    senderEdielId: '99111', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
    receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(10) },
    routeRuntime: { route_profile_id: uid(9) }, mailbox: null, receiverEmail: 'dso@example.invalid',
  } as Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  return { basis, intent, routeContext, actorUserId: uid(11), outboundRequestId: uid(12) }
}
import { isDeepStrictEqual } from 'node:util'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { getVerifiedSupplierSwitchActivationReadiness } from '@/lib/operations/supplierSwitchActivation'
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { selectedAddressFact, selectedInvoiceeFact } from '@/__tests__/fixtures/prodat-ud'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

export const month = '2026-11'
export const start = month + '-01'
export const end = '2026-12-01'
const brp = '48800'
const identity = 'REDACTED_NUMBER' // same synthetic subject as the isolated agentSupplyChain fixture
export function must(ok, code) {
  if (!ok) throw new Error('A4_' + code)
}
function switch887(companyId, run, poa, network, sub) {
  must(/^[0-9a-f]{32}$/.test(run) && /^[A-Z0-9-]{1,35}$/i.test(poa), 'scope')
  const ref = sha(run).slice(0, 10).toUpperCase()
  const sender = '21660'
  const first = '735999' + BigInt('0x' + sha(run).slice(0, 10)).toString().padStart(11, '0').slice(-11)
  const check = [...first].reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0)
  const point = first + ((10 - check % 10) % 10)
  const document = 'DOC' + ref, transaction = 'LI' + ref, interchange = 'IN' + ref
  const applicationReference = '23-DDQ-PRODAT'
  const messageTypeToken = 'PRODAT:D:97A:UN:E2SE6A'
  const generatedAt = new Date('2026-09-16T10:00:00Z')
  const rendered = renderProdat({ generatedAt,
    code: 'Z03', mode: 'test', variant: 'L', portalSnapshot: { reasonForTransaction: 'Z22', meteringMethod: 'Z03' },
    actor: { senderEdielId: sender, receiverEdielId: network }, route: { applicationReference, receiverSubAddress:sub },
    version: { selectedVersion: 'E2SE6A', messageTypeToken },
    context: {
      code: 'Z03', bgmReference: document, transactionReference: transaction,
      senderEdielId: sender, receiverEdielId: network, legalSenderId: sender, legalReceiverId: network,
      customerName: 'Syntetisk Kund', customerId: identity, customerIdCodeListQualifier: 'SE2', customerIdAgency: '260',
      meterPointId: point, meterPointIdAgency: '9', gridAreaId: 'TES', startDate: start,
      customerAddress: 'Street', customerCity: 'Town', customerPostalCode: '12345', customerCountry: 'SE',
      siteAddress: 'Street', siteCity: 'Town', sitePostalCode: '12345', siteCountry: 'SE',
      reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: poa, balanceResponsibleId: brp,
      dependentConditionFacts: {
        market: 'electricity', endUserAddressObjects: [selectedAddressFact(point, companyId, '9', identity, ['Street'], 'SE2')],
        invoiceeObjects: [selectedInvoiceeFact(point, companyId, '9', identity, ['Street'], 'SE2', '12345', 'Town')],
      },
    },
  })
  must(rendered.issues.every(issue => issue.severity !== 'error'), 'render')
  const z03 = EdifactEnvelopeCodec.encode({ createdAt: generatedAt,
    sender, receiver: network, senderQualifier:'ZZ',receiverQualifier:'ZZ',receiverSubAddress:sub,
    interchangeReference: interchange, applicationReference, acknowledgementRequest: true, environment: 'test',
    messages: [{ messageReference: 'M1', messageTypeToken, businessSegments: rendered.segments }],
  })
  return z03
}
import forge from 'node-forge'
import { encryptSmimeEnvelopedData, encryptSmimeEnvelopedDataWithForge, buildInnerEdifactMimeForSmime } from '@/lib/ediel/transport/index.part-1'
import { inspectCmsRecipientCertificateSet } from '@/lib/ediel/transport/cmsRecipientSet'
if(sha(readFileSync('../candidates893.json'))!=='f70b10c89b736469d5f77a030949d19577111d06dbc55ad5e0695e8e46ee63d5')throw Error('candidate input changed')
const rows=JSON.parse(readFileSync('../candidates893.json','utf8'))
if(rows.length!==167||!rows.every(r=>r.qualifier==="ZZ")||rows.filter(r=>r.sub).length!==83||new Set(rows.map(r=>r.address)).size!==89)throw Error("unexpected input set")
const choices=[rows.find(a=>a.sub),rows.find(a=>!a.sub),rows.find(a=>!a.sub&&a.id!==rows.find(b=>!b.sub).id)]
it('both roles, one address, distinct ids and CRLs',async()=>{
 expect(new Set(choices.map(c=>c.id)).size).toBe(3)
 let decrypted=0; const sets=new Set<string>()
 for(const [index,c] of choices.entries()){
   receiver=c.id
   const pair=index===0?"first":"second"; const {io,scope,source}=fixture(certs.v3[pair],certs.v2[pair],true)
   scope.subaddress=c.sub
   scope.companyId=uid(1); scope.routeSha256=sha(JSON.stringify([scope.routeId,scope.companyId,receiver,c.sub,scope.address]))
   source.binding.routes[0].subaddress=c.sub
   for(const r of source.binding.recipients) r.subaddress=c.sub
   if(index===2){
     source.binding.recipients.length=0
     source.binding.recipientCertificateIds.length=0
   }
   expect(await comparePublishedRecipients(io,{...scope,receiverEdielId:choices[(index+1)%3].id},phase)).toEqual(held)
   const check=await comparePublishedRecipients(io,scope,phase)
   if(index===2){
     expect(check).toEqual(held)
     expect(io.compareCurrent).not.toHaveBeenCalled()
     continue
   }
   expect(check).toMatchObject({...flags,status:'compared',count:2})
   if(check.status!=='compared') throw Error('unconfirmed synthetic proof')
   const f=permission891()
   f.routeContext.route.id=scope.routeId; expect(f.basis.companyId).toBe(scope.companyId)
   f.basis.legalReceiverId=c.id
   f.intent.senderEdielId=f.routeContext.senderEdielId='21660'
   f.intent.receiverEdielId=f.routeContext.receiverEdielId=c.id
   f.routeContext.receiverSubAddress=c.sub
   f.routeContext.receiverEmail=mailbox
   const draft=await buildServicePermissionDraft(f)
   expect(draft.receiverEmail===scope.address).toBe(true)
   expect(draft.companyId).toBe(scope.companyId);expect(draft.communicationRouteId).toBe(scope.routeId);expect(draft.environment).toBe("test")
   const z03=switch887(scope.companyId,'0123456789abcdef0123456789abcdef','POA1234',c.id,c.sub)
   for(const [code,role,wire] of [['Z03','DDQ',z03],['Z13','DGI',draft.rawPayload!]]){
     const x=EdifactEnvelopeCodec.decode(wire)
     expect([x.environment,x.sender,x.senderSubAddress,x.receiver,x.receiverSubAddress,x.applicationReference]).toEqual(['test','21660',null,scope.receiverEdielId,scope.subaddress,'23-'+role+'-PRODAT'])
     expect(wire.includes('BGM+'+code)).toBe(true)
     expect(await comparePublishedRecipients(io,scope,{phase:'recheck',expectedSha256:check.evidenceSha256})).toEqual(check)
     const recipientCertificatePems=source.binding.recipients.map(r=>r.publicCertificatePem)
     sets.add(sha(recipientCertificatePems.join("")))
     const innerMime=buildInnerEdifactMimeForSmime({filename:'test.edi',decodedPayload:wire,encoding:'latin1'})
     for(const encrypt of [encryptSmimeEnvelopedData,encryptSmimeEnvelopedDataWithForge]){
       const encryptedDer=await encrypt({innerMime,recipientCertificatePems})
       expect(inspectCmsRecipientCertificateSet({encryptedDer,recipientCertificatePems})).toMatchObject({expectedReceiverPresent:true,recipientCount:2})
       for(const v of version){
         const envelope=forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(encryptedDer.toString('binary'))) as forge.pkcs7.PkcsEnvelopedData
         const whom=envelope.findRecipient(forge.pki.certificateFromPem(certs[v][pair].toString()))
         expect(whom).toBeTruthy()
         envelope.decrypt(whom,forge.pki.privateKeyFromPem(certs[v].keys[pair].toString()))
         expect(Buffer.from(envelope.content.getBytes(),'binary').equals(innerMime)).toBe(true)
         decrypted++
       }
     }
   }
 }
 directory(certs.v3.revoked)
 const denied=fixture(certs.v3.second,certs.v2.second,true)
 expect(await comparePublishedRecipients(denied.io,denied.scope,phase)).toEqual(held)
 expect(denied.io.compareCurrent).not.toHaveBeenCalled()
 expect(decrypted).toBe(16);expect(sets.size).toBe(2)
 expect(rpc).not.toHaveBeenCalled()
},30000)
