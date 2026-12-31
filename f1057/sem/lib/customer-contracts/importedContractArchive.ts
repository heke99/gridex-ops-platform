import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { CUSTOMER_CONTRACT_DOCUMENT_BUCKET, signedContractPath } from './documents'
import { SIGNED_AGREEMENT_MAX_BYTES } from './signingMethod'

const originalBucket = 'customer-documents'
const uuid = z.string().uuid()
const observation = z.object({
  companyId: uuid, customerId: uuid, contractId: uuid, documentId: uuid, sourceId: uuid,
  sourcePath: z.string(), archivePath: z.string(), sourceObject: uuid, archiveObject: uuid.nullable(),
  sourceUpdated: z.string().nullable(), archiveUpdated: z.string().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), byteLength: z.number().int().min(1).max(SIGNED_AGREEMENT_MAX_BYTES),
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

async function download(bucket: string, path: string, row: Observation) {
  const { data, error } = await supabaseService.storage.from(bucket).download(path, {}, { cache: 'no-store' })
  if (error || !data) throw error ?? Error('imported_pdf_read_required')
  if (data.size !== row.byteLength) throw Error('imported_pdf_size_mismatch')
  return data
}

// Keep the original buffer used for upload. Hash and compare the readback
// in chunks, without allocating a second full-size comparison buffer.
async function verifyCopy(row: Observation, original: Buffer) {
  const copy = await download(CUSTOMER_CONTRACT_DOCUMENT_BUCKET, row.archivePath, row)
  const digest = createHash('sha256')
  const chunkSize = 256 * 1024
  let matches = true
  for (let offset = 0; offset < copy.size; offset += chunkSize) {
    const chunk = new Uint8Array(await copy.slice(offset, offset + chunkSize).arrayBuffer())
    digest.update(chunk)
    if (!original.subarray(offset, offset + chunk.length).equals(chunk)) matches = false
  }
  if (digest.digest('hex') !== row.sha256) throw Error('imported_pdf_hash_mismatch')
  if (!matches) throw Error('imported_pdf_bytes_mismatch')
}

// The signed document may predate this feature. Only a fresh comparison of
// both stored files can create a proof, even after an interrupted request.
export async function archiveImportedContractPdf(scope: Scope) {
  const initial = await observe(scope)
  const source = await download(originalBucket, initial.sourcePath, initial)
  const original = Buffer.from(await source.arrayBuffer())
  if (createHash('sha256').update(original).digest('hex') !== initial.sha256) throw Error('imported_pdf_hash_mismatch')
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
  await verifyCopy(current, original)
  const result = await observe(scope, current)
  if (!result.bound || result.documentId !== current.documentId) throw Error('imported_pdf_not_bound')
}
