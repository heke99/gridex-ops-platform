'use server'
// r4456: AV05
// Väljer H (Z25) på ett byte, eller tar tillbaka valet. Databasen sparar H bara när en gällande överenskommelse täcker bytet.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveSwitchRuntimeEnvironment } from '@/lib/ediel/flows/switchEnvironment'
import { BILATERAL_AGREEMENT_TEXT, chooseBilateralSwitch } from '@/lib/ediel/production/bilateralAgreements'
import { userFacingMessage } from '@/lib/http/userMessage'
import { getSupplierSwitchRequestById } from '@/lib/operations/db'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

export type BilateralSwitchResult = { error: string } | { saved: 'H' | 'removed' } | null

export async function chooseBilateralSwitchAction(_previous: BilateralSwitchResult, form: FormData): Promise<BilateralSwitchResult> {
  const guard = await requireAdminActionAccess({ allOf: ['switching.write', 'communication.write', 'contracts.read', 'metering.write'] })
  try {
    const switchRequestId = form.get('switch_request_id'), choice = form.get('choice')
    // Läses med användarens egen åtkomst. Ett ärende som användaren inte får se finns inte här.
    const request = typeof switchRequestId === 'string' && isUuid(switchRequestId)
      ? await getSupplierSwitchRequestById(await createSupabaseServerClient(), switchRequestId) : null
    if (!request) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_switch_not_found }
    if (choice !== 'use' && choice !== 'remove') return { error: BILATERAL_AGREEMENT_TEXT.bilateral_switch_choice_invalid }
    const companyId = await assertCompanyAccessForGuard(request.company_id, guard)
    await chooseBilateralSwitch({ companyId, actorUserId: guard.userId, switchRequestId: request.id, use: choice === 'use',
      environment: await resolveSwitchRuntimeEnvironment({ companyId }) })
    revalidatePath(`/admin/operations/switches/${request.id}`)
    return { saved: choice === 'use' ? 'H' : 'removed' }
  } catch (error) {
    return { error: userFacingMessage(error, { context: 'bilateral_switch_choice', known: BILATERAL_AGREEMENT_TEXT, fallback: 'Valet kunde inte sparas. Försök igen, eller kontakta drift om felet kvarstår.' }) }
  }
}
