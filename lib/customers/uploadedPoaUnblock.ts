import 'server-only'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { poaScopeAllows } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'
import {
  contractMatches, jobContractId, jobHeldForPoaBeforeFacilityLookup, loadSiteSwitchJobs, poaStart, requeueHeldSwitchJob, touchedBefore,
} from './heldForPoa'
import { powerOfAttorneyValidityHasEnded, stockholmToday } from './poaReadiness'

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
//   * otherwise a facility-information request held as blocked_missing_poa, or a job the
//     facility intake stopped for the fullmakt, is resumed once through resumeCustomerIntake,
//     which reuses the blocked row.
//
// The two purposes are evaluated separately: the switch job needs a fullmakt that covers
// supplier_switch (and the job's contract); the facility request needs one that covers
// facility_information_lookup, for any contract of the facility (owner decision, plan 8.1).
//
// Idempotent: only work last touched before the upload is considered; at most one job per
// facility is requeued, none while a switch job of the facility is already queued or
// running; the worker reuses an open switch request and requestMissingFacilityInformation
// reuses an open request, so there are never two switch requests or two open lookups.
//
// The fullmakt must be the card upload (method pdf_upload) or a website fullmakt that staff have
// verified on the card, signed, not revoked, inside its
// validity, covering at least one of the purposes, bound to exactly this facility, with an
// active authorization document for the same fullmakt and facility. A fullmakt that starts on
// a later day queues the job for the start of that Stockholm day and resumes nothing early; a
// held facility request without a job is resumed on that day by the scheduled follow-up
// (runUploadedPoaStartsForCompany).

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const same = (a: unknown, b: unknown) => {
  const left = clean(a)?.toLowerCase()
  return Boolean(left) && left === clean(b)?.toLowerCase()
}

const ROW_CAP = 25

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
      /** Held switch jobs whose facility data is now requested, without starting the switch. */
      facilityLookupJobIds: string[]
      /** Requests started for grid-owner follow-ups that waited for a fullmakt (owner decision 2026-12-20). */
      followupRequestIds: string[]
      /** Facility work that waits for the first valid day and is resumed by the schedule. */
      facilityWorkScheduled: boolean
      /** False for a fullmakt that only gives facility information. */
      coversSupplierSwitch: boolean
      /** Start of the fullmakt's first valid day when it lies ahead. */
      waitsUntil: string | null
    }

export type UploadedPoaUnblockDeps = {
  resumeCustomerIntake: (input: { companyId: string; customerId: string; siteId: string; contractId: string | null; actorUserId: string | null }) => Promise<unknown>
  /** Asks the grid owner about open follow-ups of the facility that waited for a fullmakt. */
  startFollowups?: (input: { companyId: string; customerId: string; siteId: string; actorUserId: string | null }) => Promise<string[]>
}

async function defaultDeps(): Promise<UploadedPoaUnblockDeps> {
  const { resumeCustomerIntake } = await import('@/lib/customer-operations/customerIntakeOrchestrator')
  return { resumeCustomerIntake }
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
    'id,customer_id,customer_site_id,site_id,customer_contract_id,contract_id,status,revoked_at,method,metadata,scope,scope_summary,signed_scope_snapshot,valid_from,valid_to,valid_until,expires_at')
    .eq('customer_id', input.customerId).eq('id', input.powerOfAttorneyId).maybeSingle()
  if (poa.error) throw poa.error
  const row = record(poa.data)
  if (!poa.data) return { status: 'not_usable', reason: 'poa_not_found' }
  // A website fullmakt counts from the moment staff have verified it on the card (gridex_verify_power_of_attorney_v1).
  const verifiedByStaff = record(record(row.metadata).poa_verification).status === 'verified'
  if (clean(row.method) !== 'pdf_upload' && !verifiedByStaff) return { status: 'not_usable', reason: 'poa_not_card_upload' }
  if (clean(row.status)?.toLowerCase() !== 'signed' || clean(row.revoked_at)) return { status: 'not_usable', reason: 'poa_not_signed' }
  const poaSite = clean(row.customer_site_id) ?? clean(row.site_id)
  if (!same(poaSite, input.siteId) || (clean(row.customer_site_id) && clean(row.site_id) && !same(row.customer_site_id, row.site_id))) {
    return { status: 'not_usable', reason: 'poa_not_bound_to_site' }
  }
  const coversSupplierSwitch = poaScopeAllows(row, 'supplier_switch')
  const coversFacilityInformation = poaScopeAllows(row, 'facility_information_lookup')
  if (!coversSupplierSwitch && !coversFacilityInformation) return { status: 'not_usable', reason: 'poa_scope_not_covering' }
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
  const start = poaStart(row.valid_from, uploadedAtMs, now)
  if (!start) return { status: 'not_usable', reason: 'poa_valid_from_invalid' }

  const result = { status: 'done' as const, contractId: poaContract, requeuedJobIds: [] as string[],
    resumedFacilityRequestIds: [] as string[], facilityLookupJobIds: [] as string[], followupRequestIds: [] as string[], facilityWorkScheduled: false,
    coversSupplierSwitch, waitsUntil: start.runAfter }

  const jobs = await loadSiteSwitchJobs(input)
  if (coversSupplierSwitch) {
    result.requeuedJobIds = await requeueHeldSwitchJob({ ...input, jobs, contractId: poaContract, start, now })
  }

  if (coversFacilityInformation && !start.startsLater) {
    const startFollowups = deps?.startFollowups
      ?? (await import('@/lib/customer-contracts/contractFacilityReverification')).startOutstandingGridOwnerFollowups
    result.followupRequestIds = await startFollowups({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, actorUserId: input.actorUserId })
  }

  // The requeued (or already queued) job runs the facility intake itself.
  if (!coversFacilityInformation || jobs.active.length || result.requeuedJobIds.length) return result
  const requests = await tenantSelect(input.companyId, 'grid_owner_information_requests', 'id,customer_contract_id,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('status', 'blocked_missing_poa')
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (requests.error) throw requests.error
  const waiting = ((requests.data ?? []) as Row[]).filter((request) => touchedBefore(request, start.heldBeforeMs))
  const own = waiting.filter((request) => contractMatches(request.customer_contract_id, poaContract))
  // One open request per facility: the fullmakt's own contract first.
  const held = own.length ? own : waiting.slice(0, 1)
  const heldJob = held.length ? null : jobs.held.find((job) => touchedBefore(job, start.heldBeforeMs) && jobHeldForPoaBeforeFacilityLookup(job.result)) ?? null
  if (!held.length && !heldJob) return result
  if (start.startsLater) {
    result.facilityWorkScheduled = true
    return result
  }
  const run = deps ?? await defaultDeps()
  await run.resumeCustomerIntake({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
    contractId: (held.length ? clean(held[0].customer_contract_id) : heldJob && jobContractId(heldJob)) ?? poaContract, actorUserId: input.actorUserId })
  result.resumedFacilityRequestIds.push(...held.map((request) => String(request.id)))
  if (heldJob) {
    // The job stays held for the switch; its version moves so a repeated run does not ask again.
    const touched = await tenantUpdate(input.companyId, 'customer_operation_jobs', { updated_at: now.toISOString() })
      .eq('id', String(heldJob.id)).eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
      .eq('status', String(heldJob.status)).eq('updated_at', String(heldJob.updated_at)).select('id')
    if (touched.error) throw touched.error
    result.facilityLookupJobIds.push(String(heldJob.id))
  }
  return result
}

export type UploadedPoaStartsResult = {
  companyId: string
  ok: boolean
  checked: number
  outcomes: Array<{ powerOfAttorneyId: string; status: 'done' | 'not_usable' | 'failed' }>
}

/**
 * Continues work that waited for the first valid day of an uploaded fullmakt, on that day (or
 * the day after, when a run was missed). One company per call; every read is filtered on it.
 * Idempotent: work touched since the start of the first valid day is left alone.
 */
export async function runUploadedPoaStartsForCompany(
  input: { companyId: string; now?: Date; limit?: number },
  unblock: typeof unblockWorkWaitingForUploadedPoa = unblockWorkWaitingForUploadedPoa,
): Promise<UploadedPoaStartsResult> {
  const now = input.now ?? new Date()
  const today = stockholmToday(now)
  const poas = await tenantSelect(input.companyId, 'powers_of_attorney', 'id,customer_id,customer_site_id,site_id,valid_from,created_at')
    .eq('method', 'pdf_upload').eq('status', 'signed').is('revoked_at', null)
    .in('valid_from', [addCalendarDays(today, -1), today]).order('created_at', { ascending: true }).limit(Math.max(1, Math.min(100, Math.trunc(input.limit ?? 50))))
  if (poas.error) throw poas.error
  const result: UploadedPoaStartsResult = { companyId: input.companyId, ok: true, checked: 0, outcomes: [] }
  for (const row of (poas.data ?? []) as Row[]) {
    const createdAt = clean(row.created_at)
    const customerId = clean(row.customer_id)
    const siteId = clean(row.customer_site_id) ?? clean(row.site_id)
    // A fullmakt that was already valid when uploaded was handled at the upload.
    if (!createdAt || !customerId || !siteId || stockholmDateForInstant(createdAt) >= String(row.valid_from).slice(0, 10)) continue
    const powerOfAttorneyId = String(row.id)
    result.checked += 1
    try {
      const document = await tenantSelect(input.companyId, 'customer_authorization_documents', 'id')
        .eq('customer_id', customerId).eq('power_of_attorney_id', powerOfAttorneyId).eq('site_id', siteId)
        .eq('document_type', 'power_of_attorney').in('status', ['active', 'signed']).order('created_at', { ascending: false }).limit(1)
      if (document.error) throw document.error
      const documentId = clean(((document.data ?? []) as Row[])[0]?.id)
      if (!documentId) {
        result.outcomes.push({ powerOfAttorneyId, status: 'not_usable' })
        continue
      }
      const outcome = await unblock({ companyId: input.companyId, customerId, siteId, powerOfAttorneyId,
        authorizationDocumentId: documentId, uploadedAt: createdAt, actorUserId: null }, undefined, now)
      result.outcomes.push({ powerOfAttorneyId, status: outcome.status })
    } catch (error) {
      console.error('[uploaded-poa] start-day follow-up failed', { companyId: input.companyId, powerOfAttorneyId,
        error: error instanceof Error ? error.message : String(error) })
      result.ok = false
      result.outcomes.push({ powerOfAttorneyId, status: 'failed' })
    }
  }
  return result
}
