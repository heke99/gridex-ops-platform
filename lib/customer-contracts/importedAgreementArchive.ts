import 'server-only'

import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'

// One path segment: an id can never point outside its own company's folder.
const SEGMENT = /^[A-Za-z0-9-]+$/

export const CONTRACT_ARCHIVE_BUCKET = 'customer-contract-documents'

/** The contract archive's own place for a signed PDF: the same path as an online signature gets. */
export function signedAgreementArchivePath(input: { companyId: string; contractId: string; sha256: string }): string {
  if (!SEGMENT.test(input.companyId) || !SEGMENT.test(input.contractId) || !/^[a-f0-9]{64}$/.test(input.sha256)) {
    throw new Error('signed_agreement_archive_scope_invalid')
  }
  return `${input.companyId}/${input.contractId}/signed-contract-${input.sha256}.pdf`
}

/**
 * Puts an exact copy of an uploaded signed agreement in the contract archive. Call it before the document
 * row is saved: the import binds the contract to this copy, and the supplier switch, the customer's copy
 * and the download all read the archive. The path is the hash, so a retry finds the same bytes.
 */
export async function archiveUploadedSignedAgreement(input: { companyId: string; contractId: string; bytes: Buffer; sha256: string }): Promise<string> {
  const path = signedAgreementArchivePath(input)
  if (createHash('sha256').update(input.bytes).digest('hex') !== input.sha256) throw new Error('signed_agreement_archive_hash_mismatch')
  const bucket = supabaseService.storage.from(CONTRACT_ARCHIVE_BUCKET)
  const upload = await bucket.upload(path, input.bytes, { contentType: 'application/pdf', cacheControl: '31536000', upsert: false })
  if (upload.error) {
    const stored = await bucket.download(path)
    if (stored.error || !stored.data) throw upload.error
    const sha256 = createHash('sha256').update(Buffer.from(await stored.data.arrayBuffer())).digest('hex')
    if (sha256 !== input.sha256) throw new Error('signed_agreement_archive_hash_mismatch')
  }
  return path
}
