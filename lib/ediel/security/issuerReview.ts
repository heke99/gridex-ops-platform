import 'server-only'
import { readIssuerP12Evidence } from './issuerP12Evidence'
import { readV3InventoryProof } from './issuerInventoryProof'
import { createHash } from 'node:crypto'
import { isIndependentIssuerSource } from './issuerSourceReference'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { readEdielIssuerCandidate, readEdielIssuerCandidates, type EdielIssuerCandidate } from './issuerCandidates'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const version = z.enum(['v2','v3'])
const stamp = z.iso.datetime({offset:true})
const decision = z.strictObject({
  decisionId:z.uuid(),environment:z.literal('production'),version,rootSha256:hash,
  sourceReference:z.string().min(1).max(500),verifiedAt:stamp,approvedAt:stamp,verifiedBy:z.uuid(),
  validFrom:stamp,validTo:stamp,revokedAt:stamp.nullable(),revokedBy:z.uuid().nullable(),
  revocationReason:z.string().min(1).nullable(),
}).refine(row=>Date.parse(row.validFrom)<=Date.parse(row.verifiedAt) &&
  Date.parse(row.verifiedAt)<=Date.parse(row.approvedAt) && Date.parse(row.approvedAt)<Date.parse(row.validTo) &&
  (row.revokedAt===null ? !row.revokedBy && !row.revocationReason :
    !!row.revokedBy && !!row.revocationReason && Date.parse(row.revokedAt)>=Date.parse(row.approvedAt)))
type Decision=z.infer<typeof decision>
const approval=z.strictObject({
  reviewId:z.string().regex(/^v[23]:[0-9a-f]{64}$/), confirmed:z.literal(true),
  fingerprint:z.string().trim().regex(/^(?:[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i)
    .transform(s=>s.replaceAll(':','').toLowerCase()),
  source:z.string().max(500).refine(s=>isIndependentIssuerSource(s,[])).transform(s=>s.trim()),
})
const revoke=z.strictObject({decisionId:z.uuid(),confirmed:z.literal(true)})
const environment='production'
const failure=()=>Error('ediel_issuer_review_unavailable')
type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>
async function call(actor:string,name:string,args:Record<string,unknown>={}) {
  const rpc=supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const {data,error}=await rpc(name,{p_actor_user_id:z.uuid().parse(actor),p_environment:environment,...args})
  if(error) throw failure()
  return data
}
async function history(actor:string) {
  return z.array(decision).parse(await call(actor,'ediel_list_ca_root_decisions_v1'))
}

// Includes the server-selected source and CRL. An old open tab must not
// authorize a different issuance or changed evidence, even for the same CA.
type OriginalProof={source:string,sha256:string,count:number,digest:string,heldCopies?:number}
async function originalProof(actor:string,c:EdielIssuerCandidate):Promise<OriginalProof|null> {
  if(c.version!=='v3') return null
  try {
    const proof=await readIssuerP12Evidence(actor,c)
    if(!proof || proof.version!=='v3' || proof.sha256!==c.sha256 ||
      proof.subject!==c.subject || proof.issuer!==c.issuer || proof.validFrom!==c.validFrom || proof.validTo!==c.validTo)
      return null
    const inventory=await readV3InventoryProof(c)
    if(!inventory || !Number.isSafeInteger(inventory.count) || inventory.count<1 ||
      !hash.safeParse(inventory.digest).success) return null
    const heldCopies='heldCopies' in inventory ? inventory.heldCopies : undefined
    if(heldCopies!==undefined && (typeof heldCopies!=='number' || !Number.isSafeInteger(heldCopies) || heldCopies<0)) return null
    return {source:'Expisoft AB, offentlig rot i validerad P12 för 21660, Ediel 24.A rev 7 A.4.2',
      sha256:proof.sha256,count:inventory.count,digest:inventory.digest,heldCopies}
  } catch { return null }
}
function reviewId(c:EdielIssuerCandidate,original:OriginalProof|null) {
  const proof=JSON.stringify(['ediel-ca-v1',environment,c.version,c.sha256,c.subject,c.issuer,c.validFrom,c.validTo,
    c.source,c.crlUrl,c.crlSha256,c.crlThisUpdate,c.crlNextUpdate,original])
  return c.version+':'+createHash('sha256').update(proof).digest('hex')
}
function saved(d:Decision) {
  return {id:d.decisionId,validFrom:d.validFrom,validTo:d.validTo, approvedAt:d.approvedAt, approvedBy:d.verifiedBy, fingerprint:d.rootSha256,
    source:d.sourceReference, revocation:d.revokedAt && d.revokedBy ? {revokedAt:d.revokedAt,revokedBy:d.revokedBy}:null}
}

export async function platformIssuerOverview(actor:string) {
  // Read permission is checked again by the database before any directory query.
  const decisions=await history(actor)
  const reads=await readEdielIssuerCandidates()
  return Promise.all(reads.map(async item=>{
    const name=item.version==='v3'?'Expisoft AB · EDIEL CA v3':'Steria AB · EDIEL CA v2'
    const prior=decisions.filter(d=>d.version===item.version)
    const active=prior.filter(d=>!d.revokedAt && Date.parse(d.validTo)>Date.now())
    const other=prior.filter(d=>!item.ok || d.rootSha256!==item.candidate.sha256)
    const previous=other.map(saved)
    if(!item.ok) return {name,previous,issuer:null}
    const c=item.candidate
    const receipt=prior.find(d=>d.rootSha256===c.sha256)
    const conflict=active.some(d=>d.rootSha256!==c.sha256)
    const original=receipt?null:await originalProof(actor,c)
    return {name,previous,issuer:{
      name,reviewId:reviewId(c,original),
      original:original?{source:original.source,sha256:original.sha256,count:original.count,heldCopies:original.heldCopies}:null,
      root:{subject:c.subject,issuer:c.issuer,sha256:c.sha256,validFrom:c.validFrom,validTo:c.validTo,source:c.source},
      intermediates:[],crlSources:[c.crlUrl],
      blockedReason:conflict?'En annan rot har ett giltigt beslut för den här versionen. Kontrollera tidigare beslut.':
        c.version==='v3' && !receipt && !original?
          'Stopp. Vi kunde inte bekräfta samma rot i den registrerade P12-filen, spärrlistan och nätägarnas certifikat.':null,
      decision:receipt?saved(receipt):null,
    }}
  }))
}

export async function approveIssuer(actor:string,request:unknown) {
  const input=approval.parse(request)
  const v=version.parse(input.reviewId.split(':')[0])
  const prior=await history(actor)
  const c=await readEdielIssuerCandidate(v)
  const original=await originalProof(actor,c)
  // Never downgrade v3 to a manually supplied digest, even after a valid display.
  if(v==='v3' && (!original || input.source!==original.source || input.fingerprint!==original.sha256)) throw failure()
  const now=Date.now()
  if(!isIndependentIssuerSource(input.source,[c.source,c.crlUrl]) || c.version!==v || input.reviewId!==reviewId(c,original) || input.fingerprint!==c.sha256 ||
    !(Date.parse(c.validFrom)<=now && now<Date.parse(c.validTo) &&
      Date.parse(c.crlThisUpdate)<=now && now<Date.parse(c.crlNextUpdate)) ||
    prior.some(d=>d.version===v && (d.rootSha256===c.sha256 || (!d.revokedAt && Date.parse(d.validTo)>now)))) throw failure()
  const {version:release,sha256,certificatePem,rootDerBase64,subject,issuer,validFrom,validTo}=c
  const at=new Date(now).toISOString()
  const receipt=decision.parse(await call(actor,'ediel_record_ca_root_decision_v1',{
    p_version:v,p_verified_sha256:input.fingerprint,p_source_reference:input.source,
    p_verified_at:at,p_independent:input.confirmed,
    p_candidates:[{version:release,sha256,certificatePem,rootDerBase64,subject,issuer,validFrom,validTo}],
  }))
  if(receipt.version!==v || receipt.rootSha256!==sha256 || receipt.verifiedBy!==actor ||
    receipt.sourceReference!==input.source || receipt.revokedAt || Date.parse(receipt.verifiedAt)!==now ||
    Date.parse(receipt.validFrom)!==Date.parse(validFrom) || Date.parse(receipt.validTo)!==Date.parse(validTo)) throw failure()
}

// Revocation needs the recorded decision, never the network or a fresh CRL.
export async function revokeIssuer(actor:string,request:unknown) {
  const {decisionId}=revoke.parse(request)
  const d=(await history(actor)).find(item=>item.decisionId===decisionId)
  if(!d || d.revokedAt) throw failure()
  const reason='Återkallat av superadmin på plattformens utfärdarsida'
  const result=decision.parse(await call(actor,'ediel_revoke_ca_root_decision_v1',{
    p_version:d.version,p_decision_id:d.decisionId,p_root_sha256:d.rootSha256,p_reason:reason,
  }))
  if(result.decisionId!==d.decisionId || result.rootSha256!==d.rootSha256 || result.version!==d.version ||
    !result.revokedAt || result.revokedBy!==actor || result.revocationReason!==reason) throw failure()
}
