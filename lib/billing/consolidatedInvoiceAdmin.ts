import 'server-only'

import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { parseBillingMonth } from '@/lib/time/stockholm'
import { readInvoiceGroupMutationErrorCode, type InvoiceGroupPreparationCode } from '@/lib/billing/invoiceGroupPreparationFeedback'
import { INVOICE_PAYMENT_PERIOD_TOO_SHORT, paymentPeriodTooShortMessage } from '@/lib/billing/invoicePaymentPeriod'

export const consolidatedInvoiceStatuses = {
  pending_review: 'Väntar på attest',
  approved: 'Attesterad, väntar på utfärdande',
  issued: 'Utfärdad',
  cancelled: 'Avbruten',
  sent: 'Skickad',
  paid: 'Betald',
  overdue: 'Förfallen',
  credited: 'Krediterad',
  failed: 'Behöver granskas',
} as const

type ReviewSource = {
  underlayId: string
  siteId: string
  facilityReference: string | null
  priceArea: string
  periodStart: string
  periodEnd: string
  quantityKwh: number
  totalAmount: number
}

type Review = {
  companyId: string
  customerId: string
  customerName: string | null
  invoiceId: string
  invoiceNumber: string | null
  reviewType?: 'test_price_series'
  canIssue: boolean
  billingMonth: string
  reviewHash: string
  status: keyof typeof consolidatedInvoiceStatuses
  currency: string
  totalAmount: number
  amountToPay?: number
  /** Utkastets låsta pris har en avgift för fakturan, så det kan inte utfärdas. */
  invoiceFeeLocked?: boolean
  sources: ReviewSource[]
}

type PriceSeriesState =
  | { status: 'pending_review'; canIssue: false; invoiceNumber: null }
  | { status: 'approved'; canIssue: boolean; invoiceNumber: null }
  | { status: 'issued'; canIssue: false; invoiceNumber: string }

function isPriceSeriesState(row: Partial<Review>): row is Partial<Review> & PriceSeriesState {
  if (row.status === 'issued') {
    return row.canIssue === false && typeof row.invoiceNumber === 'string' && Boolean(row.invoiceNumber.trim())
  }
  return row.invoiceNumber === null && (
    (row.status === 'pending_review' && row.canIssue === false) ||
    (row.status === 'approved' && typeof row.canIssue === 'boolean')
  )
}

type ReviewSelection = { companyId: string; billingMonth: string; customerId: string | null; afterInvoiceId?: string }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const civilDate = /^\d{4}-\d{2}-\d{2}$/

function isReviewSource(value: Partial<ReviewSource> | null): value is ReviewSource {
  return Boolean(value && typeof value.underlayId === 'string' && uuid.test(value.underlayId) &&
    typeof value.siteId === 'string' && uuid.test(value.siteId) &&
    (value.facilityReference === null || typeof value.facilityReference === 'string') &&
    typeof value.priceArea === 'string' && /^SE[1-4]$/.test(value.priceArea) &&
    typeof value.periodStart === 'string' && civilDate.test(value.periodStart) &&
    typeof value.periodEnd === 'string' && civilDate.test(value.periodEnd) &&
    Number.isFinite(value.quantityKwh) && Number.isFinite(value.totalAmount))
}

function isReview(row: Partial<Review> | null, selection: ReviewSelection): row is Review {
  return Boolean(row && row.companyId === selection.companyId && row.billingMonth === selection.billingMonth &&
    typeof row.customerId === 'string' && uuid.test(row.customerId) && (!selection.customerId || row.customerId === selection.customerId) &&
    typeof row.invoiceId === 'string' && uuid.test(row.invoiceId) &&
    typeof row.reviewHash === 'string' && /^[a-f0-9]{64}$/.test(row.reviewHash) &&
    typeof row.status === 'string' && Object.hasOwn(consolidatedInvoiceStatuses, row.status) &&
    typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) && Number.isFinite(row.totalAmount) &&
    (row.amountToPay == null || (Number.isFinite(row.amountToPay) && row.amountToPay >= 0)) &&
    (row.customerName === null || typeof row.customerName === 'string') &&
    (row.reviewType === undefined || (row.reviewType === 'test_price_series' && isPriceSeriesState(row))) &&
    typeof row.canIssue === 'boolean' && (row.invoiceNumber === null || typeof row.invoiceNumber === 'string') &&
    (row.status !== 'issued' || Boolean(row.invoiceNumber)) && Array.isArray(row.sources) &&
    row.sources.length >= 2 && row.sources.every(isReviewSource))
}

export async function readConsolidatedInvoiceReviewsForAdmin(selection: ReviewSelection): Promise<Review[] | null> {
  const actor = await requirePermissionServer('billing_underlay.read')
  const scope = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  const { companyId, billingMonth, customerId, afterInvoiceId } = selection
  if (!scope.companyId || scope.companyId !== companyId || !uuid.test(scope.companyId)) return null
  if (customerId && !uuid.test(customerId)) return []
  try {
    parseBillingMonth(billingMonth)
  } catch {
    return null
  }
  const { data, error } = await supabaseService.rpc('gridex_list_consolidated_invoice_reviews_v1', {
    p_company_id: scope.companyId,
    p_billing_month: billingMonth,
    p_customer_id: customerId || null,
    p_after_invoice_id: afterInvoiceId && uuid.test(afterInvoiceId) ? afterInvoiceId : null,
  })
  const rows = data as Array<Partial<Review> | null> | null
  if (error || !Array.isArray(rows) || rows.length > 21 || !rows.every(row => isReview(row, selection))) return null
  return rows.map(({ companyId, customerId, customerName, invoiceId, invoiceNumber, canIssue, billingMonth, reviewHash, status, currency, totalAmount, amountToPay, sources, reviewType, invoiceFeeLocked }) => ({
    companyId, customerId, customerName, invoiceId, invoiceNumber, canIssue, billingMonth, reviewHash, status, currency, totalAmount,
    ...(reviewType ? { reviewType } : {}),
    ...(invoiceFeeLocked === true ? { invoiceFeeLocked } : {}),
    ...(amountToPay == null ? {} : { amountToPay }),
    sources: sources.map(({ underlayId, siteId, facilityReference, priceArea, periodStart, periodEnd, quantityKwh, totalAmount }) => ({
      underlayId, siteId, facilityReference, priceArea, periodStart, periodEnd, quantityKwh, totalAmount,
    })),
  }))
}

/** Inloggad person med ändringsbehörighet i det valda bolaget. Bolaget kommer aldrig från formuläret. */
export async function requireInvoiceActionScope() {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Du måste vara inloggad.')
  const companyId = await requireOperationalCompanyId(user.id)
  const actor = await requireCompanyOperationalActionAccess(companyId, ['billing_underlay.export'])
  if (actor.userId !== user.id || !uuid.test(actor.userId) || !uuid.test(companyId) ||
      (!actor.isPlatformAdmin && actor.companyId !== companyId)) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }
  await requireCompanyOperationalForWrites(companyId)
  return { user, companyId }
}

async function consolidatedInvoiceActionInput(input: { invoiceId: string; reviewHash: string }) {
  const { user, companyId } = await requireInvoiceActionScope()
  const invoiceId = input.invoiceId.toLowerCase()
  const reviewHash = input.reviewHash
  if (!uuid.test(invoiceId) ||
      !/^[0-9a-f]{64}$/.test(reviewHash)) {
    throw new Error('Fakturans granskningsuppgifter saknas. Läs om samlingsfakturan.')
  }
  return { user, companyId, invoiceId, reviewHash }
}

/** The draft's frozen term is shorter than the period that applies; the handler can update the unsent draft. */
export type ConsolidatedInvoicePaymentPeriod = { invoiceId: string; requiredDueDate: string | null; message: string }

export type ConsolidatedInvoiceCommandResult =
  | { success: true }
  | { success: false; groupError: InvoiceGroupPreparationCode }
  | { success: false; paymentPeriod: ConsolidatedInvoicePaymentPeriod }

function readPaymentPeriodTooShort(
  error: { message?: string; details?: string | null } | null | undefined, invoiceId: string,
): ConsolidatedInvoicePaymentPeriod | null {
  const message = paymentPeriodTooShortMessage(error)
  if (!message || error?.message !== INVOICE_PAYMENT_PERIOD_TOO_SHORT) return null
  let requiredDueDate: string | null = null
  try {
    const parsed = JSON.parse(error.details ?? '') as { requiredDueDate?: unknown }
    if (typeof parsed.requiredDueDate === 'string' && civilDate.test(parsed.requiredDueDate)) requiredDueDate = parsed.requiredDueDate
  } catch { /* the stable message still offers the update */ }
  return { invoiceId, requiredDueDate, message }
}

const SOURCE_BUSY = 'Underlaget ändras just nu. Försök igen om en stund.'

const paymentPeriodUpdateErrors: Record<string, string> = {
  invoice_group_review_missing: 'Samlingsfakturan finns inte i valt bolag.',
  invoice_group_review_changed: 'Samlingsfakturans underlag har ändrats. Läs om och granska fakturan igen.',
  invoice_group_not_reviewable: 'Fakturan är redan skickad eller avbruten och ändras inte.',
  invoice_payment_period_not_short: 'Utkastet har redan minst den betalningstid som gäller. Attestera det igen.',
  invoice_payment_period_update_forbidden: 'Du saknar behörighet att uppdatera fakturautkast i valt bolag.',
  invoice_group_source_busy: 'Fakturaunderlaget används just nu. Försök igen om en stund.',
  invoice_group_issuer_terms_missing: 'Utkastets betalvillkor saknas. Förbered fakturan på nytt.',
}

/**
 * Owner decision 2026-12-03: updates an unsent grouped draft to the required payment period. The database
 * re-checks billing_underlay.export, the company, the review hash and that nothing has been sent; the handler then
 * approves the updated draft normally.
 */
export async function applyRequiredPaymentPeriodForAdmin(input: { invoiceId: string; reviewHash: string }) {
  const { user, companyId, invoiceId, reviewHash } = await consolidatedInvoiceActionInput(input)
  const { data, error } = await supabaseService.rpc('gridex_apply_required_payment_period_v1', {
    p_company_id: companyId, p_invoice_id: invoiceId, p_actor: user.id, p_review_hash: reviewHash,
  })
  const receipt = data as { invoiceId?: string; reviewHash?: string; requiredDueDate?: string } | null
  if (error || receipt?.invoiceId !== invoiceId || typeof receipt.reviewHash !== 'string' || !/^[0-9a-f]{64}$/.test(receipt.reviewHash)) {
    const known = error?.message && Object.hasOwn(paymentPeriodUpdateErrors, error.message) ? paymentPeriodUpdateErrors[error.message] : null
    throw new Error(known ?? (error?.code === '40P01' ? SOURCE_BUSY : null) ?? 'Utkastet kunde inte uppdateras. Läs om samlingsfakturan.')
  }
  return { success: true, invoiceId, reviewHash: receipt.reviewHash,
    requiredDueDate: typeof receipt.requiredDueDate === 'string' && civilDate.test(receipt.requiredDueDate) ? receipt.requiredDueDate : null } as const
}

const voidErrors: Record<string, string> = {
  invoice_group_void_forbidden: 'Du saknar behörighet att makulera fakturautkast i valt bolag.',
  invoice_group_void_input_invalid: 'Ange en motivering på 5 till 1000 tecken.',
  invoice_group_review_missing: 'Samlingsfakturan finns inte i valt bolag.',
  invoice_group_review_changed: 'Samlingsfakturans underlag har ändrats. Läs om och granska fakturan igen.',
  invoice_group_not_reviewable: 'Fakturan är redan utfärdad eller skickad och kan inte makuleras.',
  invoice_group_issue_period_locked: 'Fakturaperioden är låst. Öppna perioden och makulera sedan utkastet.',
  invoice_group_period_busy: SOURCE_BUSY,
  invoice_group_source_busy: SOURCE_BUSY,
  protected_customer_handler_required: 'Kundens uppgifter är begränsade. Åtgärden kräver en handläggare med särskild behörighet.',
}

/** Makulerar ett outfärdat utkast, med eller utan låst fakturaavgift. Databasen prövar allt och släpper underlagen och priset. */
export async function voidInvoiceFeeGroupDraftForAdmin(input: { invoiceId: string; reviewHash: string; reason: string }) {
  const { user, companyId, invoiceId, reviewHash } = await consolidatedInvoiceActionInput(input)
  const { data, error } = await supabaseService.rpc('gridex_void_invoice_fee_group_draft_v1' as never, {
    p_company_id: companyId, p_invoice_id: invoiceId, p_actor_user_id: user.id, p_review_hash: reviewHash, p_reason: input.reason,
  } as never)
  if (error || (data as { invoiceId?: string } | null)?.invoiceId !== invoiceId) {
    const known = error?.message && Object.hasOwn(voidErrors, error.message) ? voidErrors[error.message] : null
    throw new Error(known ?? (error?.code === '40P01' ? SOURCE_BUSY : 'Utkastet kunde inte makuleras. Läs om samlingsfakturan.'))
  }
}

export async function approveConsolidatedInvoiceDraftForAdmin(input: { invoiceId: string; reviewHash: string }): Promise<ConsolidatedInvoiceCommandResult> {
  const { user, companyId, invoiceId, reviewHash } = await consolidatedInvoiceActionInput(input)
  const result = await supabaseService.rpc('gridex_approve_consolidated_invoice_draft_v1', {
    p_company_id: companyId,
    p_invoice_id: invoiceId,
    p_actor_user_id: user.id,
    p_review_hash: reviewHash,
  })
  const receipt = result.data as { invoiceId?: string; reviewHash?: string; approvedAt?: string } | null
  if (result.error || receipt?.invoiceId !== invoiceId || receipt.reviewHash !== reviewHash ||
      typeof receipt.approvedAt !== 'string' || !Number.isFinite(Date.parse(receipt.approvedAt))) {
    const message = result.error?.message
    if (message === 'invoice_group_review_missing') throw new Error('Samlingsfakturan finns inte i valt bolag.')
    if (message === 'invoice_group_review_changed') throw new Error('Samlingsfakturans underlag har ändrats. Läs om och granska fakturan igen.')
    if (message === 'production_offset_changed') throw new Error('Produktionen har räknats om. Förbered fakturan igen.')
    if (message === 'production_offset_plan_failed') throw new Error('Kundens produktion kunde inte räknas in. Se uppgiften om produktion och förbered fakturan igen.')
    const paymentPeriod = readPaymentPeriodTooShort(result.error, invoiceId)
    if (paymentPeriod) return { success: false, paymentPeriod } as const
    const groupError = readInvoiceGroupMutationErrorCode(result.error)
    if (groupError) return { success: false, groupError } as const
    if (result.error?.code === '40P01') throw new Error(SOURCE_BUSY)
    throw new Error('Samlingsfakturan kunde inte attesteras. Kontrollera kundens underlag och fakturauppgifter.')
  }
  return { success: true } as const
}

export async function issueConsolidatedInvoiceForAdmin(input: { invoiceId: string; reviewHash: string }): Promise<ConsolidatedInvoiceCommandResult> {
  const { user, companyId, invoiceId, reviewHash } = await consolidatedInvoiceActionInput(input)
  const { data, error } = await supabaseService.rpc('gridex_finish_consolidated_invoice_v1', {
    p_company_id: companyId, p_invoice_id: invoiceId, p_actor_user_id: user.id,
    p_review_hash: reviewHash, p_outcome: 'issued',
  })
  const receipt = data as { invoiceId?: string; reviewHash?: string; outcome?: string; invoiceNumber?: string } | null
  if (error || receipt?.invoiceId !== invoiceId || receipt.reviewHash !== reviewHash ||
      receipt.outcome !== 'issued' || typeof receipt.invoiceNumber !== 'string' || !receipt.invoiceNumber.trim()) {
    if (error?.message === 'invoice_group_issue_issuer_required') {
      throw new Error('En godkänd utfärdare och nummerserie saknas för den här fakturan.')
    }
    if (error?.message === 'invoice_group_issue_period_locked' || error?.message === 'invoice_group_period_busy') {
      throw new Error('Fakturaperioden är låst eller ändras just nu. Läs om fakturans status.')
    }
    if (error?.message === 'invoice_group_review_changed' || error?.message === 'invoice_group_issue_approval_required') {
      throw new Error('Korrekt attest saknas. Läs om och granska samlingsfakturan igen.')
    }
    // Issue revalidates the frozen sources before the period check: an approval given before the 20-day rule
    // fails as issuer terms missing. The update command itself refuses any draft whose term is not short.
    const paymentPeriod = readPaymentPeriodTooShort(error, invoiceId) ??
      (error?.message === 'invoice_group_issuer_terms_missing'
        ? { invoiceId, requiredDueDate: null, message: 'Fakturans betalvillkor uppfyller inte det som gäller. Uppdatera utkastet till krävd förfallodag och attestera igen.' }
        : null)
    if (paymentPeriod) return { success: false, paymentPeriod } as const
    if (error?.code === '23514' && error.message === 'price_timeline_invoice_review_required') {
      throw new Error('Prisunderlaget har ändrats. Läs om och granska prisperioderna igen.')
    }
    const groupError = readInvoiceGroupMutationErrorCode(error)
    if (groupError) return { success: false, groupError } as const
    if (error?.code === '40P01') throw new Error(SOURCE_BUSY)
    throw new Error('Utfärdandekvittot kunde inte bekräftas. Läs om fakturans status.')
  }
  return { success: true } as const
}
