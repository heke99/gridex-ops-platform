'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { isPaymentMethod, PAYMENT_METHOD_LABELS } from '@/lib/billing/paymentMethods/catalog'
import {
  acknowledgePaymentMethodSync,
  CustomerPaymentMethodError,
  maskedConsentReference,
  recordPaymentMethodConsent,
  requestCustomerPaymentMethod,
} from '@/lib/billing/paymentMethods/customerPaymentMethod'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

// Staff change a customer's payment method on the customer card. The right is the one for the customer's
// other master data; the database checks the actor, the customer's company and the version again.

export type PaymentMethodActionState = { status: 'idle' | 'success' | 'error'; message: string }

const PERMISSION = 'masterdata.write'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Staff act in their selected company only; a platform admin in the company the card was rendered for. */
async function authorize(formData: FormData) {
  const customerId = field(formData, 'customer_id')
  const cardCompanyId = field(formData, 'company_id')
  const expectedVersion = Number(field(formData, 'expected_version') || NaN)
  if (!isUuid(customerId) || !isUuid(cardCompanyId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw new CustomerPaymentMethodError('payment_method_input_invalid')
  }
  const base = await requireAdminActionAccess([PERMISSION])
  const scope = await resolveAdminTenantReadScope(base)
  const companyId = scope.companyId ?? (scope.isPlatformAdmin ? cardCompanyId : null)
  if (!companyId || companyId.toLowerCase() !== cardCompanyId.toLowerCase()) throw new CustomerPaymentMethodError('payment_method_customer_not_found')
  const guard = await requireCompanyOperationalActionAccess(companyId, [PERMISSION])
  return { companyId, customerId, expectedVersion, userId: guard.userId }
}

function errorState(error: unknown): PaymentMethodActionState {
  if (error instanceof CustomerPaymentMethodError) return { status: 'error', message: error.message }
  if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
    return { status: 'error', message: 'Du saknar behörighet att ändra kundens betalsätt.' }
  }
  console.error('payment_method_action_failed', { code: (error as { code?: unknown })?.code ?? null })
  return { status: 'error', message: 'Betalsättet kunde inte sparas. Läs om kundkortet och försök igen.' }
}

export async function changeCustomerPaymentMethodAction(
  _previous: PaymentMethodActionState, formData: FormData,
): Promise<PaymentMethodActionState> {
  try {
    const method = field(formData, 'method')
    const requestId = field(formData, 'request_id')
    if (!isPaymentMethod(method)) return { status: 'error', message: 'Välj ett betalsätt.' }
    if (!isUuid(requestId)) throw new CustomerPaymentMethodError('payment_method_input_invalid')
    const { companyId, customerId, expectedVersion, userId } = await authorize(formData)
    const result = await requestCustomerPaymentMethod({
      companyId, customerId, method, expectedVersion, actor: { channel: 'ops', userId },
      idempotencyKey: `ops:${customerId}:${userId}:${requestId}`,
    })
    revalidatePath(`/admin/customers/${customerId}`)
    const label = PAYMENT_METHOD_LABELS[result.method]
    if (result.unchanged) return { status: 'success', message: `${label} är redan valt.` }
    if (result.status === 'active') return { status: 'success', message: `Bytet är avbrutet. ${label} gäller som tidigare.` }
    return {
      status: 'success',
      message: result.status === 'awaiting_consent'
        ? 'Autogiro är begärt. Hämta kundens skriftliga eller elektroniska medgivande och registrera det här innan något ändras hos leverantören.'
        : `${label} är begärt. Ändra hos fakturaleverantören och kvittera här. Det tidigare betalsättet gäller tills dess.`,
    }
  } catch (error) {
    return errorState(error)
  }
}

export async function recordPaymentMethodConsentAction(
  _previous: PaymentMethodActionState, formData: FormData,
): Promise<PaymentMethodActionState> {
  try {
    const outcome = field(formData, 'outcome')
    const form = field(formData, 'consent_form')
    const givenOn = field(formData, 'consent_given_on')
    const changeId = field(formData, 'change_id')
    if ((outcome !== 'confirmed' && outcome !== 'refused') || !isUuid(changeId)) throw new CustomerPaymentMethodError('payment_method_input_invalid')
    if (outcome === 'confirmed' && ((form !== 'written' && form !== 'electronic') || !/^\d{4}-\d{2}-\d{2}$/.test(givenOn))) {
      throw new CustomerPaymentMethodError('payment_method_consent_invalid')
    }
    const referenceMasked = outcome === 'confirmed' ? maskedConsentReference(field(formData, 'reference_last')) : null
    const { companyId, customerId, expectedVersion, userId } = await authorize(formData)
    await recordPaymentMethodConsent({
      companyId, customerId, changeId, expectedVersion, actorUserId: userId, outcome,
      form: outcome === 'confirmed' ? form as 'written' | 'electronic' : null,
      givenOn: outcome === 'confirmed' ? givenOn : null, referenceMasked,
    })
    revalidatePath(`/admin/customers/${customerId}`)
    return {
      status: 'success',
      message: outcome === 'confirmed'
        ? 'Medgivandet är registrerat. Lägg upp autogirot hos fakturaleverantören och kvittera här.'
        : 'Kunden lämnade inget medgivande. Det tidigare betalsättet gäller.',
    }
  } catch (error) {
    return errorState(error)
  }
}

export async function acknowledgePaymentMethodAction(
  _previous: PaymentMethodActionState, formData: FormData,
): Promise<PaymentMethodActionState> {
  try {
    const outcome = field(formData, 'outcome')
    const changeId = field(formData, 'change_id')
    if ((outcome !== 'done' && outcome !== 'failed') || !isUuid(changeId)) throw new CustomerPaymentMethodError('payment_method_input_invalid')
    if (outcome === 'done' && formData.get('confirm') !== 'yes') {
      return { status: 'error', message: 'Bekräfta att betalsättet är ändrat hos fakturaleverantören.' }
    }
    const { companyId, customerId, expectedVersion, userId } = await authorize(formData)
    await acknowledgePaymentMethodSync({
      companyId, customerId, changeId, expectedVersion, actorUserId: userId, outcome, note: field(formData, 'note') || null,
    })
    revalidatePath(`/admin/customers/${customerId}`)
    return {
      status: 'success',
      message: outcome === 'done' ? 'Kvitterat. Det nya betalsättet gäller från i dag.' : 'Sparat. Bytet blev inte av och det tidigare betalsättet gäller.',
    }
  } catch (error) {
    return errorState(error)
  }
}
