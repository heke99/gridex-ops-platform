'use server'
// r4456: AV05
// Registrerar, godkänner och återkallar bolagets avtal med nätföretag om eget Z03 med H. Ett registrerat avtal är
// avstängt. Bara en superadmin kan slå på det, och databasen prövar det en gång till.
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { approveBilateralAgreement, BILATERAL_AGREEMENT_TEXT, registerBilateralAgreement, withdrawBilateralAgreement } from '@/lib/ediel/production/bilateralAgreements'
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
  fallback: 'Avtalet kunde inte sparas. Försök igen, eller kontakta drift om felet kvarstår.' }) })

export async function registerBilateralAgreementAction(_previous: BilateralAgreementResult, form: FormData): Promise<BilateralAgreementResult> {
  const guard = await requireAdminActionAccess(PERMISSIONS)
  try {
    if (!guard.companyId) return { error: 'Välj ett bolag först.' }
    const gridOwnerId = value(form, 'grid_owner_id'), sourceReference = value(form, 'source_reference')
    const firstDay = day(value(form, 'first_day')), last = value(form, 'last_day'), lastDay = last ? day(last) : null
    if (!isUuid(gridOwnerId) || !firstDay || (last && !lastDay) || !sourceReference) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_invalid }
    // Nätägarens rad avgör test eller produktion. Den läses alltid inom det egna bolaget.
    const { data: owner, error } = await supabaseService.from('grid_owners').select('environment').or(`company_id.is.null,${postgrestEq('company_id', guard.companyId)}`).eq('id', gridOwnerId).maybeSingle()
    if (error) throw error
    const environment = owner?.environment
    if (environment !== 'test' && environment !== 'production') return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_invalid }
    await registerBilateralAgreement({ companyId: guard.companyId, actorUserId: guard.userId, environment, gridOwnerId, firstDay, lastDay, sourceReference })
    revalidatePath(PAGE)
    return { saved: 'Avtalet är registrerat. Överenskommen anmälan är fortfarande avstängd tills en superadmin har godkänt avtalet.' }
  } catch (error) { return failed(error) }
}

export async function approveBilateralAgreementAction(_previous: BilateralAgreementResult, form: FormData): Promise<BilateralAgreementResult> {
  const guard = await requireAdminActionAccess(PERMISSIONS)
  try {
    if (!guard.isPlatformAdmin) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_superadmin_required }
    if (!guard.companyId) return { error: 'Välj ett bolag först.' }
    const agreementId = value(form, 'agreement_id'), reason = value(form, 'reason')
    if (!isUuid(agreementId)) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_not_found }
    if (!reason) return { error: BILATERAL_AGREEMENT_TEXT.bilateral_agreement_review_note_required }
    await approveBilateralAgreement({ companyId: guard.companyId, actorUserId: guard.userId, agreementId, reason })
    revalidatePath(PAGE)
    return { saved: 'Avtalet är godkänt. H kan nu väljas på byten hos nätföretaget under avtalets dagar.' }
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
    return { saved: 'Avtalet är återkallat. Anmälningar som väntar i kö skickas inte. Svar på redan skickade anmälningar tas emot som vanligt.' }
  } catch (error) { return failed(error) }
}
