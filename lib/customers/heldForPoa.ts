import 'server-only'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { stockholmDayStart, stockholmToday } from './poaReadiness'

// Which held work a new fullmakt may continue, and how a held supplier-switch job goes back
// to the queue. One rule for both ways a fullmakt arrives: signed through the link
// (poaSigningLinkUnblock) and uploaded on the customer card (uploadedPoaUnblock). Nothing
// here decides readiness: the worker and the facility intake evaluate everything again.

type Row = Record<string, unknown>

const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

const SWITCH_JOB_TYPES = ['start_supplier_switch', 'recheck_switch_readiness'] as const
const HELD_JOB_STATUSES: readonly string[] = ['needs_review', 'blocked']
const ACTIVE_JOB_STATUSES: readonly string[] = ['queued', 'running']
const JOB_ROW_CAP = 50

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

/** Authorization blockers of the facility intake that a usable site fullmakt removes. */
const INTAKE_POA_BLOCKER_CODES: ReadonlySet<string> = new Set([
  ...MISSING_POA_BLOCKER_CODES,
  'authorization_document_missing_for_site',
])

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

/**
 * True when the worker sent the job to the facility intake (missing facility data) and
 * the intake stopped only because the fullmakt was missing: every blocker is a fullmakt
 * blocker of the authorization step. The missing facility data is then not a separate
 * obstacle: the intake asks the grid owner for it with the new fullmakt.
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

export function touchedBefore(row: Row, atMs: number): boolean {
  const updated = Date.parse(String(row.updated_at ?? row.created_at ?? ''))
  return Number.isFinite(updated) && updated <= atMs
}

/** Work bound to a contract needs a fullmakt for that contract; unbound work takes any. */
export function contractMatches(bound: unknown, poaContract: string | null): boolean {
  const contract = clean(bound)
  return !contract || (poaContract !== null && contract.toLowerCase() === poaContract.toLowerCase())
}

/** The contracts a job payload names (both keys the worker reads). */
function jobContracts(job: Row): string[] {
  const payload = record(job.payload)
  return [clean(payload.contract_id), clean(payload.customer_contract_id)].filter((value): value is string => value !== null)
}

/** The one contract the job names, or null. */
export function jobContractId(job: Row): string | null {
  const contracts = [...new Set(jobContracts(job).map((value) => value.toLowerCase()))]
  return contracts.length === 1 ? contracts[0] : null
}

function jobMatchesContract(job: Row, poaContract: string | null): boolean {
  return jobContracts(job).every((contract) => contractMatches(contract, poaContract))
}

export type PoaStart = {
  startsLater: boolean
  /** Start of the first valid Stockholm day when it lies ahead. */
  runAfter: string | null
  /** Only work last touched at or before this moment waited for the fullmakt. */
  heldBeforeMs: number
}

/**
 * When the fullmakt can be used. Work evaluated between the signing and the first valid
 * day was still held for the fullmakt, so on and after that day the limit is the start of
 * the day. Null when the start date cannot be read.
 */
export function poaStart(validFromValue: unknown, arrivedAtMs: number, now: Date): PoaStart | null {
  const validFrom = clean(validFromValue)?.slice(0, 10) ?? null
  if (validFrom === null) return { startsLater: false, runAfter: null, heldBeforeMs: arrivedAtMs }
  const start = stockholmDayStart(validFrom)
  if (validFrom > stockholmToday(now)) {
    return start ? { startsLater: true, runAfter: start.toISOString(), heldBeforeMs: arrivedAtMs } : null
  }
  return { startsLater: false, runAfter: null, heldBeforeMs: Math.max(arrivedAtMs, start?.getTime() ?? arrivedAtMs) }
}

export type SwitchJobScope = { companyId: string; customerId: string; siteId: string }

/** The held and the active supplier-switch jobs of exactly this company, customer and facility. */
export async function loadSiteSwitchJobs(scope: SwitchJobScope): Promise<{ held: Row[]; active: Row[] }> {
  const jobs = await tenantSelect(scope.companyId, 'customer_operation_jobs', 'id,job_type,status,result,payload,updated_at,created_at')
    .eq('customer_id', scope.customerId).eq('customer_site_id', scope.siteId)
    .in('job_type', [...SWITCH_JOB_TYPES]).in('status', [...HELD_JOB_STATUSES, ...ACTIVE_JOB_STATUSES])
    .order('created_at', { ascending: false }).limit(JOB_ROW_CAP)
  if (jobs.error) throw jobs.error
  const rows = (jobs.data ?? []) as Row[]
  return {
    held: rows.filter((job) => HELD_JOB_STATUSES.includes(String(job.status))),
    active: rows.filter((job) => ACTIVE_JOB_STATUSES.includes(String(job.status))),
  }
}

/**
 * Puts at most one held switch job of the facility and the fullmakt's contract back in the
 * queue: a job bound to the contract before an unbound one, newest first. None while such a
 * job is already queued or running, since that job evaluates the new fullmakt itself.
 */
export async function requeueHeldSwitchJob(input: SwitchJobScope & {
  jobs: { held: Row[]; active: Row[] }
  contractId: string | null
  start: PoaStart
  now: Date
}): Promise<string[]> {
  if (input.jobs.active.some((job) => jobMatchesContract(job, input.contractId))) return []
  const waiting = input.jobs.held.filter((job) => touchedBefore(job, input.start.heldBeforeMs)
    && jobMatchesContract(job, input.contractId) && jobHeldForMissingPoa(job.result))
  const ordered = [...waiting.filter((job) => jobContracts(job).length > 0), ...waiting.filter((job) => jobContracts(job).length === 0)]
  for (const job of ordered) {
    const touched = input.now.toISOString()
    // Compare-and-set on the held status and version: a job someone else moved meanwhile
    // is left as it is, and a second call finds nothing held any more.
    const updated = await tenantUpdate(input.companyId, 'customer_operation_jobs', {
      status: 'queued', run_after: input.start.runAfter ?? touched, locked_at: null, locked_by: null, lock_token: null, completed_at: null,
      last_error: null, last_error_code: null, last_error_message: null, updated_at: touched,
    }).eq('id', String(job.id)).eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
      .eq('status', String(job.status)).eq('updated_at', String(job.updated_at)).select('id')
    if (updated.error) throw updated.error
    const ids = ((updated.data ?? []) as Row[]).map((done) => String(done.id))
    if (ids.length) return ids
  }
  return []
}
