import { supabaseService } from '@/lib/supabase/service'
import { strictIsoDate } from '@/lib/time/stockholm'
import { canonicalProdatSubtypeForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

export type ManualSupplierReadinessInput = {
  companyId: string
  customerId: string
  siteId: string
  site: CustomerSiteRow
  requestType?: string | null
  requestStatus?: string | null
  transactionSubtype?: string | null
  requestedStartDate?: string | null
  /** Creation calculates an absent date; an existing dispatch must already have one. */
  requireRequestedStartDate?: boolean
}

export type ManualSupplierReadinessResult = {
  ready: boolean
  blockers: Array<{ code: string; message: string }>
  /** Current-supplier contract facts the staff and customer are told about; never a hold. */
  information: CurrentSupplierInformationNotice[]
  snapshot: {
    applies: boolean
    responseStatus: string | null
    terminationFee: number | null
    manualTermsPresent: boolean
    sourceVerified: boolean | null
    earliestSupplierStartDate: string | null
    requestedStartDate: string | null
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/**
 * EU 2026/855 bilaga tabell III.1 steg 1.2 (matris V46-EU-R21): "Denna
 * kontrollprocess, som omfattar stegen 1.2–1.4, får inte hindra eller försena
 * bytesprocessen". Steg 1.4 (V46-EU-R23): "ger inte den nuvarande leverantören
 * befogenhet att lägga in veto mot eller försena bytesprocessen". Steg 1.5
 * (V46-EU-R24): den nya leverantören informerar kunden. Applies from 2026-12-31:
 * nothing that comes from or concerns the current supplier holds the switch,
 * and no date from the current supplier moves its start.
 */
export const CURRENT_SUPPLIER_CHECK_SOURCE = 'EU 2026/855 bilaga tabell III.1 steg 1.2–1.5 (V46-EU-R21, V46-EU-R23, V46-EU-R24)'

/**
 * customer_sites.metadata key naming why current_supplier_response_status is
 * manual_review. Written by ensureManualSupplierInformationForSite.
 */
export const CURRENT_SUPPLIER_REVIEW_REASON_KEY = 'current_supplier_review_reason'

/**
 * Review reasons that are Gridex's own checks of the customer (identity,
 * protected identity, inactive customer or site, missing automation actor).
 * They are not the current supplier's veto and still hold the switch. Every
 * other manual_review reason concerns the current supplier and is information.
 * Kept identical to the list in migration 20261208590000.
 */
export const GRIDEX_OWN_REVIEW_REASONS: ReadonlySet<string> = new Set([
  'supplier_customer_context_invalid',
  'missing_automation_user',
])

export const GRIDEX_OWN_REVIEW_BLOCKER_CODE = 'gridex_customer_review_required'

export type CurrentSupplierInformationNotice = { code: string; message: string; source: string }

const STATUS_INFORMATION: Record<string, string> = {
  waiting_response: 'Svar från nuvarande leverantör om kundens avtal inväntas. Leverantörsbytet skickas ändå. Informera kunden när svaret kommer.',
  manual_review: 'Uppgifterna från nuvarande leverantör behöver granskas. Leverantörsbytet skickas ändå. Informera kunden om utfallet.',
  binding_period: 'Kunden har bindningstid hos nuvarande leverantör. Informera kunden om vad det innebär. Leverantörsbytet skickas ändå.',
  termination_fee: 'Nuvarande leverantör anger en brytavgift. Informera kunden om avgiften. Leverantörsbytet skickas ändå.',
  blocked: 'Nuvarande leverantör har invändningar mot bytet men har inget veto. Informera kunden. Leverantörsbytet skickas ändå.',
}

type SiteFacts = Pick<CustomerSiteRow, 'current_supplier_response_status' | 'current_supplier_termination_fee'> & {
  metadata?: unknown
  protected_identity?: boolean | null
  is_active?: boolean | null
}

/**
 * The customer facts Gridex checks itself. public.customers has no
 * protected_identity or is_active; status carries it. null means the customer
 * row is missing or unreadable, which holds; undefined means not checked here.
 */
export type CustomerFacts = { status?: string | null } | null | undefined

/** Customer statuses that are Gridex's own stop, kept identical to migration 20261208590000. */
// A moved customer is not a stop: the customer may have a new site with the
// same company, and the site itself carries is_active. Owner decision 2026-12-07.
export const GRIDEX_INACTIVE_CUSTOMER_STATUSES: ReadonlySet<string> = new Set(['inactive', 'terminated', 'archived', 'blocked'])

/**
 * Stored reasons that hold by themselves. supplier_customer_context_invalid is
 * only a record of the direct facts (protected identity, inactive site or
 * customer) and is re-read from them, so it clears automatically when they do.
 * Kept identical to migration 20261208590000.
 */
export const STICKY_GRIDEX_REVIEW_REASONS: ReadonlySet<string> = new Set(['missing_automation_user'])

/** The persisted manual_review reason, or null when none is recorded. */
export function currentSupplierReviewReason(site: SiteFacts): string | null {
  const value = record(site.metadata)?.[CURRENT_SUPPLIER_REVIEW_REASON_KEY]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** True only when manual_review records one of Gridex's own customer checks. */
export function isGridexOwnReview(site: SiteFacts): boolean {
  const status = site.current_supplier_response_status?.trim().toLowerCase() || null
  const reason = currentSupplierReviewReason(site)
  return status === 'manual_review' && reason !== null && GRIDEX_OWN_REVIEW_REASONS.has(reason)
}

/**
 * The one remaining hold: Gridex's own check of the customer, never the current
 * supplier's. Protected identity and an inactive site or customer are read
 * directly, whatever the supplier status or a stored reason says, so a legacy
 * manual_review without a reason can never release them.
 */
export function gridexOwnReviewBlockers(site: SiteFacts, customer?: CustomerFacts): Array<{ code: string; message: string }> {
  const customerStatus = customer?.status?.trim().toLowerCase() || null
  const direct = site.protected_identity === true || site.is_active === false || customer === null
    || (customerStatus !== null && GRIDEX_INACTIVE_CUSTOMER_STATUSES.has(customerStatus))
  const reason = currentSupplierReviewReason(site)
  const status = site.current_supplier_response_status?.trim().toLowerCase() || null
  const sticky = status === 'manual_review' && reason !== null && STICKY_GRIDEX_REVIEW_REASONS.has(reason)
  return direct || sticky
    ? [{ code: GRIDEX_OWN_REVIEW_BLOCKER_CODE, message: 'Gridex egen kontroll av kunden (skyddad identitet, inaktiv kund eller anläggning, eller behörighet) behöver granskas innan leverantörsbytet skickas.' }]
    : []
}

/**
 * EU 2026/855 III.1 steg 1.5 (V46-EU-R24): the customer is told about the
 * current supplier's restrictions. Customer-facing text, or null when there is
 * nothing to tell (waiting for or reviewing an answer is not a restriction).
 */
export function currentSupplierCustomerMessage(site: SiteFacts): string | null {
  const status = site.current_supplier_response_status?.trim().toLowerCase() || null
  const fee = site.current_supplier_termination_fee == null ? null : Number(site.current_supplier_termination_fee)
  const parts: string[] = []
  if (status === 'binding_period') parts.push('Din nuvarande elleverantör uppger att ditt avtal har bindningstid.')
  if (fee !== null && Number.isFinite(fee) && fee > 0) parts.push(`Din nuvarande elleverantör uppger en brytavgift på ${fee} kr.`)
  else if (status === 'termination_fee') parts.push('Din nuvarande elleverantör uppger att en brytavgift kan tas ut.')
  if (status === 'blocked') parts.push('Din nuvarande elleverantör har invändningar mot bytet.')
  if (parts.length === 0) return null
  return `${parts.join(' ')} Leverantörsbytet genomförs ändå, och nuvarande leverantör kan inte stoppa det. En eventuell brytavgift gäller mellan dig och din nuvarande leverantör. Vill du inte byta kan du annullera bytet innan leveransen startar genom att kontakta oss.`
}

/** Everything about the current supplier as information, never a blocker. */
export function currentSupplierInformationNotices(site: SiteFacts): CurrentSupplierInformationNotice[] {
  const notices: CurrentSupplierInformationNotice[] = []
  const status = site.current_supplier_response_status?.trim().toLowerCase() || null
  if (status && Object.hasOwn(STATUS_INFORMATION, status) && !isGridexOwnReview(site)) {
    notices.push({ code: `current_supplier_${status}`, message: STATUS_INFORMATION[status], source: CURRENT_SUPPLIER_CHECK_SOURCE })
  }
  const fee = site.current_supplier_termination_fee == null ? null : Number(site.current_supplier_termination_fee)
  if (fee !== null && Number.isFinite(fee) && fee > 0 && !notices.some(notice => notice.code === 'current_supplier_termination_fee')) {
    notices.push({ code: 'current_supplier_termination_fee', message: `Registrerad brytavgift ${fee} kr. Informera kunden om avgiften. Leverantörsbytet skickas ändå.`, source: CURRENT_SUPPLIER_CHECK_SOURCE })
  }
  return notices
}

/** The tenant's own customer row for Gridex's check, or null when missing or unreadable. */
export async function readOwnCustomerFacts(companyId: string, customerId: string): Promise<{ status?: string | null } | null> {
  try {
    const read = await supabaseService.from('customers').select('id,company_id,status')
      .eq('company_id', companyId).eq('id', customerId).maybeSingle()
    if (read.error) return null
    const row = read.data as { id?: string; company_id?: string; status?: string | null } | null
    return row && row.id === customerId && row.company_id === companyId ? row : null
  } catch {
    return null
  }
}

/** Hard commercial dispatch guards, independent of optional site-quality warnings. */
export async function evaluateManualSupplierReadiness(input: ManualSupplierReadinessInput): Promise<ManualSupplierReadinessResult> {
  const requestType = String(input.requestType ?? 'switch').trim().toLowerCase()
  const requestStatus = String(input.requestStatus ?? '').trim().toLowerCase()
  const subtype = canonicalProdatSubtypeForMessage('Z03', input.transactionSubtype)
  const applies = requestType === 'switch' && subtype !== 'LK' && subtype !== 'C' && requestStatus !== 'cancellation_requested'
  const metadata = record((input.site as CustomerSiteRow & { metadata?: unknown }).metadata)
  const manualTermsPresent = metadata !== null && Object.hasOwn(metadata, 'manual_supplier_terms')
  const responseStatus = input.site.current_supplier_response_status?.trim().toLowerCase() || null
  const rawFee = input.site.current_supplier_termination_fee
  const terminationFee = rawFee == null ? null : Number(rawFee)
  const result: ManualSupplierReadinessResult = {
    ready: true,
    blockers: [],
    information: [],
    snapshot: {
      applies, responseStatus, terminationFee: terminationFee !== null && Number.isFinite(terminationFee) ? terminationFee : null,
      manualTermsPresent, sourceVerified: null, earliestSupplierStartDate: null,
      requestedStartDate: typeof input.requestedStartDate === 'string' ? input.requestedStartDate.trim() || null : null,
    },
  }
  if (!applies) return result

  const block = (code: string, message: string) => {
    if (!result.blockers.some((entry) => entry.code === code)) result.blockers.push({ code, message })
    result.ready = false
  }

  // Tenant integrity of the input itself still holds.
  if (input.site.id !== input.siteId || input.site.company_id !== input.companyId || input.site.customer_id !== input.customerId) {
    result.snapshot.sourceVerified = false
    block('supplier_commercial_source_unverified', 'Anläggningen tillhör inte angivet bolag och kund. Bytet är blockerat.')
    return result
  }
  // Gridex's own customer check, read directly and tenant-filtered. A missing
  // or unreadable customer row holds (null), like an inactive one.
  const ownCustomer = await readOwnCustomerFacts(input.companyId, input.customerId)
  for (const blocker of gridexOwnReviewBlockers(input.site, ownCustomer)) block(blocker.code, blocker.message)
  result.information = currentSupplierInformationNotices(input.site)
  if (!manualTermsPresent) return result

  // The verified reply is recorded as information only. Its date
  // (effectiveStartDate = max(earliestStartDate, contractEndDate + 1), both
  // from the current supplier) no longer moves or holds the switch.
  const snapshot = record(metadata?.manual_supplier_terms)
  if (!snapshot || snapshot.version !== 1 || !record(snapshot.terms)
    || snapshot.companyId !== input.companyId || snapshot.customerId !== input.customerId || snapshot.siteId !== input.siteId) {
    result.snapshot.sourceVerified = false
    return result
  }
  try {
    const scope = { p_company_id: input.companyId, p_customer_id: input.customerId, p_site_id: input.siteId }
    const floor = await supabaseService.rpc('gridex_manual_supplier_start_floor_v1', scope)
    const source = await supabaseService.rpc('gridex_manual_supplier_terms_verified_v1', { ...scope, p_snapshot: snapshot })
    result.snapshot.sourceVerified = !source.error && source.data === true
    if (result.snapshot.sourceVerified && !floor.error && floor.data != null) {
      result.snapshot.earliestSupplierStartDate = strictIsoDate(floor.data, 'supplier_start_floor')
    }
  } catch {
    result.snapshot.sourceVerified = false
  }
  return result
}

type SwitchFacts = { request_type?: string | null; status?: string | null; prodat_variant?: string | null; prodat_reason?: string | null }

/**
 * supplier_switch_requests statuses (supplier_switch_requests_status_check in
 * 20260522_batch4e, the same eleven values as SupplierSwitchRequestStatus).
 * Allow-list: only these mean the switch is going ahead, so only these get the
 * step 1.5 notice. Every other status, and any future one, withholds it.
 */
export const NOTICE_OPEN_SWITCH_STATUSES: ReadonlySet<string> = new Set(['draft', 'queued', 'submitted', 'accepted'])

/**
 * Withheld for good: the switch has ended (rejected, completed, failed,
 * cancelled_before_start). Every other non-open status, including
 * cancellation_requested, cancellation_sent and manual_followup_required (held
 * for review, may be released), withholds the notice only for now: the worker
 * rechecks later, so a rejected cancellation still gets it.
 */
export const NOTICE_TERMINAL_SWITCH_STATUSES: ReadonlySet<string> = new Set(['rejected', 'completed', 'failed', 'cancelled_before_start'])

export type SwitchNoticeDecision = 'send' | 'defer' | 'withhold'

/** Whether the step 1.5 notice ("the switch goes ahead") fits this switch now. */
export function switchNoticeDecision(request: SwitchFacts | null): SwitchNoticeDecision {
  if (!request || request.request_type !== 'switch') return 'withhold'
  const variant = String(request.prodat_variant ?? '').toUpperCase()
  const reason = String(request.prodat_reason ?? '').toUpperCase()
  if (variant === 'C' || variant === 'LK' || reason === 'Z23' || reason === 'Z24') return 'withhold'
  const status = String(request.status ?? '').toLowerCase()
  if (NOTICE_OPEN_SWITCH_STATUSES.has(status)) return 'send'
  return NOTICE_TERMINAL_SWITCH_STATUSES.has(status) ? 'withhold' : 'defer'
}

/** The step 1.5 notice only fits an open normal switch (Z03 L). */
export function switchStillGoesAhead(request: SwitchFacts | null): boolean {
  return switchNoticeDecision(request) === 'send'
}
