import { supabaseService } from '@/lib/supabase/service'
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'

type JsonRecord = Record<string, unknown>
type SiteRef = { companyId: string; customerId: string; siteId: string }

/** Marks a site whose grid owner a person chose at registration (customer_sites.metadata.gridOwnerSource). */
export const GRID_OWNER_CHOSEN_BY_STAFF = 'staff_choice'
export const GRID_OWNER_CHOICE_TASK_TYPE = 'grid_owner_choice_required'
const OPEN_TASK_STATUSES = ['open', 'in_progress', 'blocked']

const CHOICE_REFUSALS: Record<string, string> = {
  grid_owner_not_available: 'Nätägaren är inte aktiv i registret. Välj en annan nätägare.',
  grid_owner_choice_person_required: 'Det framgår inte vem som valde nätägaren. Välj nätägaren igen.',
  grid_area_unknown: 'Nätområdet finns inte i registret. Kontrollera koden eller lämna nätområdet tomt och välj nätägaren igen.',
  grid_area_has_another_owner: 'Nätområdet tillhör en annan nätägare än den som är vald. Välj rätt nätägare.',
  price_area_conflict: 'Nätägarens nätområde ligger i ett annat elområde än det som är angivet. Kontrollera nätägare och elområde.',
}
const CHOICE_NEEDED = 'Systemet kunde inte avgöra vilken nätägare anläggningen har. Välj nätägare på kundkortet, så skickas begäran om anläggnings-ID med kundens fullmakt.'

export type GridOwnerChoiceResult = { ok: true; resolutionId: string; gridAreaCode: string | null; priceArea: string | null; changed: boolean } | { ok: false; code: string; message: string }

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

/**
 * Owner decision: a grid owner chosen by staff counts as verified by staff. Who,
 * when and from where is stored on the site's resolution; the database checks the
 * tenant and that the grid area belongs to the chosen owner.
 */
export async function confirmSiteGridOwnerChoice(input: SiteRef & {
  gridOwnerId: string
  gridAreaCode?: string | null
  priceArea?: string | null
  actorUserId: string | null
  source: string
  chosenAt?: string | null
}): Promise<GridOwnerChoiceResult> {
  const { data, error } = await supabaseService.rpc('gridex_confirm_site_grid_owner_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_site_id: input.siteId, p_grid_owner_id: input.gridOwnerId,
    p_grid_area_code: clean(input.gridAreaCode), p_price_area: clean(input.priceArea), p_actor_user_id: clean(input.actorUserId),
    p_source: input.source, p_chosen_at: clean(input.chosenAt),
  })
  if (error) throw error
  const row = record(data)
  if (row.ok !== true) {
    const code = clean(row.code) ?? 'grid_owner_choice_refused'
    return { ok: false, code, message: CHOICE_REFUSALS[code] ?? CHOICE_NEEDED }
  }
  const changed = row.alreadyChosen !== true
  const resolutionId = String(row.resolutionId)
  if (changed) {
    await emitCustomerOperationEvent({
      companyId: input.companyId, customerId: input.customerId, actorUserId: input.actorUserId, customerSiteId: input.siteId,
      eventType: 'facility.grid_owner_chosen_by_staff',
      title: 'Nätägare vald av personalen',
      message: 'Nätägaren är vald av personalen och används för frågor om anläggningen.',
      payload: { grid_owner_id: input.gridOwnerId, grid_area_code: row.gridAreaCode ?? null, price_area: row.priceArea ?? null, resolution_id: resolutionId, source: input.source },
      idempotencyKey: `facility.grid-owner-chosen:${resolutionId}`,
    })
  }
  await closeGridOwnerChoiceTask(input)
  await giveMeteringPointsTheChosenOwner(input, clean(row.priceArea))
  await resumeSwitchJobHeldForGridOwner(input)
  return { ok: true, resolutionId, gridAreaCode: clean(row.gridAreaCode), priceArea: clean(row.priceArea), changed }
}

/** True only when the grid owner now on the site is the one staff chose. */
export async function siteGridOwnerChosenByStaff(input: SiteRef): Promise<boolean> {
  const { data, error } = await supabaseService.rpc('gridex_site_grid_owner_chosen_by_staff_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_site_id: input.siteId,
  })
  if (error) throw error
  return data === true
}

/**
 * The registration stores which grid owner staff chose. The choice is recorded the
 * first time the site is prepared, before any lookup can replace it. An owner
 * without this mark (an older row or a system guess) is never treated as chosen.
 */
export async function recordRegisteredGridOwnerChoice(input: SiteRef): Promise<GridOwnerChoiceResult | null> {
  const { data, error } = await tenantSelect(input.companyId, 'customer_sites', 'grid_owner_id,grid_area_code,price_area_code,resolution_id,metadata,created_by,created_at')
    .eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
  if (error) throw error
  const site = record(data)
  const gridOwnerId = clean(site.grid_owner_id)
  if (!gridOwnerId || clean(site.resolution_id) || clean(record(site.metadata).gridOwnerSource) !== GRID_OWNER_CHOSEN_BY_STAFF) return null
  return confirmSiteGridOwnerChoice({
    ...input, gridOwnerId, gridAreaCode: clean(site.grid_area_code), priceArea: clean(site.price_area_code),
    actorUserId: clean(site.created_by), source: 'admin_customer_intake', chosenAt: clean(site.created_at),
  })
}

/**
 * Completes the grid area of a choice made without one. Returns false when the
 * site's owner is not a staff choice; the caller then stores its own result.
 */
export async function completeStaffChosenGridOwner(input: SiteRef & { gridOwnerId: string; gridAreaCode: string | null; priceArea: string | null }): Promise<boolean> {
  if (!await siteGridOwnerChosenByStaff(input)) return false
  if (!input.gridAreaCode) return true
  const site = await tenantSelect(input.companyId, 'customer_sites', 'resolution_id').eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
  if (site.error) throw site.error
  const resolution = await tenantSelect(input.companyId, 'customer_site_resolution', 'grid_owner_id,verified_by,resolved_at,source_claims')
    .eq('customer_site_id', input.siteId).eq('id', String(record(site.data).resolution_id)).maybeSingle()
  if (resolution.error) throw resolution.error
  const choice = record(resolution.data)
  if (clean(choice.grid_owner_id) !== input.gridOwnerId) return true
  await confirmSiteGridOwnerChoice({
    ...input, actorUserId: clean(choice.verified_by), chosenAt: clean(choice.resolved_at), source: clean(record(choice.source_claims).source) ?? 'admin_customer_intake',
  })
  return true
}

/** The grid owner is unclear: staff get one task that says what to choose. Nothing is sent meanwhile. */
export async function ensureGridOwnerChoiceTask(input: SiteRef & { reason?: string | null; actorUserId?: string | null }): Promise<void> {
  const open = await tenantSelect(input.companyId, 'customer_operation_tasks', 'id').eq('customer_id', input.customerId).eq('site_id', input.siteId)
    .eq('task_type', GRID_OWNER_CHOICE_TASK_TYPE).in('status', OPEN_TASK_STATUSES).limit(1)
  if (open.error) throw open.error
  if (open.data?.length) return
  const { error } = await tenantInsert(input.companyId, 'customer_operation_tasks', {
    customer_id: input.customerId, site_id: input.siteId, task_type: GRID_OWNER_CHOICE_TASK_TYPE, status: 'open', priority: 'high',
    title: 'Välj nätägare för anläggningen', description: input.reason ?? CHOICE_NEEDED,
    metadata: { source: 'facility_information_request', actionUrl: `/admin/customers/${input.customerId}?tab=sites` },
    created_by: clean(input.actorUserId), updated_by: clean(input.actorUserId),
  })
  if (error) throw error
}

/** A metering point registered before the choice has no grid owner. One that already has an owner is left as it is. */
async function giveMeteringPointsTheChosenOwner(input: SiteRef & { gridOwnerId: string }, priceArea: string | null): Promise<void> {
  const { error } = await tenantUpdate(input.companyId, 'metering_points', { grid_owner_id: input.gridOwnerId, ...(priceArea ? { price_area_code: priceArea } : {}), updated_at: new Date().toISOString() })
    .eq('customer_id', input.customerId).eq('site_id', input.siteId).is('grid_owner_id', null)
  if (error) throw error
}

/** The switch job that stopped only because the grid owner was missing runs again; it checks everything anew. */
async function resumeSwitchJobHeldForGridOwner(input: SiteRef): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(input.companyId, 'customer_operation_jobs', { status: 'queued', attempts: 0, run_after: now, completed_at: null, updated_at: now })
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('job_type', 'start_supplier_switch').eq('status', 'needs_review')
    .eq('result->>redirect', 'manual_facility_information_request').eq('result->>intake_state', 'needs_grid_owner_resolution')
  if (error) throw error
}

async function closeGridOwnerChoiceTask(input: SiteRef & { actorUserId: string | null }): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(input.companyId, 'customer_operation_tasks', { status: 'done', resolved_at: now, updated_at: now, updated_by: clean(input.actorUserId) })
    .eq('customer_id', input.customerId).eq('site_id', input.siteId).eq('task_type', GRID_OWNER_CHOICE_TASK_TYPE).in('status', OPEN_TASK_STATUSES)
  if (error) throw error
}
