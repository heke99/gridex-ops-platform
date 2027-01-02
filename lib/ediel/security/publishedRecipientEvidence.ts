import 'server-only'
import { createHash, X509Certificate } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { CERTIFICATE_CHECK_UNAVAILABLE, proposedProductionLeafValid } from '@/lib/ediel/security/certificateTrust'
import { readEdielIssuerEvidence } from '@/lib/ediel/security/issuerCandidates'
import { crlDerToPem, parseCrl, verifyCrlSignature } from '@/lib/ediel/security/crl/derCrl'

// Keep recipientSetReview's TR.11 and row checks for the committed registry.
const uuid = z.string().uuid()
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const family = z.enum(['PRODAT','UTILTS'])
const address = z.string().email().refine(v => v === v.toLowerCase())
const optional = z.string().nullable()
const epoch = z.number().finite().nullable()
const scopeSchema = z.strictObject({
  environment: z.literal('production'), companyId: uuid, ownerId: uuid, planId: uuid, routeId: uuid,
  receiverEdielId: z.string().regex(/^[0-9]{5}$/).refine(v => !['91100','91109','91999','65999'].includes(v)),
  family, address, subaddress: z.string().min(1).nullable(), routeSha256: digest,
})
const purpose = z.discriminatedUnion('phase',[
  z.strictObject({ phase: z.literal('binding') }),
  z.strictObject({ phase: z.literal('recheck'), expectedSha256: digest }),
])
const row = z.strictObject({
  id: uuid, fingerprintSha256: digest, publicCertificatePem:z.string().min(1).max(1_048_576),
  addresses:z.array(address).min(1).max(2), registryIds:z.array(uuid).min(1).max(2),
  family:family.nullable(), kind:optional, businessCode:optional, subaddress:optional,
  rowProof:z.tuple([uuid.nullable(),optional,address.nullable(),optional,optional,epoch,epoch,epoch,epoch]),
})
const root = z.strictObject({decisionId:uuid,version:z.enum(['v2','v3']),rootSha256:digest})
export const publishedRecipientSnapshot = z.strictObject({
  scope:scopeSchema, sourceSha256:digest, fileDecisionId:uuid,
  roots:z.array(root).min(1).max(2),
  binding:z.strictObject({
    ownerId:uuid, actorId:uuid, recipientCertificateIds:z.array(uuid).min(1).max(16),
    recipients:z.array(row).min(1).max(16),
    routes:z.array(z.strictObject({registryId:uuid,family,address,subaddress:optional})).min(1).max(2),
  }),
})
const result = z.strictObject({
  previewOnly:z.literal(true), approved:z.literal(false), sendAuthorized:z.literal(false),
  comparison:z.literal('matches'),
})
type Scope = z.infer<typeof scopeSchema>
type Source = z.infer<typeof publishedRecipientSnapshot>
type Recipient = z.infer<typeof row>
type Decision = z.infer<typeof root>
type Evidence = Pick<Scope, 'companyId'|'ownerId'|'planId'|'routeId'|'environment'|'receiverEdielId'|'routeSha256'> & {
  binding:Source['binding']
  leaves:Array<Decision & Pick<Recipient,'id'|'fingerprintSha256'>>
}
export type RecipientHold='issuer_not_approved'|'certificate_revoked'|'weak_key'|'wrong_certificate'|'certificate_not_verified'|'check_unavailable'
// Both methods must be owned by the authenticated server. Read the current
// committed plan, all effective roots and the complete 79093 binding under
// the same locks. Compare in a fresh transaction by calling 79260 with the
// original scope (including family, address and subaddress) and p_expected.
export type PublishedEvidencePort = {
  // Internal use only after the final scope and time checks. Never returned to the browser.
  collectProjectedLiveProof?(expectedSha256:string):void
  collectVerifiedLists?(lists:Array<Decision & {crlPem:string;crlSha256:string}>):void
  /** Explains a refusal to the operator. Never used as evidence. */
  explain?(reason:RecipientHold):void
  readCurrent(scope:Readonly<Scope>):Promise<unknown>
  compareCurrent(scope:Readonly<Scope>, expected:Evidence):Promise<unknown>
}
const flags = {previewOnly:true, approved:false, sendAuthorized:false} as const
const sha = (v:Buffer|string) => createHash('sha256').update(v).digest('hex')
const fingerprint = (c:X509Certificate) => c.fingerprint256.replaceAll(':','').toLowerCase()
const unique = (values:string[]) => new Set(values).size === values.length
const current = (c:X509Certificate, now:number) => Date.parse(c.validFrom)<=now && now<Date.parse(c.validTo)
function rowCurrent(r:Recipient, now:number) {
  const [,,,,,a,b,c,d]=r.rowProof
  return (a!==null||c!==null) && (b!==null||d!==null) &&
    Math.max(a??-Infinity,c??-Infinity)<=now/1000 && now/1000<Math.min(b??Infinity,d??Infinity)
}
function inspectLeaf(source:Source,r:Recipient,i:number) {
  const {binding,scope}=source
  const [party,edifact,lookup,code,alternate]=r.rowProof
  if (binding.recipientCertificateIds[i]!==r.id || !rowCurrent(r,Date.now()) ||
      (edifact?.trim() && edifact!==scope.receiverEdielId && edifact!==party) ||
      [code,alternate].some(v=>v?.trim() && v.trim()!=='*' && v.trim().toUpperCase()!==r.businessCode)) throw Error()
  const routes=binding.routes.filter(t=>(lookup===null || lookup===t.address) && (
    ((r.family===null || r.family===t.family) && (r.kind!=='PRODAT' && r.kind!=='UTILTS' || r.kind===t.family) &&
      (r.subaddress===null || r.subaddress===t.subaddress?.toUpperCase())) ||
    (r.businessCode===null && t.family==='UTILTS' && (r.family??r.kind)==='PRODAT' &&
      (r.kind??'PRODAT')==='PRODAT' && (r.subaddress===null || r.subaddress==='PRODAT'))))
  if (!isDeepStrictEqual(r.registryIds,routes.map(t=>t.registryId)) || !unique(r.addresses) ||
      !isDeepStrictEqual(new Set(r.addresses),new Set(routes.map(t=>t.address)))) throw Error()
  const leaf=new X509Certificate(r.publicCertificatePem)
  if (leaf.ca || !current(leaf,Date.now()) || fingerprint(leaf)!==r.fingerprintSha256 ||
      leaf.toString().replace(/\s/g,'')!==r.publicCertificatePem.replace(/\s/g,'') ||
      r.addresses.some(email=>!leaf.checkEmail(email,{subject:'always'}))) throw Error()
  return leaf
}

async function issuerEvidence(decision:Decision) {
  // Existing reader enforces the fixed public source, CA profile and self-signature.
  const {candidate,crlPem}=await readEdielIssuerEvidence(decision.version)
  const ca=new X509Certificate(candidate.certificatePem)
  const crl=parseCrl(Buffer.from(crlPem,'utf8'))
  if (!ca.ca || !current(ca,Date.now()) || candidate.version!==decision.version ||
      candidate.sha256!==decision.rootSha256 || fingerprint(ca)!==decision.rootSha256 ||
      !crl.nextUpdate || crlDerToPem(crl.der)!==crlPem || sha(crl.der)!==candidate.crlSha256 ||
      crl.thisUpdate.toISOString()!==candidate.crlThisUpdate || crl.nextUpdate.toISOString()!==candidate.crlNextUpdate ||
      !verifyCrlSignature(crl,[candidate.certificatePem])) throw Error()
  const from=crl.thisUpdate.getTime(), to=crl.nextUpdate.getTime()
  if (!(from<=Date.now() && Date.now()<to)) throw Error()
  return {decision,ca,crlPem,from,to,crlSha256:candidate.crlSha256}
}

// A match only concerns the complete certificate inventory. It must not
// bypass read_v1, platformRecipientMapping, message-specific selection,
// existing CRL and local stops, transport checks or prescribed responses.
export async function comparePublishedRecipients(
  port:PublishedEvidencePort, requested:Scope, use:z.infer<typeof purpose>,
  projection?:Readonly<{searchId:string; fingerprints:string[]}>,
) {
  const held = {...flags,status:'held'} as const
  try {
    const scope=Object.freeze(scopeSchema.parse(requested)), phase=purpose.parse(use)
    const source=publishedRecipientSnapshot.parse(await port.readCurrent(scope))
    const {binding,roots}=source
    const {routes,recipientCertificateIds:ids,recipients}=binding
    const fingerprints=recipients.map(r=>r.fingerprintSha256)
    if (!isDeepStrictEqual(scope,source.scope) || binding.ownerId!==scope.ownerId ||
        !unique(ids) || !unique(fingerprints) || ids.length!==recipients.length ||
        !unique(routes.map(t=>t.family)) || !unique(routes.map(t=>t.registryId)) ||
        !unique(roots.map(d=>d.decisionId)) || !unique(roots.map(d=>d.version)) || !unique(roots.map(d=>d.rootSha256)) ||
        !routes.some(t=>t.registryId===scope.routeId && t.family===scope.family &&
          t.address===scope.address && t.subaddress===scope.subaddress) ||
        routes.some(t=>(t.family==='PRODAT' || t.registryId===scope.routeId) &&
          !recipients.some(r=>r.registryIds.includes(t.registryId)))) return held
    const certificates=recipients.map((r,i)=>inspectLeaf(source,r,i))
    const issuers=await Promise.all(roots.map(issuerEvidence))
    const leaves:Evidence['leaves']=[]
    for (const [index,leaf] of certificates.entries()) {
      const matches=issuers.filter(x=>leaf.checkIssued(x.ca) && leaf.verify(x.ca.publicKey))
      if (matches.length!==1) {
        port.explain?.('issuer_not_approved')
        return held
      }
      const {decision,ca,crlPem,from,to}=matches[0]
      if (!(from<=Date.now() && Date.now()<to) || !await proposedProductionLeafValid({
        leafPem:leaf.toString(),authority:{
          registrationId:decision.decisionId, registerVersion:source.sourceSha256,
          recipientFingerprints:fingerprints, anchors:[ca.toString()], intermediates:[], crls:[crlPem],
        },
      },...(port.explain?[(hold:{code:string;revoked:boolean})=>port.explain!(hold.code===CERTIFICATE_CHECK_UNAVAILABLE?'check_unavailable':hold.revoked?'certificate_revoked':
        hold.code==='certificate_policy_key_not_rsa_2048_or_4096'?'weak_key':
        hold.code==='certificate_policy_oid_missing'?'wrong_certificate':'certificate_not_verified')]:[]))) return held
      leaves.push({id:ids[index],fingerprintSha256:fingerprints[index],...decision})
    }
    // Explicit PKIX proof only for this invocation. Any new/changed/removed leaf,
    // refreshed list, different decision, route or receiver requires new evidence.
    const expected:Evidence={
      companyId:scope.companyId,ownerId:scope.ownerId,planId:scope.planId,routeId:scope.routeId,
      receiverEdielId:scope.receiverEdielId,environment:scope.environment,routeSha256:scope.routeSha256,
      binding,leaves,
    }
    const basis=['gridex/published-recipient/v1',source,leaves,issuers.map(i=>i.crlSha256)]
    const proof=sha(JSON.stringify(projection ? [...basis,'candidate',projection] : basis))
    if (phase.phase==='recheck' && phase.expectedSha256!==proof) return held
    if (!isDeepStrictEqual(source,publishedRecipientSnapshot.parse(await port.readCurrent(scope)))) return held
    result.parse(await port.compareCurrent(scope,structuredClone(expected)))
    const now=Date.now()
    if (certificates.some((c,i)=>!current(c,now) || !rowCurrent(recipients[i],now)) ||
        issuers.some(i=>!current(i.ca,now) || !(i.from<=now && now<i.to))) return held
    port.collectVerifiedLists?.(issuers.map(({decision,crlPem,crlSha256})=>({...decision,crlPem,crlSha256})))
    // A successful 79270 registration must reproduce the exact snapshot in
    // 79268. Only the candidate suffix (including any 79272 repairs) drops
    // out. The caller must still check this digest against a fresh live read.
    if (projection) port.collectProjectedLiveProof?.(sha(JSON.stringify(basis)))
    return {...flags,status:'compared',evidenceSha256:proof,count:leaves.length} as const
  } catch {
    return held
  }
}
