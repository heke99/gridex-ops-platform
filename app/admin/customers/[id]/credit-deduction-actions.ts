'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  approveCreditNoteDeduction,
  CREDIT_DEDUCTION_APPROVAL_PERMISSION,
  CreditDeductionApprovalError,
  withdrawCreditNoteDeduction,
} from '@/lib/billing/creditDeductionApproval'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'

// QB22 (owner decision 2026-12-20): staff approve, after review, the deduction of a credit note whose original the
// invoice provider credited, or withdraw that approval while nothing is allocated. The acting user needs the credit
// decision right in the company the customer belongs to; the database checks it again with the actor's id.

export type CreditDeductionActionState = { status: 'idle' | 'success' | 'error'; message: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The acting user and the customer's company. Staff act in their selected company only; a platform admin acts in
 * the company the card was rendered for. The customer must belong to that company.
 */
async function authorize(formData: FormData) {
  const customerId = field(formData, 'customer_id')
  const creditNoteId = field(formData, 'credit_note_id')
  const cardCompanyId = field(formData, 'company_id')
  if (![customerId, creditNoteId, cardCompanyId].every(value => UUID.test(value))) {
    throw new CreditDeductionApprovalError('input_invalid', 'Kreditnotan hittades inte för kunden.')
  }
  const base = await requireAdminActionAccess([CREDIT_DEDUCTION_APPROVAL_PERMISSION])
  const scope = await resolveAdminTenantReadScope(base)
  const companyId = scope.companyId ?? (scope.isPlatformAdmin ? cardCompanyId : null)
  if (!companyId || companyId.toLowerCase() !== cardCompanyId.toLowerCase()) {
    throw new CreditDeductionApprovalError('company_mismatch', 'Välj kundens bolag innan du godkänner avdraget.')
  }
  const guard = await requireCompanyOperationalActionAccess(companyId, [CREDIT_DEDUCTION_APPROVAL_PERMISSION])
  const customer = await tenantSelect(companyId, 'customers', 'id').eq('id', customerId).maybeSingle()
  if (customer.error) throw customer.error
  if (!customer.data) throw new CreditDeductionApprovalError('note_missing', 'Kreditnotan hittades inte för kunden.')
  return { companyId, customerId, creditNoteId, userId: guard.userId }
}

function errorState(error: unknown): CreditDeductionActionState {
  if (error instanceof CreditDeductionApprovalError) return { status: 'error', message: error.message }
  if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
    return { status: 'error', message: 'Du saknar behörighet att godkänna kreditavdrag i bolaget.' }
  }
  console.error('credit_deduction_action_failed', { code: (error as { code?: unknown })?.code ?? null })
  return { status: 'error', message: 'Godkännandet kunde inte sparas. Läs om kundkortet och försök igen.' }
}

export async function approveCreditDeductionAction(
  _previous: CreditDeductionActionState,
  formData: FormData,
): Promise<CreditDeductionActionState> {
  try {
    if (formData.get('confirm') !== 'yes') {
      return { status: 'error', message: 'Bekräfta att fallet är granskat och att avdraget ska göras.' }
    }
    const { companyId, customerId, creditNoteId, userId } = await authorize(formData)
    const receipt = await approveCreditNoteDeduction({
      companyId, customerId, creditNoteId, actorUserId: userId, reason: formData.get('reason'),
    })
    revalidatePath(`/admin/customers/${customerId}`)
    return {
      status: 'success',
      message: receipt.existing
        ? 'Kreditnotan var redan godkänd för avdrag.'
        : 'Kreditnotan är godkänd för avdrag och dras på kundens nästa faktura.',
    }
  } catch (error) {
    return errorState(error)
  }
}

export async function withdrawCreditDeductionAction(
  _previous: CreditDeductionActionState,
  formData: FormData,
): Promise<CreditDeductionActionState> {
  try {
    const { companyId, customerId, creditNoteId, userId } = await authorize(formData)
    const receipt = await withdrawCreditNoteDeduction({
      companyId, customerId, creditNoteId, actorUserId: userId, reason: formData.get('reason'),
    })
    revalidatePath(`/admin/customers/${customerId}`)
    return {
      status: 'success',
      message: receipt.existing ? 'Det fanns inget godkännande att ångra.' : 'Godkännandet är ångrat. Kreditnotan väntar på granskning.',
    }
  } catch (error) {
    return errorState(error)
  }
}
