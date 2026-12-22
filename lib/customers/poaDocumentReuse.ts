import { tenantSelect } from '@/lib/supabase/tenantQuery'

const ENDED = ['revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected']

/**
 * A signed fullmakt may cover several of the customer's facilities. Told before anything is saved:
 * the document has ended, or it is already registered for the whole customer. The database decides.
 */
export async function poaDocumentReuseProblem(input: { companyId: string; customerId: string; sha256: string }): Promise<string | null> {
  const { data, error } = await tenantSelect(input.companyId, 'powers_of_attorney', 'status,revoked_at,customer_site_id,site_id')
    .eq('customer_id', input.customerId).eq('document_hash', input.sha256)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<{ status?: string | null; revoked_at?: string | null; customer_site_id?: string | null; site_id?: string | null }>
  if (rows.some((row) => row.revoked_at || ENDED.includes(String(row.status ?? '').trim().toLowerCase()))) return 'Fullmakten har upphört och kan inte användas igen. Hämta in en ny fullmakt från kunden.'
  if (rows.some((row) => !row.customer_site_id && !row.site_id)) return 'Fullmakten är redan registrerad för kundens alla anläggningar. Registrera utan att ladda upp den igen.'
  return null
}
