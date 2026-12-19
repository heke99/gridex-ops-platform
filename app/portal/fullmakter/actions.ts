'use server'

// Samlad åtgärdsplan 2026-12-19, row 13v: the customer revokes a fullmakt from
// Mina fullmakter. The user comes from the sign-in; the fullmakt must belong to
// a customer the session owns in its company (revokePortalPowerOfAttorney), and
// the shared revocation command records it as the customer's own.
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { revokePortalPowerOfAttorney } from '@/lib/customer-portal/portalPowersOfAttorney'
import { PoaRevocationError } from '@/lib/customers/poaRevocation'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/portal/fullmakter'

function outcome(error: unknown): string {
  if (error instanceof PoaRevocationError) {
    if (error.code === 'power_of_attorney_ended') return 'avslutad'
    if (error.code === 'poa_not_found') return 'saknas'
    if (error.code === 'poa_revocation_reason_too_long') return 'skal'
  }
  return 'fel'
}

export async function revokePortalPowerOfAttorneyAction(formData: FormData): Promise<void> {
  const powerOfAttorneyId = formData.get('power_of_attorney_id')
  if (typeof powerOfAttorneyId !== 'string' || !isUuid(powerOfAttorneyId)) redirect(`${PAGE}?aterkallelse=saknas`)
  // Revoking is a legal act: the customer confirms it explicitly.
  if (formData.get('confirm') !== 'ja') redirect(`${PAGE}?aterkallelse=bekrafta`)
  const reasonValue = formData.get('reason')
  const reason = typeof reasonValue === 'string' ? reasonValue.trim() : ''
  if (reason.length > 1000) redirect(`${PAGE}?aterkallelse=skal`)
  const client = await createSupabaseServerClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (!user || userError) redirect(`/login?next=${encodeURIComponent(PAGE)}`)
  let target: string
  try {
    const context = await getCustomerPortalContext()
    const result = await revokePortalPowerOfAttorney({ context, portalUserId: user.id, powerOfAttorneyId, reason: reason || null })
    target = `${PAGE}?aterkallelse=${result.replayed ? 'redan' : 'klar'}`
  } catch (error) {
    target = `${PAGE}?aterkallelse=${outcome(error)}`
  }
  revalidatePath(PAGE)
  redirect(target)
}
