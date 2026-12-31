import 'server-only'
import { X509Certificate } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { comparePublishedRecipients, publishedRecipientSnapshot, type PublishedEvidencePort } from './publishedRecipientEvidence'

const uuid=z.string().uuid()
const digest=z.string().regex(/^[0-9a-f]{64}$/)
const selected=z.strictObject({
  companyId:uuid,routeId:uuid,receiverEdielId:z.string().regex(/^[0-9]{5}$/)
    .refine(v=>!['91100','91109','91999','65999'].includes(v)),
  expectedSha256:digest,
})
const candidate=z.strictObject({
  projection:z.strictObject({searchId:uuid,fingerprints:z.array(digest).min(1).max(16)}),
  snapshot:publishedRecipientSnapshot,
})
const paired=candidate.extend({
  projection:candidate.shape.projection.extend({
    method:z.literal('lookup-v1'),
    metadataRepairs:z.array(uuid).max(16).refine(ids=>new Set(ids).size===ids.length),
  }),
})

const receipt=z.strictObject({
  registrationId:uuid,recordedAt:z.iso.datetime({offset:true}),count:z.number().int().min(1).max(16),
  evidenceSha256:digest,sendAuthorized:z.literal(false),approved:z.literal(false),
})
const held={status:'held',sendAuthorized:false,approved:false} as const

/** Internal second pass on an already reviewed server-side dry run. No
 * request handler or scheduled task is enabled. The result is a historical
 * receipt, never live authorization to use any registered certificate. */
export async function registerPublishedRecipientCandidates(input:z.infer<typeof selected>) {
  return register(input,false)
}

/** The lookup variant only commits missing inventory metadata if the exact
 * registration succeeds in the same transaction. */
export async function registerPublishedRecipientLookup(input:z.infer<typeof selected>) {
  return register(input,true)
}

async function register(input:z.infer<typeof selected>,lookup:boolean) {
  const projectionRpc=lookup?'ediel_registry_recipient_lookup_projection_v1':'ediel_registry_recipient_candidates_v1'
  const registerRpc=lookup?'ediel_register_recipient_lookup_v1':'ediel_register_recipient_candidates_v1'
  try {
    const {companyId,routeId,receiverEdielId,expectedSha256}=selected.parse(input)
    const guard=async()=>{
      const ctx=await requirePlatformAdminActionAccess()
      if (ctx.isPlatformAdmin!==true || ctx.isAdmin!==true || ctx.companyId!==companyId) throw Error()
      return uuid.parse(ctx.userId)
    }
    const actor=await guard()
    const common={p_actor_user_id:actor,p_company_id:companyId,p_route_id:routeId,p_receiver:receiverEdielId}
    const record=async (verified:unknown)=>{
      const {data,error}=await supabaseService.rpc(registerRpc,{
        ...common,p_evidence_sha256:expectedSha256,p_verified:verified,
      })
      if(error) throw Error()
      if(data===null && verified===null) return null
      const result=receipt.parse(data)
      if(result.evidenceSha256!==expectedSha256) throw Error()
      return {...result,status:'recorded'} as const
    }
    const prior=await record(null)
    if(prior) return prior
    const fetchCandidate=async()=>{
      const {data,error}=await supabaseService.rpc(projectionRpc,{
        ...common,p_family:'PRODAT',p_snapshot:null,p_expected:null,
      })
      if(error) throw Error()
      return (lookup?paired:candidate).parse(data)
    }
    const first=await fetchCandidate()
    const {scope,binding}=first.snapshot
    if(scope.companyId!==companyId || scope.routeId!==routeId || scope.family!=='PRODAT' ||
       scope.receiverEdielId!==receiverEdielId ||
       !isDeepStrictEqual(first.projection.fingerprints,binding.recipients.map(r=>r.fingerprintSha256))) return held
    // A cached end date later than the real certificate must never be
    // persisted, even when both happen to be valid at the time of preview.
    for(const entry of binding.recipients) {
      const cert=new X509Certificate(entry.publicCertificatePem)
      const from=Date.parse(cert.validFrom)/1000, to=Date.parse(cert.validTo)/1000
      if(!isDeepStrictEqual(entry.rowProof.slice(5),[from,to,from,to])) return held
    }
    let reads=0
    const proof:{
      expected?:Parameters<PublishedEvidencePort['compareCurrent']>[1]
      lists?:Parameters<NonNullable<PublishedEvidencePort['collectVerifiedLists']>>[0]
    }={}
    const started=Date.now()
    const result=await comparePublishedRecipients({
      async readCurrent(asked) {
        if(++reads>2 || !isDeepStrictEqual(asked,scope)) throw Error()
        if(reads===2 && !isDeepStrictEqual(first,await fetchCandidate())) throw Error()
        return first.snapshot
      },
      async compareCurrent(asked,expected) {
        if(reads!==2 || proof.expected || !isDeepStrictEqual(asked,scope)) throw Error()
        const {data,error}=await supabaseService.rpc(projectionRpc,{
          ...common,p_family:'PRODAT',p_snapshot:first,p_expected:expected,
        })
        if(error) throw Error()
        proof.expected=structuredClone(expected)
        return data
      },
      collectVerifiedLists(lists) { proof.lists=structuredClone(lists) },
    },scope,{phase:'recheck',expectedSha256},first.projection)
    if(result.status!=='compared' || result.evidenceSha256!==expectedSha256 ||
      !proof.expected || !proof.lists || proof.lists.length!==first.snapshot.roots.length ||
      proof.expected.leaves.length!==result.count || await guard()!==actor) return held
    const now=Date.now()
    if(now<started || now-started>=60_000) return held
    return (await record({candidate:first,expected:proof.expected,lists:proof.lists,
      verifiedAt:new Date(now).toISOString(),evidenceSha256:result.evidenceSha256})) ?? held
  } catch {
    // A lost response must be retried only against the same receipt key.
    return held
  }
}
