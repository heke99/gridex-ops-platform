'use server'

// Steg 12: "Ny elhandlare bakom ombud". Bara plattformsadministratörer. Hela
// onboardingen sker i en SQL-transaktion (gridex_admin_onboard_ediel_supplier_v1);
// allt skapas avstängt och slås på via grindarna från steg 4.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { provisionCompanyInvitation } from '@/lib/auth/companyInvitationFlow'
import { DEFAULT_SUPPLIER_CAPABILITIES, onboardEdielSupplier } from '@/lib/ediel/tenant/supplierOnboarding'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/ediel/ny-elhandlare'

function text(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function date(formData: FormData, key: string): string {
  const value = text(formData, key)
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Ange datum som ÅÅÅÅ-MM-DD.')
  return value
}

function uuid(formData: FormData, key: string, message: string): string {
  const value = text(formData, key)
  if (!value || !isUuid(value)) throw new Error(message)
  return value
}

export async function onboardSupplierAction(formData: FormData): Promise<void> {
  let companyId: string | null = null
  let message: string
  try {
    const context = await requirePlatformAdminActionAccess()
    companyId = uuid(formData, 'company_id', 'Välj bolag.')
    const environment = text(formData, 'environment')
    if (environment !== 'test' && environment !== 'production') throw new Error('Välj miljö.')
    const validFrom = date(formData, 'valid_from')
    const roles = formData.getAll('roles').filter((value): value is string => typeof value === 'string' && value.length > 0)
    const memberEmail = text(formData, 'member_email')
    if (memberEmail && !/^[^\s@]+@[^\s@]+$/.test(memberEmail)) throw new Error('Administratörens e-post är ogiltig.')
    const result = await onboardEdielSupplier({
      companyId, environment,
      validFrom: stockholmLocalToUtc({ year: Number(validFrom.slice(0, 4)), month: Number(validFrom.slice(5, 7)), day: Number(validFrom.slice(8, 10)) }).toISOString(),
      actorId: uuid(formData, 'actor_id', 'Välj elhandlarens aktör.'),
      roles,
      transportAgent: {
        actorId: uuid(formData, 'agent_actor_id', 'Välj ombud.'),
        ediAgreementReference: text(formData, 'edi_agreement_reference') ?? '',
        ediAgreementSignedOn: date(formData, 'edi_agreement_signed_on'),
        mandateRoles: roles,
        mandateScope: text(formData, 'mandate_scope'),
        svkApprovedOn: date(formData, 'svk_approved_on'),
        svkApprovalReference: text(formData, 'svk_approval_reference') ?? '',
      },
      brp: { edielId: text(formData, 'brp_ediel_id') ?? '', name: text(formData, 'brp_name') ?? '', email: text(formData, 'brp_email') },
      capabilities: [...DEFAULT_SUPPLIER_CAPABILITIES],
      actorUserId: context.userId,
    })
    // Medlemskap bara via inbjudan; det uppstår när inbjudan accepteras (ägarbeslut 2026-12-10).
    if (memberEmail) {
      await provisionCompanyInvitation({
        companyId, email: memberEmail, membershipRole: 'company_admin', roleKey: 'company_admin',
        actorUserId: context.userId, source: 'ediel_supplier_onboarding', sendEmail: true,
      })
    }
    message = `Elhandlaren ${result.edielId} är registrerad bakom ombudet (avstängd).${memberEmail ? ' Inbjudan till bolagsadministratören är skapad.' : ''} Fortsätt med checklistan.`
  } catch (error) {
    redirect(`${PAGE}?${companyId ? `company=${companyId}&` : ''}status=error&message=${encodeURIComponent(error instanceof Error ? error.message : 'Onboardingen misslyckades.')}`)
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/ediel/ombud')
  redirect(`${PAGE}?company=${companyId}&status=ok&message=${encodeURIComponent(message)}`)
}
