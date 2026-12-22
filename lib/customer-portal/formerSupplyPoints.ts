import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
type Handover = { metering_point_id: string; previous_customer_id: string; previous_site_id: string | null; previous_status: string | null
  previous_details: Row | null; effective_date: string; created_at: string }

const MISSING_SCHEMA = new Set(['42P01', '42703', 'PGRST204', 'PGRST205'])

function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}

/** A customer whose facility has been taken over keeps seeing the ID of the own facility. */
export function withOwnFacilityId<T extends { facility_id: string | null; former_facility_id?: string | null }>(row: T): T {
  const { former_facility_id: former, ...site } = row
  return (site.facility_id || !former ? site : { ...site, facility_id: former, former_facility_id: former }) as T
}

/** Sites that a later customer has taken over: only these can have a point that has moved. */
export function takenOverSiteIds(sites: Array<{ id?: unknown; former_facility_id?: unknown }>): string[] {
  return sites.flatMap((site) => typeof site.id === 'string' && site.former_facility_id ? [site.id] : [])
}

/**
 * The metering points a customer still has a supply on although the point is
 * already registered on the customer who takes over the facility. The point
 * moves when the end is confirmed, so that the next switch can be reported; the
 * former customer keeps it until the day before the handover takes effect.
 *
 * Returned as the former customer's own rows: own facility, status and period.
 * Nothing that belongs to the new customer is included.
 */
export async function listFormerSupplyPoints<T extends Row = Row>(input: {
  companyId: string; customerIds: string[]; siteIds: string[]; columns: string; now?: Date
}): Promise<T[]> {
  if (!input.customerIds.length || !input.siteIds.length) return []
  const handovers = await tenantSelect(input.companyId, 'metering_point_handovers',
    'metering_point_id,previous_customer_id,previous_site_id,previous_status,previous_details,effective_date,created_at')
    .in('previous_customer_id', input.customerIds).in('previous_site_id', input.siteIds)
    .gt('effective_date', currentStockholmCalendarDate(input.now ?? new Date()))
    .order('created_at', { ascending: false }).limit(500)
  if (handovers.error) {
    if (MISSING_SCHEMA.has(String(handovers.error.code ?? ''))) return []
    throw handovers.error
  }
  const latest = new Map<string, Handover>()
  for (const row of (handovers.data ?? []) as unknown as Handover[]) if (!latest.has(row.metering_point_id)) latest.set(row.metering_point_id, row)
  if (!latest.size) return []

  const points = await tenantSelect(input.companyId, 'metering_points', input.columns).in('id', [...latest.keys()]).limit(latest.size)
  if (points.error) throw points.error
  return ((points.data ?? []) as unknown as Row[]).flatMap((point) => {
    const handover = latest.get(String(point.id))
    // Handed back to the same customer: it is among the customer's ordinary points again.
    if (!handover || point.customer_id === handover.previous_customer_id) return []
    const own: Row = { ...point, customer_id: handover.previous_customer_id, site_id: handover.previous_site_id, status: handover.previous_status }
    if ('customer_site_id' in point) own.customer_site_id = handover.previous_site_id
    if ('start_date' in point) own.start_date = handover.previous_details?.start_date ?? null
    if ('end_date' in point) own.end_date = dayBefore(handover.effective_date)
    if ('onboarding_status' in point) own.onboarding_status = null
    return [own as T]
  })
}
