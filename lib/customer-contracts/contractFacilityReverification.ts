import 'server-only'

import { ensureGridOwnerInformationRequest } from '@/lib/energy/gridOwnerRequests'
import { findValidPowerOfAttorney } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

// Owner decision 2026-12-20 (migration 20261222812000): a confirmed overwrite of a grid-owner
// verified value that the grid owner has not confirmed resets the verification. The database
// opens one follow-up per site (facility_data_quality_issues, needs_grid_owner_followup, the
// existing operator issue kind) in the same transaction, so a reset is never silent. Here the
// grid owner is then asked through the existing facility lookup (the PRODAT Z01 request
// grid_owner_information_requests, request_type facility_lookup, the same call
// z01Prerequisites uses), only when:
//   * the site has a bound grid owner and grid area (the completion requires the request's
//     grid owner to be the site's), and
//   * a valid fullmakt covers the site for grid-owner data (findValidPowerOfAttorney, scope
//     facility_information_lookup: signed, current, bound to this facility or customer-wide).
// ensureGridOwnerInformationRequest is idempotent: it reuses an open facility lookup of the
// site, defers to an open manual request, and the open-request unique index settles races.
// Sending stays with the existing dispatcher and its production-route gates. Otherwise the
// follow-up is the operator task.

export type ReverificationOutcome =
  | {
      status: 'requested'
      requestId: string
      requestStatus: string
      channel: string | null
      followupIssueId: string | null
    }
  | {
      status: 'operator_task'
      reason: 'grid_owner_not_bound' | 'no_valid_power_of_attorney' | 'manual_request_open' | 'request_not_created' | 'request_failed'
      followupIssueId: string | null
    }

type JsonRecord = Record<string, unknown>

type EnsureRequest = typeof ensureGridOwnerInformationRequest
type FindPoa = typeof findValidPowerOfAttorney

export type ReverificationDeps = {
  readSite?: (input: { companyId: string; customerId: string; siteId: string }) => Promise<JsonRecord | null>
  findPoa?: FindPoa
  ensureRequest?: EnsureRequest
  linkFollowup?: (input: { companyId: string; issueId: string; requestId: string; requestStatus: string; actorUserId: string | null }) => Promise<void>
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function readSite(input: { companyId: string; customerId: string; siteId: string }): Promise<JsonRecord | null> {
  const { data, error } = await tenantSelect(input.companyId, 'customer_sites', 'id,customer_id,grid_owner_id,grid_area_code,price_area_code,bidding_zone_code')
    .eq('id', input.siteId)
    .eq('customer_id', input.customerId)
    .maybeSingle()
  if (error) throw error
  return (data as JsonRecord | null) ?? null
}

/** Records the grid-owner request on the site's follow-up (company-bound) and marks it waiting. */
async function linkFollowup(input: { companyId: string; issueId: string; requestId: string; requestStatus: string; actorUserId: string | null }) {
  const { data, error } = await tenantSelect(input.companyId, 'facility_data_quality_issues', 'id,metadata,status')
    .eq('id', input.issueId)
    .eq('issue_type', 'needs_grid_owner_followup')
    .maybeSingle()
  if (error) throw error
  const row = data as { id?: string; metadata?: JsonRecord | null; status?: string } | null
  if (!row?.id || !['open', 'waiting_grid_owner'].includes(String(row.status))) return
  const update = await tenantUpdate(input.companyId, 'facility_data_quality_issues', {
    status: 'waiting_grid_owner',
    metadata: {
      ...(row.metadata ?? {}),
      grid_owner_request_id: input.requestId,
      grid_owner_request_status: input.requestStatus,
      grid_owner_requested_at: new Date().toISOString(),
      grid_owner_requested_by: input.actorUserId,
    },
  })
    .eq('id', row.id)
    .in('status', ['open', 'waiting_grid_owner'])
  if (update.error) throw update.error
}

/**
 * Asks the grid owner to confirm the site's new values after a verification reset. Never
 * throws: the reset and the operator follow-up are already committed by the database.
 */
export async function requestGridOwnerReverification(
  input: { companyId: string; customerId: string; siteId: string; actorUserId: string | null; followupIssueId: string | null },
  deps: ReverificationDeps = {},
): Promise<ReverificationOutcome> {
  const followupIssueId = input.followupIssueId
  try {
    const site = await (deps.readSite ?? readSite)(input)
    const gridOwnerId = clean(site?.grid_owner_id)
    const gridAreaCode = clean(site?.grid_area_code)
    if (!site || !gridOwnerId || !gridAreaCode) {
      return { status: 'operator_task', reason: 'grid_owner_not_bound', followupIssueId }
    }

    const poa = await (deps.findPoa ?? findValidPowerOfAttorney)({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: input.siteId,
      requiredScope: 'facility_information_lookup',
    })
    if (!poa) return { status: 'operator_task', reason: 'no_valid_power_of_attorney', followupIssueId }

    const request = await (deps.ensureRequest ?? ensureGridOwnerInformationRequest)({
      companyId: input.companyId,
      customerId: input.customerId,
      customerSiteId: input.siteId,
      gridOwnerId,
      gridAreaCode,
      priceArea: clean(site.price_area_code) ?? clean(site.bidding_zone_code),
      createdBy: input.actorUserId,
      requestType: 'facility_lookup',
    })
    if (!request.requestId) {
      return {
        status: 'operator_task',
        reason: request.warnings?.includes('manual_request_in_progress') ? 'manual_request_open' : 'request_not_created',
        followupIssueId,
      }
    }
    if (followupIssueId) {
      await (deps.linkFollowup ?? linkFollowup)({
        companyId: input.companyId,
        issueId: followupIssueId,
        requestId: request.requestId,
        requestStatus: request.status,
        actorUserId: input.actorUserId,
      })
    }
    return { status: 'requested', requestId: request.requestId, requestStatus: request.status, channel: request.channel ?? null, followupIssueId }
  } catch (error) {
    console.error('[contracts] grid-owner reverification request failed', {
      companyId: input.companyId, siteId: input.siteId, error: error instanceof Error ? error.message : String(error),
    })
    return { status: 'operator_task', reason: 'request_failed', followupIssueId }
  }
}

export type OutstandingFollowupDeps = {
  readFollowups?: (input: { companyId: string; customerId: string; siteId: string }) => Promise<JsonRecord[]>
  request?: typeof requestGridOwnerReverification
}

async function readFollowups(input: { companyId: string; customerId: string; siteId: string }): Promise<JsonRecord[]> {
  const { data, error } = await tenantSelect(input.companyId, 'facility_data_quality_issues', 'id,status,metadata')
    .eq('customer_id', input.customerId)
    .eq('customer_site_id', input.siteId)
    .eq('issue_type', 'needs_grid_owner_followup')
    .eq('source', 'contract_send')
    .in('status', ['open', 'waiting_grid_owner'])
    .order('created_at', { ascending: true })
    .limit(10)
  if (error) throw error
  return (data ?? []) as unknown as JsonRecord[]
}

/**
 * A fullmakt that covers facility information has arrived: asks the grid owner for each open
 * follow-up of the site that was never asked about (the fullmakt was missing at the reset).
 * A follow-up that already names its request is left alone. Never throws; returns the
 * requests that were started or reused.
 */
export async function startOutstandingGridOwnerFollowups(
  input: { companyId: string; customerId: string; siteId: string; actorUserId: string | null },
  deps: OutstandingFollowupDeps = {},
): Promise<string[]> {
  try {
    const requestIds: string[] = []
    for (const row of await (deps.readFollowups ?? readFollowups)(input)) {
      const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? row.metadata as JsonRecord : {}
      const issueId = clean(row.id)
      if (!issueId || clean(metadata.grid_owner_request_id)) continue
      const outcome = await (deps.request ?? requestGridOwnerReverification)({ companyId: input.companyId, customerId: input.customerId,
        siteId: input.siteId, actorUserId: input.actorUserId, followupIssueId: issueId })
      if (outcome.status === 'requested') requestIds.push(outcome.requestId)
    }
    return requestIds
  } catch (error) {
    console.error('[contracts] outstanding grid-owner follow-ups could not be started', {
      companyId: input.companyId, siteId: input.siteId, error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

export type OutstandingFollowupsRun = { ok: boolean; checked: number; requestIds: string[] }

/**
 * Scheduled catch-up for one company: a fullmakt can also arrive through online contract
 * signing, the website or a partner. Starts the missing request for every open follow-up that
 * names none. Idempotent and bounded; a site without a fullmakt or grid owner stays open.
 */
export async function runOutstandingGridOwnerFollowupsForCompany(
  input: { companyId: string },
  start: typeof startOutstandingGridOwnerFollowups = startOutstandingGridOwnerFollowups,
): Promise<OutstandingFollowupsRun> {
  const { data, error } = await tenantSelect(input.companyId, 'facility_data_quality_issues', 'id,customer_id,customer_site_id,metadata')
    .eq('issue_type', 'needs_grid_owner_followup')
    .eq('source', 'contract_send')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  const sites = new Map<string, { customerId: string; siteId: string }>()
  for (const row of (data ?? []) as unknown as JsonRecord[]) {
    const customerId = clean(row.customer_id)
    const siteId = clean(row.customer_site_id)
    if (customerId && siteId) sites.set(siteId, { customerId, siteId })
  }
  const requestIds: string[] = []
  for (const site of sites.values()) requestIds.push(...await start({ companyId: input.companyId, ...site, actorUserId: null }))
  return { ok: true, checked: sites.size, requestIds }
}
