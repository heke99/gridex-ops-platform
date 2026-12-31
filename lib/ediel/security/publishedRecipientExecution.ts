import 'server-only'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { planPublishedLookups, reportPublishedLookups, type PublishedBatch, type Observation } from './publishedRecipientBatch'
import type { reviewPublishedRecipientBatch } from './publishedRecipientBatchReview'
import { comparePublishedRecipientRoute } from './publishedRecipientComparison'
import { registerPublishedRecipientLookup } from './publishedRecipientRegistration'

// Server dependencies only. No public action, caller-supplied route, hash or
// report. The redacted preview and the ordinary review alone cannot supply
// this port. Neither the loader nor the private observer is wired here.
type Observer = (actorUserId:string, checks:readonly Observation[], liveByCandidate:ReadonlyMap<string,string>)=>void
type Source = {
  // 79274, one approved publication and CA set. Check the entire paged
  // inventory for collisions before selecting candidate/refresh rows.
  load(actorUserId:string, companyId:string):Promise<{batch:PublishedBatch; rootsDigest:string}>
  // Capture the same in-process observations once, after the last guard.
  // The unprojected digest must use the SAME snapshot, leaves and CRLs.
  reviewPublishedRecipientBatch(batch:PublishedBatch, observe:Observer):ReturnType<typeof reviewPublishedRecipientBatch>
}

const id=z.string().uuid().lowercase()
const digest=z.string().regex(/^[0-9a-f]{64}$/)
const roots=z.array(z.strictObject({decisionId:id,version:z.enum(['v2','v3']),rootSha256:digest})).min(1).max(2)
const receipt=z.strictObject({
  status:z.literal('recorded'),registrationId:id,recordedAt:z.iso.datetime({offset:true}),
  evidenceSha256:digest,count:z.number().int().min(1).max(16),approved:z.literal(false),sendAuthorized:z.literal(false),
})
const flags={approved:false,sendAuthorized:false} as const
type Row={receiverEdielId:string; status:'held'|'receipt_unknown'|'recorded_unconfirmed'|'checked'}

// Match the jsonb_agg(... ORDER BY version)::text digest from 79274.
// All three values are restricted ASCII strings without escapes or commas.
function matchesRoots(scope:unknown,expected:string) {
  const values=z.object({roots}).parse(scope).roots.sort((a,b)=>a.version<b.version?-1:1)
  if(new Set(values.map(r=>r.version)).size!==values.length ||
     new Set(values.map(r=>r.decisionId)).size!==values.length ||
     new Set(values.map(r=>r.rootSha256)).size!==values.length) return false
  const text=JSON.stringify(values.map(r=>[r.decisionId,r.version,r.rootSha256])).replaceAll(',',', ')
  return createHash('sha256').update(text).digest('hex')===expected
}

async function reviewer(companyId:string) {
  const ctx=await requirePlatformAdminActionAccess()
  if(ctx.isAdmin!==true||ctx.isPlatformAdmin!==true||ctx.companyId!==companyId) throw Error()
  return id.parse(ctx.userId)
}

export async function executePublishedRecipients(companyId:string, source:Source) {
  let attempted=false
  try {
    const company=id.parse(companyId), actor=await reviewer(company)
    const guard=async()=>{if(await reviewer(company)!==actor) throw Error()}
    const {batch,rootsDigest}=structuredClone(await source.load(actor,company))
    digest.parse(rootsDigest)
    id.parse(batch.planId)
    if(batch.companyId!==company||!batch.routes.length||batch.routes.length>4096||
       planPublishedLookups(batch).flat().length!==batch.routes.length) throw Error()
    await guard()
    let captures=0
    const observations:Observation[]=[]
    const live=new Map<string,string>()
    const report=await source.reviewPublishedRecipientBatch(structuredClone(batch),(who,checks,hashes)=>{
      if(++captures!==1||who!==actor) throw Error()
      observations.push(...structuredClone(checks))
      for(const [key,value] of hashes) live.set(digest.parse(key),digest.parse(value))
    })
    await guard()
    if(captures!==1||observations.length!==batch.routes.length||
       !isDeepStrictEqual(report,reportPublishedLookups(batch,observations,Date.now()))) throw Error()
    const rows:Row[]=batch.routes.map(r=>({receiverEdielId:r.receiverEdielId,status:'held'}))
    const receipts=new Set<string>()
    const requests=observations.map(entry=>entry.request)
    if(!isDeepStrictEqual(requests,planPublishedLookups(batch).flat())) throw Error()
    const proofs=observations.flatMap(o=>o.evidence?.comparison.status==='compared'?[o.evidence.comparison.evidenceSha256]:[])
    if(proofs.length!==live.size||new Set(proofs).size!==proofs.length||new Set(live.values()).size!==live.size||
       proofs.some(hash=>!live.has(hash))||Array.from(live.values()).some(hash=>live.has(hash))) throw Error()
    // CA decisions apply to the entire publication. Never mix revisions,
    // even if the change is first visible on a later row of the batch.
    if(observations.some(o=>o.evidence&&!matchesRoots(o.evidence.scope,rootsDigest))) throw Error()

    for(const [index,route] of batch.routes.entries()) {
      if(report.rows[index].status!=='compared') continue
      const item=observations.find(o=>o.request.routeId===route.routeId)
      if(!item?.evidence||item.evidence.comparison.status!=='compared') continue
      const {count,evidenceSha256}=item.evidence.comparison
      const expected=live.get(evidenceSha256)
      if(!expected) continue
      await guard()
      if(reportPublishedLookups({...batch,routes:[route]},[item],Date.now()).compared!==1) continue
      // Only the paired projection produced by reviewPublishedRecipientBatch
      // is eligible. Never retry through the ordinary candidate path.
      attempted=true
      rows[index].status='receipt_unknown'
      const result=receipt.safeParse(await registerPublishedRecipientLookup({...item.request,expectedSha256:evidenceSha256}))
      await guard()
      if(!result.success||result.data.evidenceSha256!==evidenceSha256||result.data.count!==count||
         receipts.has(result.data.registrationId)) break
      receipts.add(result.data.registrationId)
      rows[index].status='recorded_unconfirmed'
      const after=await comparePublishedRecipientRoute(actor,{...item.request,family:'PRODAT'},
        {phase:'recheck',expectedSha256:expected})
      await guard()
      if(after.status!=='compared'||after.previewOnly!==true||after.approved!==false||after.sendAuthorized!==false||
         after.count!==count||after.evidenceSha256!==expected) break
      rows[index].status='checked'
    }
    await guard()
    return {...flags,status:rows.every(r=>r.status==='checked')?'checked':'review',attempted,rows} as const
  } catch {
    // A lost response or permission change can follow a committed write.
    // Do not infer rollback, leak identifiers, or retry a different proof.
    return {...flags,status:'unavailable',attempted} as const
  }
}
