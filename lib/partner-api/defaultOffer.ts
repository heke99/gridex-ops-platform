import { supabaseService } from '@/lib/supabase/service'

const MAX_REFERENCE_READS = 20

/**
 * The default is implicit only when one distinct eligible reference exists.
 * Excluding prior raw values in SQL skips any number of duplicate view rows.
 */
export async function readDefaultPartnerOfferReferences(
  companyId: string,
  customerType: 'private' | 'business',
): Promise<string[]> {
  const rawReferences = new Set<string>()
  const references = new Set<string>()
  for (let read = 0; read < MAX_REFERENCE_READS; read += 1) {
    // query-loop-budget: bounded-default-offer-references max=20
    let query = supabaseService
      .from('canonical_public_contract_diagnostics_v')
      .select('offer_reference')
      .eq('company_id', companyId)
      .eq('channel', 'api')
      .eq('visible', true)
      .in('customer_type', [customerType, 'both'])
      .not('offer_reference', 'is', null)
      .order('offer_reference', { ascending: true })
      .limit(1)
    for (const previous of rawReferences) query = query.neq('offer_reference', previous)

    const { data, error } = await query
    if (error) throw error
    if (!Array.isArray(data) || data.length > 1) throw new Error('Unable to verify the default API offer selection.')
    if (data.length === 0) return [...references]

    const rawReference = data[0]?.offer_reference
    if (typeof rawReference !== 'string' || rawReferences.has(rawReference)) {
      throw new Error('Unable to verify the default API offer selection.')
    }
    rawReferences.add(rawReference)
    const reference = rawReference.trim()
    if (reference) references.add(reference)
    if (references.size === 2) return [...references]
  }
  throw new Error('Unable to verify the default API offer within the read budget.')
}
