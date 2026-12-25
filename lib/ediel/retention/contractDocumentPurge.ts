import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { SIGNED_AGREEMENT_MAX_BYTES } from '@/lib/customer-contracts/signingMethod'
import { beginCustomerRecordRetention } from './customerRecordClasses'

const uuid = z.string().uuid()
const hash = z.string().regex(/^[a-f0-9]{64}$/)

async function download(bucket: string, path: string) {
  const { data, error } = await supabaseService.storage.from(bucket).download(path)
  if (data && !error) return data
  if (!data && error && ['404', '400'].includes(String(error.statusCode))
    && /not found|does not exist|object not found/i.test(error.message)) return null
  throw error ?? Error('contract_pdf_retention_actual_pre_read_required')
}

/** SQL rechecks the actor, review and exact objects inside each Storage
 * transaction. Only Storage can confirm that the bytes are actually gone. */
export async function purgeRetainedContractDocument(input: { companyId: string; decisionId: string }) {
  uuid.parse(input.companyId)
  uuid.parse(input.decisionId)
  const pending = await beginCustomerRecordRetention(input)
  if (pending.status !== 'storage_purge_pending') return pending
  if (pending.retentionClass !== 'contract_signed_pdf_bytes' || !pending.storagePath) {
    throw Error('contract_pdf_retention_native_storage_target_required')
  }
  const path = pending.storagePath
  if (!path.startsWith(input.companyId + '/') ||
    !new RegExp('^[0-9a-f-]{36}/[0-9a-f-]{36}/signed-contract-' + pending.sourceHash + '\\.pdf$').test(path)) {
    throw Error('contract_pdf_retention_native_path_binding_changed')
  }
  const targets = [{ bucket: 'customer-contract-documents', path, present: false }]
  if (pending.originalStoragePath != null) {
    const source = pending.originalStoragePath
    const companyRoot = 'companies/' + input.companyId + '/customers/'
    const qualified = source.startsWith(companyRoot) &&
      /^[0-9a-f-]{36}\/complete_agreement\/[^/]+$/.test(source.slice(companyRoot.length))
    const legacy = /^[0-9a-f-]{36}\/(?:customer|site-[0-9a-f-]{36})\/complete_agreement\/[^/]+$/.test(source)
    if (normalizedStorageObjectName(source) !== source || !(qualified || legacy)) {
      throw Error('contract_pdf_retention_original_path_binding_changed')
    }
    targets.unshift({ bucket: 'customer-documents', path: source, present: false })
  }

  // Check both files before removing either. A retry may find one already
  // absent, but cannot complete without the matching SQL deletion receipts.
  const maxBytes = pending.originalStoragePath ? SIGNED_AGREEMENT_MAX_BYTES : 2 * 1024 * 1024
  if (pending.byteLength > maxBytes) throw Error('contract_pdf_retention_actual_hash_length_changed')
  for (const target of targets) {
    const before = await download(target.bucket, target.path)
    if (!before) continue
    if (before.size !== pending.byteLength) throw Error('contract_pdf_retention_actual_hash_length_changed')
    const bytes = Buffer.from(await before.arrayBuffer())
    if (bytes.length !== pending.byteLength ||
        createHash('sha256').update(bytes).digest('hex') !== pending.sourceHash) {
      throw Error('contract_pdf_retention_actual_hash_length_changed')
    }
    target.present = true
  }
  const client = await createSupabaseServerClient()
  const auth = await client.auth.getUser()
  if (auth.error || !auth.data.user) throw Error('customer_record_retention_authenticated_actor_required')
  for (const target of targets) {
    if (target.present) {
      const removed = await client.storage.from(target.bucket).remove([target.path])
      if (removed.error) throw removed.error
    }
    if (await download(target.bucket, target.path)) throw Error('contract_pdf_retention_actual_unavailability_readback_required')
  }
  const { data, error } = await client.rpc('ediel_finish_contract_document_retention_v1', {
    p_company_id: input.companyId, p_actor_user_id: auth.data.user.id, p_decision_id: input.decisionId,
  })
  if (error) throw error
  const receipt = z.object({
    status: z.literal('storage_object_absent'), retentionClass: z.literal('contract_signed_pdf_bytes'),
    targetId: uuid, sourceHash: hash, byteLength: z.number().int().positive(), replay: z.boolean(),
  }).parse(data)
  if (receipt.targetId !== pending.targetId || receipt.sourceHash !== pending.sourceHash || receipt.byteLength !== pending.byteLength) {
    throw Error('contract_pdf_retention_actual_receipt_binding_changed')
  }
  return { ...receipt, physicalBytesObservedUnavailable: true as const }
}
