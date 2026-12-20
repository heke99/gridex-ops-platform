import 'server-only'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { poaScopeAllows } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { jobBlockedOnlyForMissingPoa, MISSING_POA_BLOCKER_CODES } from './poaSigningLinkUnblock'
import { powerOfAttorneyValidityHasEnded, stockholmDayStart, stockholmToday } from './poaReadiness'

// Plan §11, owner decision 3 (2026-12-20): a signed fullmakt uploaded on the customer card
// restarts work that waited for a fullmakt, like unblockWorkWaitingForPoaSigningLink does for
// a fullmakt from the signing link. Bound to the upload's company, customer and facility
// (and the contract the fullmakt names, if any). Nothing here decides readiness itself:
//
//   * one supplier-switch job (start_supplier_switch / recheck_switch_readiness) of this
//     facility, held only for a missing fullmakt, goes back to the queue. That covers a job
//     whose readiness named only fullmakt blockers, and a job the worker sent to the facility
//     intake that stopped there only for the fullmakt. The worker (processSupplierSwitch)
//     runs again: with all information present the switch starts; with facility data
//     missing it asks the grid owner through the fullmakt-based facility request
//     (resumeCustomerIntake -> requestMissingFacilityInformation). An approved answer
//     continues to the switch (facilityResponseOrchestrator);
//   * otherwise a facility-information request held as blocked_missing_poa is resumed once
//     through resumeCustomerIntake, which reuses the blocked row.
//
// Idempotent: only work last touched before the upload is considered; at most one job per
// facility is requeued, none while a switch job of the facility is already queued or
// running; the worker reuses an open switch request and requestMissingFacilityInformation
// reuses an open request, so there are never two switch requests or two open lookups.
//
// The fullmakt must be the card upload (method pdf_upload), signed, not revoked, inside its
// validity, covering supplier_switch, bound to exactly this facility, with an active
// authorization document for the same fullmakt and facility. A fullmakt that starts on a
// later day queues the job for the start of that Stockholm day and resumes nothing early.

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const same = (a: unknown, b: unknown) => {
  const left = clean(a)?.toLowerCase()
  return Boolean(left) && left === clean(b)?.toLowerCase()
}

const SWITCH_JOB_TYPES = ['start_supplier_switch', 'recheck_switch_readiness'] as const
const HELD_JOB_STATUSES = ['needs_review', 'blocked'] as const
const ACTIVE_JOB_STATUSES = ['queued', 'running'] as const
const ROW_CAP = 25

/** Authorization blockers of the facility intake that a usable site fullmakt removes. */
const INTAKE_POA_BLOCKER_CODES: ReadonlySet<string> = new Set([
  ...MISSING_POA_BLOCKER_CODES,
  'authorization_document_missing_for_site',
])

/**
 * True when the worker sent the job to the facility intake (missing facility data) and
 * the intake stopped only because the fullmakt was missing: every blocker is a fullmakt
 * blocker of the authorization step.
 */
export function jobHeldForPoaBeforeFacilityLookup(result: unknown): boolean {
  const outcome = record(result)
  if (outcome.redirect !== 'manual_facility_information_request' || outcome.intake_state !== 'needs_contract_or_poa') return false
  const blockers = Array.isArray(outcome.blockers) ? outcome.blockers : []
  return blockers.length > 0 && blockers.every((blocker) => {
    const entry = record(blocker)
    const source = clean(entry.source)
    return (source === null || source === 'authorization') && INTAKE_POA_BLOCKER_CODES.has(clean(entry.code) ?? '')
  })
}

/** A held switch job the new fullmakt may unblock. */
export function jobHeldForMissingPoa(result: unknown): boolean {
  return jobBlockedOnlyForMissingPoa(result) || jobHeldForPoaBeforeFacilityLookup(result)
}

export type UploadedPoaUnblockInput = {
  companyId: string
  customerId: string
  siteId: string
  powerOfAttorneyId: string
  authorizationDocumentId: string
  /** When the upload was saved; only work touched before it is considered. */
  uploadedAt: string
  actorUserId: string | null
}

export type UploadedPoaUnblockResult =
  | { status: 'not_usable'; reason: string }
  | {
      status: 'done'
      contractId: string | null
      requeuedJobIds: string[]
      resumedFacilityRequestIds: string[]
      /** Start of the fullmakt's first valid day when it lies ahead. */
      waitsUntil: string | null
    }

export type UploadedPoaUnblockDeps = {
  resumeCustomerIntake: (input: { companyId: string; customerId: string; siteId: string; contractId: string | null; actorUserId: string | null }) => Promise<unknown>
}

async function defaultDeps(): Promise<UploadedPoaUnblockDeps> {
  const { resumeCustomerIntake } = await import('@/lib/customer-operations/customerIntakeOrchestrator')
  return { resumeCustomerIntake }
}

function touchedBefore(row: Row, atMs: number): boolean {
  const updated = Date.parse(String(row.updated_at ?? row.created_at ?? ''))
  return Number.isFinite(updated) && updated <= atMs
}

/** The job's contract must be the fullmakt's contract; an unbound job takes any. */
function contractMatches(jobContract: unknown, poaContract: string | null): boolean {
  const bound = clean(jobContract)
  return !bound || (poaContract !== null && bound.toLowerCase() === poaContract.toLowerCase())
}

/**
 * Continues work that waited for a fullmakt after a signed fullmakt was uploaded on the
 * customer card. Every read and write is filtered on the upload's company, customer and
 * facility. Never throws for a fullmakt that is not usable; returns why.
 */
export async function unblockWorkWaitingForUploadedPoa(
  input: UploadedPoaUnblockInput,
  deps?: UploadedPoaUnblockDeps,
  now: Date = new Date(),
): Promise<UploadedPoaUnblockResult> {
  const uploadedAtMs = Date.parse(input.uploadedAt)
  if (!Number.isFinite(uploadedAtMs) || !clean(input.companyId) || !clean(input.customerId) || !clean(input.siteId)
    || !clean(input.powerOfAttorneyId) || !clean(input.authorizationDocumentId)) {
    throw new Error('uploaded_poa_unblock_scope_invalid')
  }

  const poa = await tenantSelect(input.companyId, 'powers_of_attorney',
    'id,customer_id,customer_site_id,site_id,customer_contract_id,contract_id,status,revoked_at,method,scope,scope_summary,signed_scope_snapshot,valid_from,valid_to,valid_until,expires_at')
    .eq('customer_id', input.customerId).eq('id', input.powerOfAttorneyId).maybeSingle()
  if (poa.error) throw poa.error
  const row = record(poa.data)
  if (!poa.data) return { status: 'not_usable', reason: 'poa_not_found' }
  if (clean(row.method) !== 'pdf_upload') return { status: 'not_usable', reason: 'poa_not_card_upload' }
  if (clean(row.status)?.toLowerCase() !== 'signed' || clean(row.revoked_at)) return { status: 'not_usable', reason: 'poa_not_signed' }
  const poaSite = clean(row.customer_site_id) ?? clean(row.site_id)
  if (!same(poaSite, input.siteId) || (clean(row.customer_site_id) && clean(row.site_id) && !same(row.customer_site_id, row.site_id))) {
    return { status: 'not_usable', reason: 'poa_not_bound_to_site' }
  }
  if (!poaScopeAllows(row, 'supplier_switch')) return { status: 'not_usable', reason: 'poa_scope_not_supplier_switch' }
  if (powerOfAttorneyValidityHasEnded(row, now)) return { status: 'not_usable', reason: 'poa_validity_ended' }
  const linkedContracts = [clean(row.customer_contract_id), clean(row.contract_id)].filter((value): value is string => value !== null)
  if (linkedContracts.length === 2 && !same(linkedContracts[0], linkedContracts[1])) {
    return { status: 'not_usable', reason: 'poa_contract_link_conflict' }
  }
  const poaContract = linkedContracts[0]?.toLowerCase() ?? null

  const document = await tenantSelect(input.companyId, 'customer_authorization_documents', 'id,customer_id,site_id,power_of_attorney_id,document_type,status')
    .eq('customer_id', input.customerId).eq('id', input.authorizationDocumentId).maybeSingle()
  if (document.error) throw document.error
  const doc = record(document.data)
  if (!document.data || !same(doc.power_of_attorney_id, input.powerOfAttorneyId) || !same(doc.site_id, input.siteId)
    || doc.document_type !== 'power_of_attorney' || !['active', 'signed'].includes(String(doc.status ?? ''))) {
    return { status: 'not_usable', reason: 'authorization_document_not_active' }
  }

  // The first valid day, when it is still ahead: work waits for that day.
  const validFrom = clean(row.valid_from)?.slice(0, 10) ?? null
  const startsLater = validFrom !== null && validFrom > stockholmToday(now)
  const runAfter = startsLater ? stockholmDayStart(validFrom)?.toISOString() ?? null : null
  if (startsLater && !runAfter) return { status: 'not_usable', reason: 'poa_valid_from_invalid' }

  const result = { status: 'done' as const, contractId: poaContract, requeuedJobIds: [] as string[],
    resumedFacilityRequestIds: [] as string[], waitsUntil: runAfter }

  // A switch job of the facility that is already waiting to run evaluates the new fullmakt
  // itself; requeueing another would only race it.
  const active = await tenantSelect(input.companyId, 'customer_operation_jobs', 'id,payload')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
    .in('job_type', [...SWITCH_JOB_TYPES]).in('status', [...ACTIVE_JOB_STATUSES]).limit(ROW_CAP)
  if (active.error) throw active.error
  const switchJobActive = ((active.data ?? []) as Row[]).length > 0

  if (!switchJobActive) {
    const jobs = await tenantSelect(input.companyId, 'customer_operation_jobs', 'id,job_type,status,result,payload,updated_at,created_at')
      .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
      .in('job_type', [...SWITCH_JOB_TYPES]).in('status', [...HELD_JOB_STATUSES])
      .order('created_at', { ascending: false }).limit(ROW_CAP)
    if (jobs.error) throw jobs.error
    for (const job of (jobs.data ?? []) as Row[]) {
      if (!touchedBefore(job, uploadedAtMs) || !contractMatches(record(job.payload).contract_id, poaContract)
        || !jobHeldForMissingPoa(job.result)) continue
      const touched = now.toISOString()
      // Compare-and-set on the held status and version: a job someone else moved meanwhile
      // is left as it is, and a second call finds nothing held any more.
      const updated = await tenantUpdate(input.companyId, 'customer_operation_jobs', {
        status: 'queued', run_after: runAfter ?? touched, locked_at: null, locked_by: null, lock_token: null, completed_at: null,
        last_error: null, last_error_code: null, last_error_message: null, updated_at: touched,
      }).eq('id', String(job.id)).eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
        .eq('status', String(job.status)).eq('updated_at', String(job.updated_at)).select('id')
      if (updated.error) throw updated.error
      const ids = ((updated.data ?? []) as Row[]).map((done) => String(done.id))
      result.requeuedJobIds.push(...ids)
      if (ids.length) break
    }
  }

  // The requeued (or already queued) job runs the facility intake itself; before the first
  // valid day nothing is resumed.
  if (startsLater || switchJobActive || result.requeuedJobIds.length) return result
  if (!poaScopeAllows(row, 'facility_information_lookup')) return result
  const requests = await tenantSelect(input.companyId, 'grid_owner_information_requests', 'id,customer_contract_id,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('status', 'blocked_missing_poa')
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (requests.error) throw requests.error
  const held = ((requests.data ?? []) as Row[])
    .filter((request) => touchedBefore(request, uploadedAtMs) && contractMatches(request.customer_contract_id, poaContract))
  if (held.length > 0) {
    const run = deps ?? await defaultDeps()
    await run.resumeCustomerIntake({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
      contractId: clean(held[0].customer_contract_id) ?? poaContract, actorUserId: input.actorUserId })
    result.resumedFacilityRequestIds.push(...held.map((request) => String(request.id)))
  }
  return result
}
