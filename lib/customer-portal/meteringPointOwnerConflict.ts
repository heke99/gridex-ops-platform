// The operator task tenantSync.ts opens when a stated metering point is held by another customer of the company.
import { createHash } from 'node:crypto'
import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type JsonRecord = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

const METERING_POINT_OWNER_CONFLICT_TASK = 'metering_point_owner_conflict'
type ScopedQuery = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/** Same rule as gridex_normalize_metering_point_id (the uniqueness key per company). */
function normalizedMeteringPointId(value: string): string | null {
  return value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || null
}

/** One task per company, claiming customer, held point and current holder. The deterministic
 * primary key makes concurrent syncs create a single task without a new constraint. A closed
 * task stays closed for the same holder; a new holder of the point is a new conflict. */
export function meteringPointOwnerConflictTaskId(companyId: string, customerId: string, pointId: string, holderCustomerId: string): string {
  const hex = createHash('sha256')
    .update(`gridex:metering-point-owner-conflict:v2:${companyId}:${customerId}:${pointId}:${holderCustomerId}`)
    .digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** metering_points has one row per company and point, and a supply period needs the point's
 * customer. A point another customer of the company holds therefore needs a verified move or
 * supplier change before it can be linked: it becomes one operator task, never a silent drop.
 * Time-bound customers per metering point belong to step 9 of the Ediel correction plan.
 * Returns false when the unique violation is not another customer's point. */
export async function openMeteringPointOwnerConflictTask(input: {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId: string
  apiClientId: string
}): Promise<boolean> {
  const normalized = normalizedMeteringPointId(input.meteringPointId)
  if (!normalized) return false
  const db = tenantDb(input.companyId)
  const holder = await (db.from('metering_points').select('id,customer_id,customer_site_id,site_id') as ScopedQuery)
    .eq('normalized_metering_point_id', normalized)
    .limit(1)
    .maybeSingle()
  if (holder.error) throw holder.error
  const point = holder.data as JsonRecord | null
  const holderCustomerId = clean(point?.customer_id)
  if (!point?.id || !holderCustomerId || holderCustomerId === input.customerId) return false

  const task = await (db.from('customer_operation_tasks').upsert({
    id: meteringPointOwnerConflictTaskId(input.companyId, input.customerId, String(point.id), holderCustomerId),
    customer_id: input.customerId,
    site_id: input.siteId,
    task_type: METERING_POINT_OWNER_CONFLICT_TASK,
    status: 'open',
    priority: 'high',
    title: 'Mätpunkten finns redan hos annan kund i bolaget',
    description: `Verifiera anspråket. Mätpunkten ${input.meteringPointId} finns redan hos annan kund i bolaget; vid bekräftat byte eller flytt måste mätpunkten föras över till den här kunden innan leveransen kan starta.`,
    metadata: {
      source: 'tenant_api',
      api_client_id: input.apiClientId,
      reason: 'metering_point_owned_by_other_customer',
      metering_point_external_id: input.meteringPointId,
      existing_metering_point_id: point.id,
      existing_customer_id: holderCustomerId,
      existing_site_id: clean(point.customer_site_id) ?? clean(point.site_id),
    },
  }, { onConflict: 'id', ignoreDuplicates: true }) as PromiseLike<{ error: unknown }>)
  if (task.error) throw task.error
  return true
}
