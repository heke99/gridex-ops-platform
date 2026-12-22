'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  createManualInvoiceLine, decideManualInvoiceLine, includeManualInvoiceLineInDraft, MANUAL_LINE_ATTEST_PERMISSION,
  MANUAL_LINE_WRITE_PERMISSION, ManualInvoiceLineError, withdrawManualInvoiceLine,
} from '@/lib/billing/manualInvoiceLines'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'

// Manual invoice lines on the customer card. Staff act in their selected company only; a platform admin acts in the
// company the card was rendered for. The database checks the actor's right, four eyes and the invoice state again.

export type ManualLineActionState = { status: 'idle' | 'success' | 'error'; message: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REOPENED = 'Fakturautkastet är återkallat. Förbered fakturan igen under Fakturering.'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

async function authorize(formData: FormData, permission: string) {
  const customerId = field(formData, 'customer_id')
  const cardCompanyId = field(formData, 'company_id')
  if (!UUID.test(customerId) || !UUID.test(cardCompanyId)) throw new ManualInvoiceLineError('input', 'Kunden hittades inte.')
  const base = await requireAdminActionAccess([permission])
  const scope = await resolveAdminTenantReadScope(base)
  const companyId = scope.companyId ?? (scope.isPlatformAdmin ? cardCompanyId : null)
  if (!companyId || companyId.toLowerCase() !== cardCompanyId.toLowerCase()) {
    throw new ManualInvoiceLineError('company', 'Välj kundens bolag först.')
  }
  const guard = await requireCompanyOperationalActionAccess(companyId, [permission])
  const customer = await tenantSelect(companyId, 'customers', 'id').eq('id', customerId).maybeSingle()
  if (customer.error) throw customer.error
  if (!customer.data) throw new ManualInvoiceLineError('customer', 'Kunden hittades inte.')
  return { companyId, customerId, actorUserId: guard.userId }
}

async function run(formData: FormData, permission: string,
  command: (target: Awaited<ReturnType<typeof authorize>>) => Promise<string>): Promise<ManualLineActionState> {
  try {
    const target = await authorize(formData, permission)
    const message = await command(target)
    revalidatePath(`/admin/customers/${target.customerId}`)
    revalidatePath('/admin/billing')
    return { status: 'success', message }
  } catch (error) {
    if (error instanceof ManualInvoiceLineError) return { status: 'error', message: error.message }
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return { status: 'error', message: 'Du saknar behörighet till manuella fakturarader i bolaget.' }
    }
    console.error('manual_invoice_line_action_failed', { code: (error as { code?: unknown })?.code ?? null })
    return { status: 'error', message: 'Raden kunde inte sparas. Läs om kundkortet och försök igen.' }
  }
}

export async function createManualInvoiceLineAction(_previous: ManualLineActionState, formData: FormData): Promise<ManualLineActionState> {
  return run(formData, MANUAL_LINE_WRITE_PERMISSION, async target => {
    const result = await createManualInvoiceLine({
      ...target, contractId: field(formData, 'contract_id'), requestKey: field(formData, 'request_key'), kind: field(formData, 'kind'),
      description: field(formData, 'description'), amountExVat: field(formData, 'amount_ex_vat'), vatRate: field(formData, 'vat_rate'),
      reason: field(formData, 'reason'), feeType: field(formData, 'kind') === 'fee' ? field(formData, 'fee_type') || null : null,
      supportReference: field(formData, 'support_reference') || null,
    })
    return result.existing ? 'Raden var redan sparad.' : 'Raden är sparad och väntar på att en annan person attesterar den.'
  })
}

export async function decideManualInvoiceLineAction(_previous: ManualLineActionState, formData: FormData): Promise<ManualLineActionState> {
  return run(formData, MANUAL_LINE_ATTEST_PERMISSION, async target => {
    const decision = field(formData, 'decision')
    if (decision !== 'approved' && decision !== 'rejected') throw new ManualInvoiceLineError('input', 'Välj att attestera eller avslå raden.')
    await decideManualInvoiceLine({ ...target, lineId: field(formData, 'line_id'), decision, reason: field(formData, 'reason') || null })
    return decision === 'approved' ? 'Raden är attesterad och följer med på nästa faktura som förbereds för avtalet.' : 'Raden är avslagen.'
  })
}

export async function withdrawManualInvoiceLineAction(_previous: ManualLineActionState, formData: FormData): Promise<ManualLineActionState> {
  return run(formData, MANUAL_LINE_WRITE_PERMISSION, async target => {
    const result = await withdrawManualInvoiceLine({ ...target, lineId: field(formData, 'line_id'), reason: field(formData, 'reason') })
    return result.draftReopened ? `Raden är ångrad. ${REOPENED}` : 'Raden är ångrad.'
  })
}

export async function includeManualInvoiceLineAction(_previous: ManualLineActionState, formData: FormData): Promise<ManualLineActionState> {
  return run(formData, MANUAL_LINE_WRITE_PERMISSION, async target => {
    await includeManualInvoiceLineInDraft({ ...target, lineId: field(formData, 'line_id') })
    return `${REOPENED} Raden följer då med.`
  })
}
