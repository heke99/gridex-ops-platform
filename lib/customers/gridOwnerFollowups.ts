import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// Open grid-owner follow-ups of one customer (facility_data_quality_issues, issue type
// needs_grid_owner_followup, migrations 20261222812000 and 20261222840000): a verified
// facility value was overwritten and the grid owner has not confirmed the new one yet.

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const FIELD_LABELS: Record<string, string> = {
  facility_id: 'anläggnings-id',
  meter_point_id: 'mätpunkts-id',
  grid_area_code: 'nätområde',
  price_area_code: 'elområde',
}

export type GridOwnerFollowup = {
  id: string
  siteId: string
  /** The values the grid owner has not confirmed, in plain Swedish. */
  fields: string[]
  /** When the grid owner was asked; null when no request has been started. */
  requestedAt: string | null
  requested: boolean
  createdAt: string | null
}

/** Reads the open follow-ups within companyId for exactly this customer. */
export async function listOpenGridOwnerFollowups(companyId: string, customerId: string): Promise<GridOwnerFollowup[]> {
  const { data, error } = await tenantSelect(companyId, 'facility_data_quality_issues', 'id,customer_site_id,status,metadata,created_at')
    .eq('customer_id', customerId).eq('issue_type', 'needs_grid_owner_followup').eq('source', 'contract_send')
    .in('status', ['open', 'waiting_grid_owner']).order('created_at', { ascending: true }).limit(100)
  if (error) throw error
  return ((data ?? []) as unknown as Row[]).flatMap((row) => {
    const siteId = clean(row.customer_site_id)
    if (!siteId) return []
    const metadata = record(row.metadata)
    const names = [...new Set([...strings(metadata.site_fields), ...strings(metadata.metering_point_fields)])]
    return [{
      id: String(row.id), siteId,
      fields: names.map((name) => FIELD_LABELS[name] ?? 'anläggningsuppgift'),
      requested: clean(metadata.grid_owner_request_id) !== null,
      requestedAt: clean(metadata.grid_owner_requested_at),
      createdAt: clean(row.created_at),
    }]
  })
}
