import 'server-only'

import type { CustomerAuthorizationDocumentRow } from '@/lib/operations/types'
import { supabaseService } from '@/lib/supabase/service'

export type SignedAgreementDocumentInput = {
  companyId: string
  actorUserId: string
  customer_id: string
  site_id: string | null
  metering_point_id: string | null
  customer_contract_id: string
  title: string
  file_name: string | null
  mime_type: string | null
  file_size_bytes: number | null
  storage_bucket: string
  file_path: string
  file_checksum: string
  reference: string | null
  notes: string
  uploaded_at: string
  /** source customer_intake and documentRole signed_agreement: required by the canonical import trigger. */
  metadata: Record<string, unknown>
}

/**
 * Registers the uploaded signed agreement, which signs the contract through the import trigger. The database checks that the
 * named member of staff may register this very contract in this company and that customer, contract, facility and metering
 * point belong together. The membership role is not asked for, so sales and customer service can register agreements.
 */
export async function registerSignedAgreementDocument(input: SignedAgreementDocumentInput): Promise<CustomerAuthorizationDocumentRow> {
  const { companyId, actorUserId, ...document } = input
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_register_signed_agreement_document_v1', {
    p_company_id: companyId, p_actor_user_id: actorUserId, p_document: document,
  })
  if (error) throw error
  if (!data || typeof data !== 'object') throw new Error('signed_agreement_document_not_confirmed')
  return data as CustomerAuthorizationDocumentRow
}
