import 'server-only'
import { z } from 'zod'
import { readAdminNames } from '@/lib/admin/adminNames'
import { unattributedDb, type TenantScopedDb } from '@/lib/supabase/tenantDb'
import { digest } from './registryFileReview'

const committed = z.object({
  id:z.uuid(),actor_user_id:z.uuid(),
  created_at:z.string().refine(value=>Number.isFinite(Date.parse(value))),
  metadata:z.object({sourceSha256:digest}),
})
type Query = ReturnType<ReturnType<ReturnType<TenantScopedDb['unscoped']>['from']>['select']>
export type CommittedChanges = {receipt:string; savedAt:string; savedBy:string}

// The database writes this receipt in the same transaction as the registry changes.
// The original file decides, because the registry is shared by all companies.
export async function readCommittedChanges(sourceSha256:string,companyId:string|null):Promise<CommittedChanges|null> {
  // Limited to rows without a company.
  const receipts=unattributedDb().from('audit_logs').select('id,actor_user_id,created_at,metadata') as Query
  const {data,error}=await receipts.eq('entity_type','platform_actor_import_run')
    .eq('action','registry_electricity_source_committed').eq('metadata->>sourceSha256',digest.parse(sourceSha256))
    .order('created_at',{ascending:false}).limit(1).maybeSingle()
  if (error) throw Error('registry_commit_receipt_read_failed')
  if (!data) return null
  const saved=committed.parse(data)
  if (saved.metadata.sourceSha256!==sourceSha256) throw Error('registry_commit_receipt_mismatch')
  // A missing name must never hide that the changes were saved.
  const name=await readAdminNames([saved.actor_user_id],companyId)
  return {receipt:saved.id,savedAt:saved.created_at,savedBy:name(saved.actor_user_id)}
}
