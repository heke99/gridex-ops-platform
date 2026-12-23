import 'server-only'

import { createHash } from 'node:crypto'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { downloadAndVerifyCustomerContractDocument, type CustomerContractDocumentRow } from './documents'

// QB23 (avtalsmallar-plan avsnitt 7): the one reader of a signed contract's
// archived PDF for a copy to the customer (staff resend, the copy after an
// uploaded signed PDF and the portal download). The contract is read in its own
// company (and, when given, for the given customers only); the archive row must
// carry the hash the contract is bound to (customer_contracts.document_sha256);
// the bytes are downloaded through the archive owner (company-owned object,
// retention check, sha256 against the row) and hashed once more against both.
// Ended, terminated and cancelled contracts are read like any other: the
// archive outlives the contract.

export type SignedContractArchiveErrorCode = 'contract_not_found' | 'archive_missing' | 'hash_mismatch' | 'archive_unavailable'

export const SIGNED_CONTRACT_ARCHIVE_MESSAGES: Record<SignedContractArchiveErrorCode, string> = {
  contract_not_found: 'Avtalet hittades inte för kunden i det här bolaget.',
  archive_missing: 'Arkiverad signerad avtals-PDF saknas för avtalet. Ingen kopia har skickats.',
  hash_mismatch: 'Den arkiverade avtals-PDF:en stämmer inte med avtalets kontrollsumma. Ingen kopia har skickats. Kontakta support så att arkivet kan kontrolleras.',
  archive_unavailable: 'Den arkiverade avtals-PDF:en kunde inte läsas just nu. Ingen kopia har skickats. Försök igen om en stund.',
}

export class SignedContractArchiveError extends Error {
  constructor(readonly code: SignedContractArchiveErrorCode, options?: { cause?: unknown }) {
    super(SIGNED_CONTRACT_ARCHIVE_MESSAGES[code], options)
    this.name = 'SignedContractArchiveError'
  }
}

export type SignedContractArchiveContract = {
  id: string
  company_id: string
  customer_id: string
  contract_number: string | null
  customer_number: string | null
  contract_name: string | null
  status: string
  signed_at: string | null
  document_sha256: string | null
  signature_snapshot: Record<string, unknown> | null
  /** The locked legal version of the contract; null when it has none. */
  legal_bundle_version_id: string | null
}

export type VerifiedSignedContractArchive = {
  contract: SignedContractArchiveContract
  document: CustomerContractDocumentRow
  bytes: Buffer
  sha256: string
}

const CONTRACT_COLUMNS = 'id,company_id,customer_id,contract_number,customer_number,contract_name,status,signed_at,document_sha256,signature_snapshot,legal_bundle_version_id'
const SHA256 = /^[a-f0-9]{64}$/

/** The contract's bound hash, or null when the contract binds no archive. */
export function boundDocumentSha256(contract: Pick<SignedContractArchiveContract, 'document_sha256'>): string | null {
  const value = contract.document_sha256?.trim().toLowerCase() ?? ''
  return SHA256.test(value) ? value : null
}

export async function readSignedContractForCopy(input: {
  companyId: string
  contractId: string
  customerIds?: readonly string[]
}): Promise<SignedContractArchiveContract> {
  if (!isUuid(input.companyId) || !isUuid(input.contractId)) throw new SignedContractArchiveError('contract_not_found')
  if (input.customerIds && !input.customerIds.some((id) => isUuid(id))) throw new SignedContractArchiveError('contract_not_found')
  let query = tenantSelect(input.companyId, 'customer_contracts', CONTRACT_COLUMNS).eq('id', input.contractId)
  if (input.customerIds) query = query.in('customer_id', input.customerIds.filter((id) => isUuid(id)))
  const { data, error } = await query.limit(1).maybeSingle()
  if (error) throw new SignedContractArchiveError('archive_unavailable', { cause: error })
  const contract = data as SignedContractArchiveContract | null
  if (!contract || contract.company_id !== input.companyId || contract.id !== input.contractId) {
    throw new SignedContractArchiveError('contract_not_found')
  }
  if (input.customerIds && !input.customerIds.includes(contract.customer_id)) throw new SignedContractArchiveError('contract_not_found')
  return contract
}

export async function readVerifiedSignedContractArchive(input: {
  companyId: string
  contractId: string
  customerIds?: readonly string[]
}): Promise<VerifiedSignedContractArchive> {
  const contract = await readSignedContractForCopy(input)
  const bound = boundDocumentSha256(contract)
  if (!bound) throw new SignedContractArchiveError('archive_missing')

  const { data, error } = await tenantSelect(input.companyId, 'customer_contract_documents', '*')
    .eq('customer_contract_id', contract.id)
    .eq('document_type', 'signed_contract_pdf')
    .limit(20)
  if (error) throw new SignedContractArchiveError('archive_unavailable', { cause: error })
  const rows = ((data ?? []) as CustomerContractDocumentRow[])
    .filter((row) => row.company_id === input.companyId && row.customer_contract_id === contract.id)
  const document = rows.find((row) => row.document_sha256?.toLowerCase() === bound)
  // An archive row exists but binds other bytes than the contract: an integrity fault, not a gap.
  if (!document) throw new SignedContractArchiveError(rows.length ? 'hash_mismatch' : 'archive_missing')
  if (!document.storage_path) throw new SignedContractArchiveError('archive_missing')

  let bytes: Buffer
  try {
    bytes = await downloadAndVerifyCustomerContractDocument(document)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'customer_contract_document_hash_mismatch') throw new SignedContractArchiveError('hash_mismatch', { cause: error })
    // The row names an object that is gone: the archive is missing, not briefly unavailable.
    if (message === 'customer_contract_document_storage_path_missing' || /not.?found/i.test(message)) {
      throw new SignedContractArchiveError('archive_missing', { cause: error })
    }
    throw new SignedContractArchiveError('archive_unavailable', { cause: error })
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== bound || sha256 !== document.document_sha256.toLowerCase()) throw new SignedContractArchiveError('hash_mismatch')
  return { contract, document, bytes, sha256 }
}

/** A filename that is safe in a header and an attachment: avtal-<number>.pdf. */
export function signedContractFilename(contract: Pick<SignedContractArchiveContract, 'contract_number'>): string {
  const base = (contract.contract_number?.trim() ?? '').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return `avtal-${base || 'signerat'}.pdf`
}
