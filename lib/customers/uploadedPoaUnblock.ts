import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { poaScopeAllows } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { contractMatches, loadSiteSwitchJobs, poaStart, requeueHeldSwitchJob, touchedBefore } from './heldForPoa'
import { powerOfAttorneyValidityHasEnded } from './poaReadiness'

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
  const start = poaStart(row.valid_from, uploadedAtMs, now)
  if (!start) return { status: 'not_usable', reason: 'poa_valid_from_invalid' }

  const result = { status: 'done' as const, contractId: poaContract, requeuedJobIds: [] as string[],
    resumedFacilityRequestIds: [] as string[], waitsUntil: start.runAfter }

  const jobs = await loadSiteSwitchJobs(input)
  result.requeuedJobIds = await requeueHeldSwitchJob({ ...input, jobs, contractId: poaContract, start, now })

  // The requeued (or already queued) job runs the facility intake itself; before the first
  // valid day nothing is resumed.
  if (start.startsLater || jobs.active.length || result.requeuedJobIds.length) return result
  if (!poaScopeAllows(row, 'facility_information_lookup')) return result
  const requests = await tenantSelect(input.companyId, 'grid_owner_information_requests', 'id,customer_contract_id,updated_at,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).eq('status', 'blocked_missing_poa')
    .order('created_at', { ascending: false }).limit(ROW_CAP)
  if (requests.error) throw requests.error
  const held = ((requests.data ?? []) as Row[])
    .filter((request) => touchedBefore(request, start.heldBeforeMs) && contractMatches(request.customer_contract_id, poaContract))
  if (held.length > 0) {
    const run = deps ?? await defaultDeps()
    await run.resumeCustomerIntake({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId,
      contractId: clean(held[0].customer_contract_id) ?? poaContract, actorUserId: input.actorUserId })
    result.resumedFacilityRequestIds.push(...held.map((request) => String(request.id)))
  }
  return result
}
