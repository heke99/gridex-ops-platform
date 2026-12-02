import 'server-only'
import { supabaseService } from '@/lib/supabase/service'

const longDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/**
 * The first billing underlay covers the supply start to the end of that month
 * (lib/billing/underlayIntervals.ts segmentBounds). Returns that period for the
 * earliest live supply period of the portal tenant's own customers, or null.
 */
export async function readPortalFirstInvoicePeriod(
  companyId: string | null,
  customerIds: readonly string[],
): Promise<{ start: string; end: string } | null> {
  if (!companyId || customerIds.length === 0) return null
  const { data, error } = await supabaseService
    .from('customer_supply_periods')
    .select('start_date,status,company_id,customer_id')
    .eq('company_id', companyId)
    .in('customer_id', [...customerIds])
    .in('status', ['active', 'confirmed_by_grid_owner'])
    .order('start_date', { ascending: true })
    .limit(1)
  if (error || !Array.isArray(data)) return null
  const row = data[0] as Record<string, unknown> | undefined
  const start = typeof row?.start_date === 'string' ? row.start_date.slice(0, 10) : null
  if (!row || row.company_id !== companyId || !customerIds.includes(String(row.customer_id))
    || !start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null
  const [year, month] = start.split('-').map(Number)
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return { start: longDate.format(new Date(`${start}T00:00:00Z`)), end: longDate.format(new Date(`${end}T00:00:00Z`)) }
}
