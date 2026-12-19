import 'server-only'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { stockholmDayStart, stockholmToday } from './poaReadiness'

// Samlad åtgärdsplan 2026-12-19, gap L4: when a fullmakt accepted through a
// signing link has been archived (signed, private PDF, authorization document),
// work for the SAME company, customer, facility and contract that waited only
// for a fullmakt continues. Nothing here decides readiness itself:
//
//   * supplier-switch jobs (start_supplier_switch / recheck_switch_readiness)
//     whose stored outcome names no blocker other than a missing fullmakt go
//     back to the queue, so the existing worker (processSupplierSwitch) runs the
//     full evaluation again;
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
// gridex_resolve_poa_signing_link_blockers_v1 (migration 20261219600000), which
// checks the fullmakt again, never closes another facility's or contract's
// blocker and writes one audit row per blocker. Like the facility request, it
// waits for the first valid day.

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

/** Blocker codes that only say a (valid) fullmakt or its scope chain is missing. */
export const MISSING_POA_BLOCKER_CODES: ReadonlySet<string> = new Set([
  'power_of_attorney_missing',
  'power_of_attorney_not_signed',
  'power_of_attorney_required',
  'missing_power_of_attorney',
  'valid_power_of_attorney_missing',
  'valid_site_authorization_missing',
  'authorization_scope_missing',
])

const SWITCH_JOB_TYPES = ['start_supplier_switch', 'recheck_switch_readiness'] as const
const HELD_JOB_STATUSES = ['needs_review', 'blocked'] as const
const ROW_CAP = 25

/**
 * True when a stored job outcome names at least one blocker and every blocker
 * is a missing-fullmakt blocker. Free-text labels that are not the title of a
 * fullmakt readiness issue (for example "verifierad nätägare") count as other
 * blockers, so such a job is left alone.
 */
export function jobBlockedOnlyForMissingPoa(result: unknown): boolean {
  const outcome = record(result)
  const codes: string[] = []
  const issues = Array.isArray(record(outcome.readiness).issues) ? record(outcome.readiness).issues as unknown[] : []
  const poaIssueTitles = new Set<string>()
  for (const issue of issues) {
    const code = clean(record(issue).code)
    codes.push(code ?? 'unknown_issue')
    const title = clean(record(issue).title)
    if (title && code && MISSING_POA_BLOCKER_CODES.has(code)) poaIssueTitles.add(title)
  }
  for (const blocker of Array.isArray(outcome.blockers) ? outcome.blockers : []) {
    if (typeof blocker === 'string') {
      if (!poaIssueTitles.has(blocker.trim())) codes.push(`label:${blocker}`)
      continue
    }
    codes.push(clean(record(blocker).code) ?? clean(record(blocker).blocker_code) ?? 'unknown_blocker')
  }
  for (const field of ['reason_code', 'blocker_code']) {
    const code = clean(outcome[field])
    if (code) codes.push(code)
  }
  return codes.length > 0 && codes.every((code) => MISSING_POA_BLOCKER_CODES.has(code))
}

function touchedBefore(row: Row, acceptedAtMs: number): boolean {
  const updated = Date.parse(String(row.updated_at ?? row.created_at ?? ''))
  return Number.isFinite(updated) && updated <= acceptedAtMs
}

function sameContractOrUnbound(value: unknown, contractId: string): boolean {
  const bound = clean(value)
  return !bound || bound.toLowerCase() === contractId.toLowerCase()
}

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
  const validFrom = clean(row.valid_from)?.slice(0, 10) ?? null
  const startsLater = validFrom !== null && validFrom > stockholmToday(now)
  const runAfter = startsLater ? stockholmDayStart(validFrom)?.toISOString() ?? null : null
  if (startsLater && !runAfter) return { requeuedJobIds: [], resumedFacilityRequestIds: [], resolvedBlockerIds: [] }

  const jobs = await tenantSelect(input.companyId, 'customer_operation_jobs', 'id,job_type,status,result,payload,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
    .in('job_type', [...SWITCH_JOB_TYPES]).in('status', [...HELD_JOB_STATUSES])
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (jobs.error) throw jobs.error
  const requeuedJobIds: string[] = []
  for (const job of (jobs.data ?? []) as Row[]) {
    if (!touchedBefore(job, acceptedAtMs) || !sameContractOrUnbound(record(job.payload).contract_id, input.contractId)
      || !jobBlockedOnlyForMissingPoa(job.result)) continue
    const touched = new Date().toISOString()
    // Compare-and-set on the held status and version: a job someone else moved
    // in the meantime is left as it is.
    const updated = await tenantUpdate(input.companyId, 'customer_operation_jobs', {
      status: 'queued', run_after: runAfter ?? touched, locked_at: null, locked_by: null, lock_token: null, completed_at: null,
      last_error: null, last_error_code: null, last_error_message: null, updated_at: touched,
    }).eq('id', String(job.id)).eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
      .eq('status', String(job.status)).eq('updated_at', String(job.updated_at)).select('id')
    if (updated.error) throw updated.error
    for (const done of (updated.data ?? []) as Row[]) requeuedJobIds.push(String(done.id))
  }

  // A facility request and the blockers are handled now only; before the first
  // valid day they stay held.
  if (startsLater) return { requeuedJobIds, resumedFacilityRequestIds: [], resolvedBlockerIds: [] }
  const resolvedBlockerIds = await resolveBlockersResolvedByPoa(input, deps?.rpc ?? await defaultRpc())
  const requests = await tenantSelect(input.companyId, 'grid_owner_information_requests', 'id,customer_contract_id,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('status', 'blocked_missing_poa')
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (requests.error) throw requests.error
  const held = ((requests.data ?? []) as Row[])
    .filter((request) => touchedBefore(request, acceptedAtMs) && sameContractOrUnbound(request.customer_contract_id, input.contractId))
  const resumedFacilityRequestIds: string[] = []
  if (held.length > 0) {
    const run = deps ?? await defaultDeps()
    await run.resumeCustomerIntake({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
      contractId: input.contractId, actorUserId: null })
    resumedFacilityRequestIds.push(...held.map((request) => String(request.id)))
  }
  return { requeuedJobIds, resumedFacilityRequestIds, resolvedBlockerIds }
}
