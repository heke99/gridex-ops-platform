import 'server-only'

import { boundDocumentSha256, readVerifiedSignedContractArchive, SignedContractArchiveError, signedContractFilename } from '@/lib/customer-contracts/signedContractArchive'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import type { CustomerPortalContext } from './types'

// QB23 (avtalsmallar-plan avsnitt 7): the signed contract in Mina sidor. Both
// readers are bound to the portal session's company and its customers; the
// download goes through the shared verified archive reader, so the customer
// gets exactly the archived bytes or nothing.

export type PortalSignedContractPdf =
  | { kind: 'ready'; bytes: Buffer; filename: string; sha256: string }
  | { kind: 'not_found' }
  | { kind: 'integrity_failed' }
  | { kind: 'unavailable' }

function ownCustomerIds(context: CustomerPortalContext): string[] {
  return (context.customerIds ?? []).filter((id) => isUuid(id))
}

export async function readPortalSignedContractPdf(context: CustomerPortalContext, contractId: string): Promise<PortalSignedContractPdf> {
  const customerIds = ownCustomerIds(context)
  if (!context.companyId || !isUuid(context.companyId) || !isUuid(contractId) || customerIds.length === 0) return { kind: 'not_found' }
  try {
    const archive = await readVerifiedSignedContractArchive({ companyId: context.companyId, contractId, customerIds })
    return { kind: 'ready', bytes: archive.bytes, filename: signedContractFilename(archive.contract), sha256: archive.sha256 }
  } catch (error) {
    if (!(error instanceof SignedContractArchiveError)) throw error
    if (error.code === 'hash_mismatch') return { kind: 'integrity_failed' }
    if (error.code === 'archive_unavailable') return { kind: 'unavailable' }
    return { kind: 'not_found' }
  }
}

/** Contract ids (of the session's own customers) whose archive row carries the contract's bound hash. */
export async function listPortalSignedContractDocuments(context: CustomerPortalContext, contractIds: readonly string[]): Promise<Set<string>> {
  const customerIds = ownCustomerIds(context)
  const ids = Array.from(new Set(contractIds.filter((id) => isUuid(id))))
  if (!context.companyId || !isUuid(context.companyId) || customerIds.length === 0 || ids.length === 0) return new Set()
  const [contracts, documents] = await Promise.all([
    tenantSelect(context.companyId, 'customer_contracts', 'id,customer_id,document_sha256').in('id', ids).in('customer_id', customerIds),
    tenantSelect(context.companyId, 'customer_contract_documents', 'customer_contract_id,document_sha256,storage_path')
      .in('customer_contract_id', ids).eq('document_type', 'signed_contract_pdf'),
  ])
  if (contracts.error) throw contracts.error
  if (documents.error) throw documents.error
  const bound = new Map<string, string>()
  for (const row of (contracts.data ?? []) as Array<{ id: string; customer_id: string; document_sha256: string | null }>) {
    const digest = boundDocumentSha256(row)
    if (digest && customerIds.includes(row.customer_id)) bound.set(row.id, digest)
  }
  const available = new Set<string>()
  for (const row of (documents.data ?? []) as Array<{ customer_contract_id: string; document_sha256: string | null; storage_path: string | null }>) {
    if (row.storage_path && bound.get(row.customer_contract_id) === row.document_sha256?.toLowerCase()) available.add(row.customer_contract_id)
  }
  return available
}
