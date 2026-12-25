import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { CUSTOMER_CONTRACT_DOCUMENT_BUCKET, signedContractPath } from './documents'

const originalBucket = 'customer-documents'
const uuid = z.string().uuid()
const observation = z.object({
  companyId: uuid, customerId: uuid, contractId: uuid, documentId: uuid, sourceId: uuid,
  sourcePath: z.string(), archivePath: z.string(), sourceObject: uuid, archiveObject: uuid.nullable(),
  sourceUpdated: z.string().nullable(), archiveUpdated: z.string().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), byteLength: z.number().int().min(1).max(2097152),
  bound: z.boolean().optional(),
})
type Observation = z.infer<typeof observation>
type Scope = { companyId: string; customerId: string; contractId: string; actorUserId: string }

async function observe(scope: Scope, verified?: Observation) {
  const { data, error } = await supabaseService.rpc('gridex_imported_contract_pdf_v1', {
    p_company_id: scope.companyId, p_customer_id: scope.customerId,
    p_contract_id: scope.contractId, p_actor_user_id: scope.actorUserId, p_verified: verified ?? null,
  })
  if (error) throw error
  const row = observation.parse(data)
  if (row.companyId !== scope.companyId || row.customerId !== scope.customerId || row.contractId !== scope.contractId
    || normalizedStorageObjectName(row.sourcePath) !== row.sourcePath
    || !(row.sourcePath.startsWith(row.customerId + '/') ||
      row.sourcePath.startsWith('companies/' + row.companyId + '/customers/' + row.customerId + '/complete_agreement/'))
    || row.archivePath !== signedContractPath({ companyId: row.companyId, customerContractId: row.contractId, documentSha256: row.sha256 })) {
    throw Error('imported_pdf_identity_mismatch')
  }
  return row
}

async function read(bucket: string, path: string, row: Observation) {
  const { data, error } = await supabaseService.storage.from(bucket).download(path, {}, { cache: 'no-store' })
  if (error || !data) throw error ?? Error('imported_pdf_read_required')
  if (data.size !== row.byteLength) throw Error('imported_pdf_size_mismatch')
  const bytes = Buffer.from(await data.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw Error('imported_pdf_hash_mismatch')
  return bytes
}

// The signed document may predate this feature. Only a fresh comparison of
// both stored files can create a proof, even after an interrupted request.
export async function archiveImportedContractPdf(scope: Scope) {
  const initial = await observe(scope)
  const original = await read(originalBucket, initial.sourcePath, initial)
  let current = initial
  if (!initial.archiveObject) {
    const { error } = await supabaseService.storage.from(CUSTOMER_CONTRACT_DOCUMENT_BUCKET)
      .upload(initial.archivePath, original, { contentType: 'application/pdf', upsert: false })
    if (error && String(error.statusCode) !== '409') throw error
    current = await observe(scope)
    if (!current.archiveObject || current.sourceObject !== initial.sourceObject
      || current.sourceUpdated !== initial.sourceUpdated || current.sourceId !== initial.sourceId
      || current.documentId !== initial.documentId || current.sourcePath !== initial.sourcePath
      || current.archivePath !== initial.archivePath) throw Error('imported_pdf_object_changed')
  }
  const copy = await read(CUSTOMER_CONTRACT_DOCUMENT_BUCKET, current.archivePath, current)
  if (!original.equals(copy)) throw Error('imported_pdf_bytes_mismatch')
  const result = await observe(scope, current)
  if (!result.bound || result.documentId !== current.documentId) throw Error('imported_pdf_not_bound')
}
