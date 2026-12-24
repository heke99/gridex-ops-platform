'use server'
// r4456: AV05
// Registrerar och avslutar bolagets överenskommelser med nätföretag om H. Registreringen ger ingen rätt att sända:
// originalet måste också lämnas in och godkännas av en annan person.
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { BILATERAL_AGREEMENT_TEXT, registerBilateralAgreement, withdrawBilateralAgreement } from '@/lib/ediel/production/bilateralAgreements'
import { userFacingMessage } from '@/lib/http/userMessage'
import { supabaseService } from '@/lib/supabase/service'
import { strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

export type BilateralAgreementResult = { error: string } | { saved: string } | null
const PERMISSIONS = { allOf: ['communication.write', 'contracts.read', 'metering.write'] }
const PAGE = '/admin/ediel/bilateral-prodat-sources'
const value = (form: FormData, key: string) => { const entry = form.get(key); return typeof entry === 'string' ? entry.trim() : '' }
const day = (text: string) => { try { return strictIsoDate(text) } catch { return null } }
const failed = (error: unknown): BilateralAgreementResult => ({ error: userFacingMessage(error, { context: 'bilateral_agreement', known: BILATERAL_AGREEMENT_TEXT,
  fallback: 'Överenskommelsen kunde inte sparas. Försök igen, eller kontakta drift om felet kvarstår.' }) })

export async function registerBilateralAgreementAction(_previous: BilateralAgreementResult, form: FormData): Promise<BilateralAgreementResult> {
  const guard = await requireAdminActionAccess(PERMISSIONS)
  try {
    if (!guard.companyId) return { error: 'Välj ett bolag först.' }
    const gridOwnerId = value(form, 'grid_owner_id'), kind = value(form, 'kind'), agreed = value(form, 'agreed')
    const firstDay = day(value(form, 'first_day')), last = value(form, 'last_day'), lastDay = last ? day(last) : null
    const sourceReference = value(form, 'source_reference')
    if (!isUuid(gridOwnerId) || (kind !== 'normal_start_h' && kind !== 'own_end_h') || (agreed !== 'yes' && agreed !== 'no')
      || !firstDay || (last && !lastDay) || !sourceReference) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_invalid }
    // Nätägarens rad avgör test eller produktion. Den läses alltid inom det egna bolaget.
    const { data: owner, error } = await supabaseService.from('grid_owners').select('environment').eq('company_id', guard.companyId).eq('id', gridOwnerId).maybeSingle()
    if (error) throw error
    const environment = owner?.environment
    if (environment !== 'test' && environment !== 'production') return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_invalid }
    await registerBilateralAgreement({ companyId: guard.companyId, actorUserId: guard.userId, environment, gridOwnerId, kind, firstDay, lastDay, sourceReference,
      consequence: agreed === 'no' ? 'not_agreed' : kind === 'normal_start_h' ? 'start_supply' : 'end_supply' })
    revalidatePath(PAGE)
    return { saved: 'Överenskommelsen är registrerad. Lämna nu in originalet, och låt en annan person granska det.' }
  } catch (error) { return failed(error) }
}

export async function withdrawBilateralAgreementAction(_previous: BilateralAgreementResult, form: FormData): Promise<BilateralAgreementResult> {
  const guard = await requireAdminActionAccess(PERMISSIONS)
  try {
    if (!guard.companyId) return { error: 'Välj ett bolag först.' }
    const agreementId = value(form, 'agreement_id'), reason = value(form, 'reason')
    if (!isUuid(agreementId)) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_not_found }
    if (!reason) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_reason_required }
    await withdrawBilateralAgreement({ companyId: guard.companyId, actorUserId: guard.userId, agreementId, reason })
    revalidatePath(PAGE)
    return { saved: 'Överenskommelsen är avslutad. Z03 med H som väntar i kö skickas inte.' }
  } catch (error) { return failed(error) }
}
