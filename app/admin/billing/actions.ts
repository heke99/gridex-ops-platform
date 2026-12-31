'use server'

import { InvoiceProviderConfigError, requireTenantInvoiceProvider } from '@/lib/billing/providers/registry'
import { MonthIncompleteError } from '@/lib/billing/monthIncomplete'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation/uuid'
import { restartBillingPermissions } from '@/lib/billing/monthRecovery'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { approveAndSendReadyInvoicesForMonth } from '@/lib/billing/invoiceApprovedDispatch'
import { InvoiceApprovalSelectionChangedError } from '@/lib/billing/invoiceApprovalSelection'
import { parseBillingMonth } from '@/lib/time/stockholm'
import { readSubmittedBillingMonth } from './billingMonthForm'
import {
  applyRequiredPaymentPeriodForAdmin, approveConsolidatedInvoiceDraftForAdmin, issueConsolidatedInvoiceForAdmin, voidInvoiceFeeGroupDraftForAdmin,
  type ConsolidatedInvoicePaymentPeriod,
} from '@/lib/billing/consolidatedInvoiceAdmin'
import type { InvoiceGroupPreparationCode } from '@/lib/billing/invoiceGroupPreparationFeedback'

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim()
}

function exactApprovalField(formData: FormData, name: string, expected: string) {
  const values = formData.getAll(name)
  return values.length === 1 && values[0] === expected
}

function redirectToReviewChangedInvoiceScope(billingMonth: string): never {
  const query = new URLSearchParams({ month: billingMonth, approval_scope_changed: '1' })
  redirect(`/admin/billing?${query.toString()}`)
}

function redirectToChangedApprovalSelection(billingMonth: string): never {
  // OPS-1811-08: a 409 conflict. The shown selection is no longer the one the server would approve.
  const query = new URLSearchParams({ month: billingMonth, approval_selection_changed: '1' })
  redirect(`/admin/billing?${query.toString()}`)
}

/** Shared guard: the rendered company, actor and invoice path must still be the active ones. */
async function readInvoiceMonthCommandScope(formData: FormData) {
  const actor = await requireAdminActionAccess(['billing_underlay.export'])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) throw new Error('Välj ett bolag innan du godkänner fakturor.')
  const billingMonth = readSubmittedBillingMonth(formData, { trimWhitespace: true })
  if (!billingMonth) redirect('/admin/billing?approval_month_invalid=1')
  if (!exactApprovalField(formData, 'expected_company_id', companyId)
      || !exactApprovalField(formData, 'expected_actor_user_id', actor.userId)) {
    redirectToReviewChangedInvoiceScope(billingMonth)
  }
  await requireCompanyOperationalForWrites(companyId)
  const supabase = await createSupabaseServerClient()

  const company = await supabase
    .from('companies')
    .select('billing_provider_environment,invoice_export_target_system')
    .eq('id', companyId)
    .maybeSingle()
  if (company.error) throw company.error
  if (!company.data) throw new Error('Välj ett bolag först.')
  const { environment, provider } = requireTenantInvoiceProvider(company.data)
  if (!exactApprovalField(formData, 'expected_provider', provider)
      || !exactApprovalField(formData, 'expected_environment', environment)) {
    redirectToReviewChangedInvoiceScope(billingMonth)
  }
  return { actor, companyId, billingMonth, provider, environment }
}

export async function restartMonthlyBillingAction(formData: FormData) {
  const { actor, companyId, billingMonth } = await readInvoiceMonthCommandScope(formData)
  const authorized = await requireCompanyOperationalActionAccess(companyId, restartBillingPermissions)
  const retryRunId = value(formData, 'retry_run_id')
  if (authorized.userId !== actor.userId || !isUuid(retryRunId) || !exactApprovalField(formData, 'retry_run_id', retryRunId))
    redirectToReviewChangedInvoiceScope(billingMonth)
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  const result = await runMonthlyBillingAutomationForCompany({ companyId, billingMonth, actorUserId: actor.userId, retryRunId })
    .catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'automation_already_running')
        redirect(`/admin/billing?month=${billingMonth}&month_incomplete=1`)
      throw error
    })
  revalidatePath('/admin/billing')
  redirect(`/admin/billing?month=${billingMonth}&${result.status === 'failed' ? 'month_incomplete' : 'prepared'}=1`)
}

/**
 * Preparation is its own command. It may create new drafts from meter values
 * that arrived after the page was shown; those drafts are only approved after
 * they have been shown in a later view.
 */
export async function prepareInvoiceDraftsAction(formData: FormData) {
  const { actor, companyId, billingMonth, provider, environment } = await readInvoiceMonthCommandScope(formData)
  const preparation = await prepareInvoiceDraftsForReview({
    companyId,
    billingMonth,
    environment,
    provider,
    actorUserId: actor.userId,
  }).catch((error: unknown) => {
    if (error instanceof MonthIncompleteError) redirect(`/admin/billing?month=${billingMonth}&month_incomplete=1`)
    throw error
  })
  revalidatePath('/admin/billing')
  const query = new URLSearchParams({ month: billingMonth, prepared: '1' })
  if (preparation?.created !== undefined) {
    query.set('draft_created', String(preparation.created))
    query.set('draft_existing', String(preparation.alreadyPrepared))
    query.set('draft_blocked', String(preparation.blocked))
    query.set('draft_failed', String(preparation.failed))
  }
  for (const reason of preparation?.groupErrorCodes ?? []) query.append('group_error', reason)
  redirect(`/admin/billing?${query.toString()}`)
}

export async function approveAndSendReadyInvoicesAction(formData: FormData) {
  const { actor, companyId, billingMonth, provider, environment } = await readInvoiceMonthCommandScope(formData)
  // OPS-1811-08: the command names the exact selection that was shown.
  const shown = formData.getAll('approval_selection_sha256')
  const reviewedSelectionSha256 = shown.length === 1 && typeof shown[0] === 'string' && /^[0-9a-f]{64}$/.test(shown[0]) ? shown[0] : null
  if (!reviewedSelectionSha256) redirectToChangedApprovalSelection(billingMonth)

  const result = await approveAndSendReadyInvoicesForMonth({
    companyId,
    billingMonth,
    actorUserId: actor.userId,
    reviewedSelectionSha256,
    expectedPath: { provider, environment },
  }).catch((error: unknown) => {
    if (error instanceof InvoiceProviderConfigError && error.code === 'invoice_batch_provider_scope_changed') {
      redirectToReviewChangedInvoiceScope(billingMonth)
    }
    if (error instanceof InvoiceApprovalSelectionChangedError) redirectToChangedApprovalSelection(billingMonth)
    throw error
  })
  revalidatePath('/admin/billing')
  revalidatePath('/admin/customers')
  const query = new URLSearchParams({
    month: billingMonth,
    sent: String(result.sent),
    failed: String(result.failed),
    approved: String(result.approved),
  })
  if (result.approveOnly) query.set('mode', 'file')
  if (result.approvalBusy > 0) query.set('approval_busy', String(result.approvalBusy))
  if (result.approvalPriceReview > 0) query.set('approval_price_review', String(result.approvalPriceReview))
  if (result.approvalCorrectionReview > 0) query.set('approval_correction_review', String(result.approvalCorrectionReview))
  if (result.approvalProviderReview > 0) query.set('approval_provider_review', String(result.approvalProviderReview))
  if (result.dispatchFrozen) query.set('dispatch_frozen', String(result.dispatchFrozen))
  if (result.restrictedReview) query.set('restricted_review', String(result.restrictedReview))
  redirect(`/admin/billing?${query.toString()}`)
}

function showConsolidatedInvoiceConflict(formData: FormData, groupError: InvoiceGroupPreparationCode): never {
  const query = new URLSearchParams({ group_error: groupError })
  if (groupError === 'invoice_fee_locked') query.set('fee_invoice', value(formData, 'invoice_id'))
  try {
    query.set('month', parseBillingMonth(value(formData, 'billing_month')).value)
  } catch {
    // Older or invalid form context uses the billing page's current month.
  }
  redirect(`/admin/billing?${query.toString()}`)
}

function withSubmittedMonth(formData: FormData, query: URLSearchParams) {
  try {
    query.set('month', parseBillingMonth(value(formData, 'billing_month')).value)
  } catch {
    // Older or invalid form context uses the billing page's current month.
  }
  return query
}

/** Owner decision 2026-12-03: show the required due date and offer to update the unsent draft. */
function showPaymentPeriodTooShort(formData: FormData, paymentPeriod: ConsolidatedInvoicePaymentPeriod): never {
  const query = new URLSearchParams({ payment_period_invoice: paymentPeriod.invoiceId })
  if (paymentPeriod.requiredDueDate) query.set('payment_period_due', paymentPeriod.requiredDueDate)
  redirect(`/admin/billing?${withSubmittedMonth(formData, query).toString()}`)
}

export async function approveConsolidatedInvoiceDraftAction(formData: FormData) {
  const receipt = await approveConsolidatedInvoiceDraftForAdmin({
    invoiceId: value(formData, 'invoice_id'), reviewHash: value(formData, 'review_hash'),
  })
  if (receipt.success === false) {
    if ('paymentPeriod' in receipt) showPaymentPeriodTooShort(formData, receipt.paymentPeriod)
    showConsolidatedInvoiceConflict(formData, receipt.groupError)
  }
  revalidatePath('/admin/billing')
  return receipt
}

export async function issueConsolidatedInvoiceAction(formData: FormData): Promise<void> {
  const receipt = await issueConsolidatedInvoiceForAdmin({
    invoiceId: value(formData, 'invoice_id'), reviewHash: value(formData, 'review_hash'),
  })
  if (receipt.success === false) {
    if ('paymentPeriod' in receipt) showPaymentPeriodTooShort(formData, receipt.paymentPeriod)
    showConsolidatedInvoiceConflict(formData, receipt.groupError)
  }
  revalidatePath('/admin/billing')
}

/** Makulerar utkastet med låst fakturaavgift. Månaden kan sedan räknas om och ett nytt utkast skapas. */
export async function voidInvoiceFeeGroupDraftAction(formData: FormData): Promise<void> {
  await voidInvoiceFeeGroupDraftForAdmin({
    invoiceId: value(formData, 'invoice_id'), reviewHash: value(formData, 'review_hash'), reason: value(formData, 'reason'),
  })
  revalidatePath('/admin/billing')
  redirect(`/admin/billing?${withSubmittedMonth(formData, new URLSearchParams({ fee_draft_voided: '1' })).toString()}`)
}

/** Updates the unsent draft to the required payment period; the handler then approves it again. */
export async function applyRequiredPaymentPeriodAction(formData: FormData): Promise<void> {
  const receipt = await applyRequiredPaymentPeriodForAdmin({
    invoiceId: value(formData, 'invoice_id'), reviewHash: value(formData, 'review_hash'),
  })
  revalidatePath('/admin/billing')
  const query = new URLSearchParams({ payment_period_updated: receipt.invoiceId })
  redirect(`/admin/billing?${withSubmittedMonth(formData, query).toString()}`)
}
