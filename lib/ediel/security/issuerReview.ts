import 'server-only'
import { createHash } from 'node:crypto'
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
  source:z.string().trim().min(10).max(500).refine(s=>
    /\b(?:Expisoft|Steria)\b/i.test(s) &&
    /[\p{L}\p{N}]{3}/u.test(s.replace(/\b(?:Expisoft|Steria|AB)\b/gi,'')) &&
    !/(?:ldaps?:|sodir01|-----BEGIN|[\p{Cc}\p{Cf}]|%[a-f\d]{2}|(?:[a-f\d]{2}[: ]?){32}|lösenord|password|private key)/iu.test(s)),
})
const revoke=z.strictObject({decisionId:z.uuid()})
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
function reviewId(c:EdielIssuerCandidate) {
  const proof=JSON.stringify(['ediel-ca-v1',environment,c.version,c.sha256,c.subject,c.issuer,c.validFrom,c.validTo,
    c.source,c.crlUrl,c.crlSha256,c.crlThisUpdate,c.crlNextUpdate])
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
  return reads.map(item=>{
    const name=item.version==='v3'?'Expisoft AB · EDIEL CA v3':'Steria AB · EDIEL CA v2'
    const prior=decisions.filter(d=>d.version===item.version)
    const active=prior.filter(d=>!d.revokedAt && Date.parse(d.validTo)>Date.now())
    const other=prior.filter(d=>!item.ok || d.rootSha256!==item.candidate.sha256)
    const previous=other.map(saved)
    if(!item.ok) return {name,previous,issuer:null}
    const c=item.candidate
    const receipt=prior.find(d=>d.rootSha256===c.sha256)
    const conflict=active.some(d=>d.rootSha256!==c.sha256)
    return {name,previous,issuer:{
      name,reviewId:reviewId(c),
      root:{subject:c.subject,issuer:c.issuer,sha256:c.sha256,validFrom:c.validFrom,validTo:c.validTo,source:c.source},
      intermediates:[],crlSources:[c.crlUrl],
      blockedReason:conflict?'En annan rot har ett giltigt beslut för den här versionen. Kontrollera tidigare beslut.':null,
      decision:receipt?saved(receipt):null,
    }}
  })
}

export async function approveIssuer(actor:string,request:unknown) {
  const input=approval.parse(request)
  const v=version.parse(input.reviewId.split(':')[0])
  const prior=await history(actor)
  const c=await readEdielIssuerCandidate(v)
  const now=Date.now()
  if(c.version!==v || input.reviewId!==reviewId(c) || input.fingerprint!==c.sha256 ||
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
