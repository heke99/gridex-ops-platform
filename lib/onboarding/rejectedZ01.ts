import { supabaseService } from '@/lib/supabase/service'

// A Z01 the grid company refused with a negative APERAK is corrected and sent again only
// by a person. The refused request is never reused: the corrected one is a new request.
export const REJECTED_Z01_REASON = 'Nätföretaget avvisade Z01 med negativt APERAK.'
export const REJECTED_Z01_NEXT_ACTION = 'Kontakta kunden, rätta uppgifterna och sänd en ny Z01.'

type RejectableRequest = { status?: string | null; verified_payload?: unknown }

/** Also true for a refused request that a person has closed since. */
export function isRejectedZ01Request(request: RejectableRequest | null | undefined): boolean {
  if (request?.status === 'negative_aperak') return true
  const payload = request?.verified_payload as { manual_closure?: { previous_status?: unknown } | null } | null | undefined
  return payload?.manual_closure?.previous_status === 'negative_aperak'
}

/** The company's latest Z01 request for the site, when the grid company refused it. */
export async function findLatestRejectedZ01Request(input: {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
}): Promise<{ id: string } | null> {
  const { data, error } = await supabaseService.from('customer_info_requests')
    .select('id,status,metering_point_id,verified_payload,created_at')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('site_id', input.siteId)
    .eq('request_type', 'z01_customer_masterdata')
    .order('created_at', { ascending: false }).limit(20)
  if (error) throw error
  const rows = (data ?? []) as Array<RejectableRequest & { id: string; metering_point_id?: string | null }>
  const latest = rows.find((row) => !input.meteringPointId || !row.metering_point_id || row.metering_point_id === input.meteringPointId)
  return latest && isRejectedZ01Request(latest) ? { id: latest.id } : null
}
