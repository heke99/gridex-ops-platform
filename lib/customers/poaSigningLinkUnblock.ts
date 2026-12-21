import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { contractMatches, loadSiteSwitchJobs, poaStart, requeueHeldSwitchJob, touchedBefore } from './heldForPoa'

// Samlad åtgärdsplan 2026-12-19, gap L4: when a fullmakt accepted through a
// signing link has been archived (signed, private PDF, authorization document),
// work for the SAME company, customer, facility and contract that waited only
// for a fullmakt continues. Nothing here decides readiness itself:
//
//   * one supplier-switch job (start_supplier_switch / recheck_switch_readiness)
//     held only for a missing fullmakt goes back to the queue, so the existing
//     worker (processSupplierSwitch) runs the full evaluation again. The rule is
//     shared with the card upload (heldForPoa): it also covers a job whose
//     facility data is missing too, when the facility intake stopped only for the
//     fullmakt. The worker then asks the grid owner with the new fullmakt;
//   * a facility-information request held as blocked_missing_poa is re-run
//     through the existing scoped intake entry point (resumeCustomerIntake),
//     which reuses the blocked request row.
//
// Only work last touched before the fullmakt was accepted is considered, so a
// job the new fullmakt did not unblock is not requeued again and again.
//
// A fullmakt chosen to start on a later day (owner decision 2026-12-19) does
// not unblock anything early: a held switch job is queued to run at the start
// of that Stockholm day (run_after), and a held facility-information request is
// resumed by the scheduled follow-up on or after that day.
//
// Row 3v: the customer_blockers rows the fullmakt resolves (missing fullmakt for
// this facility and contract) are closed by the system actor through
// gridex_resolve_poa_signing_link_blockers_v1 (migration 20261222600000), which
// checks the fullmakt again, never closes another facility's or contract's
// blocker and writes one audit row per blocker. Like the facility request, it
// waits for the first valid day.

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

const ROW_CAP = 25

export type PoaSigningLinkUnblockInput = {
  companyId: string
  customerId: string
  siteId: string
  contractId: string
  powerOfAttorneyId: string
  acceptedAt: string
}

export type PoaSigningLinkUnblockResult = {
  requeuedJobIds: string[]
  resumedFacilityRequestIds: string[]
  resolvedBlockerIds: string[]
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

export type PoaSigningLinkUnblockDeps = {
  resumeCustomerIntake: (input: { companyId: string; customerId: string; siteId: string; contractId: string; actorUserId: null }) => Promise<unknown>
  /** Asks the grid owner about open follow-ups of the facility that waited for a fullmakt. */
  startFollowups?: (input: { companyId: string; customerId: string; siteId: string; actorUserId: null }) => Promise<string[]>
  /** Database command call; defaults to the service-role client. */
  rpc?: Rpc
}

async function defaultDeps(): Promise<PoaSigningLinkUnblockDeps> {
  const { resumeCustomerIntake } = await import('@/lib/customer-operations/customerIntakeOrchestrator')
  return { resumeCustomerIntake }
}

async function defaultRpc(): Promise<Rpc> {
  const { supabaseService } = await import('@/lib/supabase/service')
  return (name, args) => supabaseService.rpc(name, args)
}

/** Closes the blockers this fullmakt resolves, as the system actor. Returns the closed ids. */
async function resolveBlockersResolvedByPoa(input: PoaSigningLinkUnblockInput, rpc: Rpc): Promise<string[]> {
  const { data, error } = await rpc('gridex_resolve_poa_signing_link_blockers_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_site_id: input.siteId,
    p_contract_id: input.contractId,
    p_power_of_attorney_id: input.powerOfAttorneyId,
    p_request_id: `poa-signing-link-unblock:${input.powerOfAttorneyId}`,
  })
  if (error) throw new Error(error.message || 'poa_blocker_resolution_failed')
  const ids = record(data).resolved_blocker_ids
  return Array.isArray(ids) ? ids.map(String) : []
}

/**
 * Continues work that waited only for this fullmakt. Every read and write is
 * filtered on the link's company, customer and facility; idempotent.
 */
export async function unblockWorkWaitingForPoaSigningLink(
  input: PoaSigningLinkUnblockInput,
  deps?: PoaSigningLinkUnblockDeps,
  now: Date = new Date(),
): Promise<PoaSigningLinkUnblockResult> {
  const acceptedAtMs = Date.parse(input.acceptedAt)
  if (!Number.isFinite(acceptedAtMs) || !clean(input.companyId) || !clean(input.customerId) || !clean(input.siteId)
    || !clean(input.contractId) || !clean(input.powerOfAttorneyId)) {
    throw new Error('poa_signing_link_unblock_scope_invalid')
  }

  // The fullmakt must still be the archived, signed, unrevoked link fullmakt
  // of this exact customer and facility.
  const poa = await tenantSelect(input.companyId, 'powers_of_attorney', 'id,customer_id,customer_site_id,site_id,status,revoked_at,document_id,source,valid_from')
    .eq('customer_id', input.customerId).eq('id', input.powerOfAttorneyId).maybeSingle()
  if (poa.error) throw poa.error
  const row = record(poa.data)
  const poaSite = clean(row.customer_site_id) ?? clean(row.site_id)
  if (!poa.data || row.source !== 'ops_poa_signing_link' || row.status !== 'signed' || clean(row.revoked_at)
    || !clean(row.document_id) || poaSite?.toLowerCase() !== input.siteId.toLowerCase()) {
    return { requeuedJobIds: [], resumedFacilityRequestIds: [], resolvedBlockerIds: [] }
  }

  // The first valid day, when it is still ahead: work waits for that day.
  const start = poaStart(row.valid_from, acceptedAtMs, now)
  if (!start) return { requeuedJobIds: [], resumedFacilityRequestIds: [], resolvedBlockerIds: [] }

  const jobs = await loadSiteSwitchJobs(input)
  const requeuedJobIds = await requeueHeldSwitchJob({ ...input, jobs, start, now })

  // A facility request and the blockers are handled now only; before the first
  // valid day they stay held.
  if (start.startsLater) return { requeuedJobIds, resumedFacilityRequestIds: [], resolvedBlockerIds: [] }
  const resolvedBlockerIds = await resolveBlockersResolvedByPoa(input, deps?.rpc ?? await defaultRpc())
  const startFollowups = deps?.startFollowups
    ?? (await import('@/lib/customer-contracts/contractFacilityReverification')).startOutstandingGridOwnerFollowups
  await startFollowups({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, actorUserId: null })
  // The requeued (or already queued) job runs the facility intake itself.
  if (requeuedJobIds.length || jobs.active.length) return { requeuedJobIds, resumedFacilityRequestIds: [], resolvedBlockerIds }
  const requests = await tenantSelect(input.companyId, 'grid_owner_information_requests', 'id,customer_contract_id,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('status', 'blocked_missing_poa')
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (requests.error) throw requests.error
  const held = ((requests.data ?? []) as Row[])
    .filter((request) => touchedBefore(request, start.heldBeforeMs) && contractMatches(request.customer_contract_id, input.contractId))
  const resumedFacilityRequestIds: string[] = []
  if (held.length > 0) {
    const run = deps ?? await defaultDeps()
    await run.resumeCustomerIntake({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
      contractId: input.contractId, actorUserId: null })
    resumedFacilityRequestIds.push(...held.map((request) => String(request.id)))
  }
  return { requeuedJobIds, resumedFacilityRequestIds, resolvedBlockerIds }
}
