'use server'

// The customer changes the payment method in Mina sidor. The user comes from the sign-in and the customer
// must be one the session owns; the shared command checks the same again in the database.
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { CustomerPaymentMethodError } from '@/lib/billing/paymentMethods/customerPaymentMethod'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { changePortalPaymentMethod } from '@/lib/customer-portal/portalPaymentMethod'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const PAGE = '/portal/betalsatt'

function outcome(error: unknown): string {
  if (error instanceof CustomerPaymentMethodError) {
    if (error.code === 'payment_method_not_offered') return 'erbjuds-inte'
    if (error.code === 'payment_method_version_conflict' || error.code === 'payment_method_state_conflict') return 'andrat'
    if (error.code === 'payment_method_customer_not_found' || error.code === 'payment_method_not_authorized') return 'saknas'
    if (error.code === 'payment_method_input_invalid') return 'valj'
  }
  return 'fel'
}

export async function changePortalPaymentMethodAction(formData: FormData): Promise<void> {
  const client = await createSupabaseServerClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (!user || userError) redirect(`/login?next=${encodeURIComponent(PAGE)}`)
  let target: string
  try {
    const result = await changePortalPaymentMethod({
      context: await getCustomerPortalContext(),
      portalUserId: user.id,
      customerId: formData.get('customer_id'),
      method: formData.get('method'),
      expectedVersion: formData.get('expected_version'),
      requestId: formData.get('request_id'),
    })
    target = result.unchanged ? 'redan' : result.status === 'active' ? 'avbrutet' : result.status === 'awaiting_consent' ? 'medgivande' : 'klar'
  } catch (error) {
    target = outcome(error)
  }
  revalidatePath(PAGE)
  redirect(`${PAGE}?byte=${target}`)
}
