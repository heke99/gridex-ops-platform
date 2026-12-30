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
