import { supabaseService } from '@/lib/supabase/service'
import { powerOfAttorneyIsWithinValidity } from '@/lib/customers/poaReadiness'

type LegalPayloadInput = { companyId: string; customerId: string; siteId?: string | null; contractId?: string | null }

type LegalPayload = {
  ok: boolean
  missing: string[]
  powerOfAttorney: Record<string, unknown> | null
  document: Record<string, unknown> | null
  legalAcceptances: Array<Record<string, unknown>>
  contract: Record<string, unknown> | null
}

function isMissingSchema(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? ''
  const message = (error as { message?: string } | null)?.message ?? ''
  return ['42P01', '42703', 'PGRST205', 'PGRST204'].includes(code) || /does not exist|schema cache|column .* does not exist/i.test(message)
}

type QueryResponse = { data: unknown; error: unknown }
type MaybeSingleQuery = { maybeSingle: () => PromiseLike<QueryResponse> }
type ListQuery = PromiseLike<QueryResponse>

async function safeMaybe(query: MaybeSingleQuery): Promise<Record<string, unknown> | null> {
  const { data, error } = await query.maybeSingle()
  if (error) {
    if (isMissingSchema(error)) return null
    throw error
  }
  return (data ?? null) as Record<string, unknown> | null
}

async function safeList(query: ListQuery): Promise<Array<Record<string, unknown>>> {
  const { data, error } = await query
  if (error) {
    if (isMissingSchema(error)) return []
    throw error
  }
  return (data ?? []) as Array<Record<string, unknown>>
}

/**
 * Nätägarens bevispaket: den nyaste signerade fullmakten för kunden som inte är
 * återkallad, ligger inom sin giltighet (svensk kalender) och, när en
 * anläggning anges, gäller exakt den anläggningen. Dokumentet måste höra till
 * den valda fullmakten eller till samma anläggning; ett dokument ensamt räcker
 * inte (steg 9, dataattribution).
 */
export async function prepareLegalPayloadForGridOwner(input: LegalPayloadInput): Promise<LegalPayload> {
  const now = new Date()
  const candidates = await safeList(
    supabaseService
      .from('powers_of_attorney')
      .select('*')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('status', 'signed')
      .is('revoked_at', null)
      .order('accepted_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(20),
  )
  const sameSite = (row: Record<string, unknown>) => {
    if (!input.siteId) return true
    const sites = [row.customer_site_id, row.site_id].filter((value) => typeof value === 'string' && value)
    return sites.length > 0 && sites.every((value) => value === input.siteId)
  }
  const powerOfAttorney = candidates.find((row) =>
    !row.revoked_at && sameSite(row) && powerOfAttorneyIsWithinValidity(row, now)) ?? null

  let document: Record<string, unknown> | null = null
  if (powerOfAttorney) {
    const documents = await safeList(
      supabaseService
        .from('customer_documents')
        .select('*')
        .eq('company_id', input.companyId)
        .eq('customer_id', input.customerId)
        .eq('document_type', 'power_of_attorney')
        .in('status', ['available', 'uploaded', 'signed', 'active'])
        .order('created_at', { ascending: false })
        .limit(50),
    )
    document = documents.find((row) => row.power_of_attorney_id === powerOfAttorney.id && (!input.siteId || !row.customer_site_id || row.customer_site_id === input.siteId))
      ?? documents.find((row) => !row.power_of_attorney_id && Boolean(input.siteId) && row.customer_site_id === input.siteId)
      ?? null
  }

  const legalAcceptances = await safeList(
    supabaseService
      .from('customer_legal_acceptances')
      .select('id,legal_bundle_version_document_id,legal_module_key,legal_document_version,legal_document_sha256,legal_text_version_id,accepted_at,created_at,metadata')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .order('accepted_at', { ascending: false })
      .limit(50),
  )

  let contractQuery = supabaseService
    .from('customer_contracts')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .order('created_at', { ascending: false })
  if (input.contractId) contractQuery = contractQuery.eq('id', input.contractId)
  const contract = await safeMaybe(contractQuery.limit(1))

  const missing: string[] = []
  if (!powerOfAttorney) missing.push('fullmakt')
  if (legalAcceptances.length === 0) missing.push('juridiska godkännanden')

  return { ok: missing.length === 0, missing, powerOfAttorney, document, legalAcceptances, contract }
}
