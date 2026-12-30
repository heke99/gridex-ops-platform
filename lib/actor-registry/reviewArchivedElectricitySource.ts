import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { digest } from './registryFileReview'
import { archiveReview, maxReviewBytes, readFileDecision, readReview, type ArchivedReview } from './registryReviewArchive'

const sourceReceipt = z.object({
  sourceBase64:z.string().min(1).max(23_000_000),
  sourceSha256:digest,
})

// Same lower bound as ediel_approve_registry_preview_v1. The withdrawn June
// source remains readable as history but must never become a new proposal.
const earliestSource = Date.parse('2026-12-27T15:52:55Z')

function checkTime(item: ArchivedReview) {
  if (Date.parse(item.generatedAt) < earliestSource || Date.parse(item.receivedAt) > Date.now()) {
    throw Error('registry_review_invalid_date')
  }
}

async function originalBytes(userId:string, item:ArchivedReview) {
  const { data, error } = await supabaseService.rpc('ediel_registry_review_source_v1', {
    p_actor_user_id:userId, p_preview_id:item.previewId,
  })
  if (error) throw Error('registry_review_source_unavailable')
  const result = sourceReceipt.safeParse(data)
  if (!result.success) throw Error('registry_review_source_changed')
  const encoded = result.data.sourceBase64.replace(/[\r\n]/g,'')
  const bytes = Buffer.from(encoded,'base64')
  if (!bytes.length || bytes.length > maxReviewBytes || bytes.toString('base64') !== encoded ||
      result.data.sourceSha256 !== item.sourceSha256 ||
      createHash('sha256').update(bytes).digest('hex') !== item.sourceSha256) {
    throw Error('registry_review_source_changed')
  }
  return bytes
}

// The caller supplies the authenticated server identity, never an id from a
// form. Each RPC checks live superadmin rights and reads only that user's copy.
// The returned id is for display only. Approval and publication are separate.
export async function reviewArchivedElectricitySource(userId:string, previewId:string):Promise<string> {
  const { item, drift } = await readReview(userId,previewId)
  checkTime(item)
  if (item.reviewPlan.publication) {
    if (drift) throw Error('registry_review_snapshot_changed')
    await originalBytes(userId,item)
    return item.previewId
  }
  if (await readFileDecision(userId,item)) throw Error('registry_legacy_file_decision_requires_review')

  const bytes = await originalBytes(userId,item)
  // The archive RPC parses Header/@GeneratedAt again from these exact bytes.
  // Both receipts come from the same UTC reader. Keep microsecond precision.
  const nextId = await archiveReview(userId,bytes)
  const next = await readReview(userId,nextId)
  checkTime(next.item)
  if (next.item.sourceSha256 !== item.sourceSha256 || next.item.generatedAt !== item.generatedAt) {
    throw Error('registry_review_source_changed')
  }
  if (next.drift) throw Error('registry_review_snapshot_changed')
  if (nextId === item.previewId || !next.item.reviewPlan.publication) {
    throw Error('registry_publication_evidence_required')
  }
  // A concurrent legacy click may have committed between the RPCs. The
  // unique decision per source in SQL still guards every later approval.
  if (await readFileDecision(userId,item)) throw Error('registry_legacy_file_decision_requires_review')
  return nextId
}
