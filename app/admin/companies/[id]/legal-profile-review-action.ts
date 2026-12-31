'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { toSafeCompanyProfileError } from '@/lib/errors/safeActionErrors'
import { reviewCompanyLegalProfile } from '@/lib/tenant/companyLegalProfile'

/** Godkänner den juridikprofil som visades. Har uppgifterna ändrats sedan dess nekas godkännandet. */
export async function reviewShownLegalProfileAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const value = (name: string) => String(formData.get(name) ?? '').trim()
  const companyId = value('company_id')
  const back = (kind: 'success' | 'error', message: string): never =>
    redirect(`/admin/companies/${companyId}?${kind}=${encodeURIComponent(message)}#company-profile`)
  if (!companyId) back('error', 'Bolag saknas.')
  try {
    const result = await reviewCompanyLegalProfile({ companyId, actorUserId: admin.userId, seenSha256: value('seen_profile') || null })
    if (result.missing_field_details.length > 0) throw new Error(`tenant_legal_profile_incomplete:${result.missing_fields.join(',')}`)
    for (const path of [`/admin/companies/${companyId}`, '/admin/companies', '/admin/contracts',
      `/admin/platform/go-live/${companyId}`, '/api/v1/website/public-contracts']) revalidatePath(path)
  } catch (error) {
    back('error', toSafeCompanyProfileError(error, { action: 'review_company_legal_profile', companyId, userId: admin.userId }))
  }
  back('success', 'Juridikprofilen är granskad.')
}
