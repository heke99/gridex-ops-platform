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

type SiteFacts = Pick<CustomerSiteRow, 'current_supplier_response_status' | 'current_supplier_termination_fee'> & { metadata?: unknown }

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

/** The one remaining hold: Gridex's own review of the customer, never the current supplier's. */
export function gridexOwnReviewBlockers(site: SiteFacts): Array<{ code: string; message: string }> {
  return isGridexOwnReview(site)
    ? [{ code: GRIDEX_OWN_REVIEW_BLOCKER_CODE, message: 'Gridex egen kontroll av kunden (identitet eller behörighet) behöver granskas innan leverantörsbytet skickas.' }]
    : []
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
  for (const blocker of gridexOwnReviewBlockers(input.site)) block(blocker.code, blocker.message)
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
