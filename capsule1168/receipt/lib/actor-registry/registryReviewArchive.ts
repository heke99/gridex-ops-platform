import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { parseActorRegistryXml } from './parseActorRegistryXml'
import { buildRegistryFileReview, digest, registryReviewPlan, registryReviewSnapshot } from './registryFileReview'

export const maxReviewBytes = 16 * 1024 * 1024
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)))
const receipt = z.object({
  previewId:z.uuid(),sourceSha256:digest,snapshotSha256:digest,planSha256:digest,
  generatedAt:timestamp,receivedAt:timestamp,
})
const archived = receipt.extend({reviewPlan:registryReviewPlan})
export type ArchivedReview = z.infer<typeof archived>

// Only informational. An age warning can never authorize or reject a message.
export function reviewAge(generatedAt: string, now: number) {
  const age = now - Date.parse(generatedAt)
  if (!Number.isFinite(age) || age < 0) throw Error('registry_review_invalid_date')
  return { hours:Math.floor(age/3_600_000), warn:age >= 7 * 86_400_000 }
}

async function currentSnapshot(userId:string) {
  const {data,error} = await supabaseService.rpc('ediel_registry_review_snapshot_v1',{p_actor_user_id:userId})
  if (error) throw Error('registry_review_snapshot_failed')
  return registryReviewSnapshot.parse(data)
}

export async function archiveReview(userId:string, bytes:Buffer) {
  if (!bytes.length || bytes.length > maxReviewBytes) throw Error('registry_review_size')
  const xml = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const actors = parseActorRegistryXml(xml)
  const snapshot = await currentSnapshot(userId)
  const plan = buildRegistryFileReview(actors,snapshot)
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex')
  const {data,error} = await supabaseService.rpc('ediel_archive_registry_preview_v1',{
    p_actor_user_id:userId,p_source_base64:bytes.toString('base64'),p_source_sha256:sourceSha256,
    p_snapshot_sha256:snapshot.snapshotHash,p_review_plan:plan,
  })
  if (error) throw Error('registry_review_archive_failed')
  const item = receipt.parse(data)
  if (item.sourceSha256 !== sourceSha256 || item.snapshotSha256 !== snapshot.snapshotHash ||
      Date.parse(item.generatedAt) > Date.parse(item.receivedAt)) throw Error('registry_review_receipt_mismatch')
  return item.previewId
}

export async function readReview(userId:string,previewId:string) {
  const id = z.uuid().parse(previewId)
  const {data,error} = await supabaseService.rpc('ediel_read_registry_preview_v1',{p_actor_user_id:userId,p_preview_id:id})
  if (error) throw Error('registry_review_read_failed')
  const item = archived.parse(data)
  if (item.previewId !== id || Date.parse(item.generatedAt) > Date.parse(item.receivedAt)) throw Error('registry_review_invalid')
  const current = await currentSnapshot(userId)
  return { item, drift:current.snapshotHash !== item.snapshotSha256, age:reviewAge(item.generatedAt,Date.now()) }
}

const binding = z.object({
  previewId:z.uuid(),sourceSha256:digest,snapshotSha256:digest,planSha256:digest,
})
type Binding = z.infer<typeof binding>
const decision = binding.extend({
  decisionId:z.uuid(),generatedAt:timestamp,approvedAt:timestamp,
  status:z.literal('file_approved'),published:z.literal(false),
})
function checkedDecision(data:unknown,expected:Binding) {
  const item=decision.parse(data)
  if (item.previewId!==expected.previewId || item.sourceSha256!==expected.sourceSha256 ||
      item.snapshotSha256!==expected.snapshotSha256 || item.planSha256!==expected.planSha256 ||
      Date.parse(item.generatedAt)>Date.parse(item.approvedAt)) throw Error('registry_file_decision_mismatch')
  return item
}

export async function readFileDecision(userId:string,item:ArchivedReview) {
  const {data,error}=await supabaseService.rpc('ediel_registry_file_decision_v1',{
    p_actor_user_id:userId,p_preview_id:item.previewId,
  })
  if (error) throw Error('registry_file_decision_read_failed')
  if (data===null) return null
  const saved=checkedDecision(data,item)
  if (Date.parse(saved.generatedAt)!==Date.parse(item.generatedAt) ||
      Date.parse(saved.approvedAt)<Date.parse(item.receivedAt)) throw Error('registry_file_decision_time_mismatch')
  // The approval is for the file alone. Only an independently checked write receipt proves publication.
  const {registerReadback:r}=z.object({registerReadback:z.strictObject({
    previewId:z.uuid(),decisionId:z.uuid(),sourceSha256:digest,receiptId:z.uuid().nullable(),
  }).optional()}).parse(data)
  if (r && (r.previewId!==item.previewId || r.decisionId!==saved.decisionId || r.sourceSha256!==item.sourceSha256))
    throw Error('registry_write_readback_mismatch')
  return {...saved,...(r ? {registerReceiptId:r.receiptId} : {})}
}

export async function approveReviewedFile(userId:string,request:unknown) {
  const input=binding.parse(request)
  const {data,error}=await supabaseService.rpc('ediel_registry_review_source_v1',{
    p_actor_user_id:userId,p_preview_id:input.previewId,
  })
  if (error) throw Error('registry_review_source_unavailable')
  const source=z.object({sourceBase64:z.string().min(1).max(23_000_000),sourceSha256:digest}).parse(data)
  // PostgreSQL folds base64 at 76 columns. Reject noncanonical or damaged copies.
  const encoded=source.sourceBase64.replace(/[\r\n]/g,'')
  const bytes=Buffer.from(encoded,'base64')
  if (!bytes.length || bytes.length>maxReviewBytes || bytes.toString('base64')!==encoded ||
      source.sourceSha256!==input.sourceSha256 ||
      createHash('sha256').update(bytes).digest('hex')!==input.sourceSha256) throw Error('registry_review_source_changed')
  const snapshot=await currentSnapshot(userId)
  if (snapshot.snapshotHash!==input.snapshotSha256) throw Error('registry_review_snapshot_changed')
  // Only database-owned bytes and the current snapshot can supply the proposal.
  // SQL checks this exact plan under its import locks before recording a decision.
  const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const plan=buildRegistryFileReview(parseActorRegistryXml(xml),snapshot)
  if (!plan.publication) throw Error('registry_publication_evidence_required')
  const saved=await supabaseService.rpc('ediel_approve_registry_preview_v1',{
    p_actor_user_id:userId,p_preview_id:input.previewId,p_source_sha256:input.sourceSha256,
    p_snapshot_sha256:input.snapshotSha256,p_plan_sha256:input.planSha256,p_recomputed_plan:plan,
  })
  if (saved.error) throw Error('registry_file_decision_failed')
  return checkedDecision(saved.data,input)
}
