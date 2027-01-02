'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { setAutomaticMeteringRequests } from '@/lib/metering/requestSettings'

export async function setAutomaticMeteringRequestsAction(form: FormData) {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = String(form.get('company_id') ?? '').trim(), enabled = String(form.get('enabled') ?? '')
  const path = '/admin/companies/' + encodeURIComponent(companyId)
  let problem = ['on', 'off'].includes(enabled) ? null : 'Välj på eller av.'
  if (!problem) try {
    await setAutomaticMeteringRequests({ companyId, actorUserId: admin.userId, enabled: enabled === 'on' })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code !== '42501') console.error('[metering-request-settings] change failed', { code: code ?? null })
    problem = code === '42501' ? 'Bara superadmin får ändra inställningen.' : adminProblem('GX-COMPANIES-D37', 'Det gick inte att spara. Försök igen.', 'verify')
  }
  if (problem) redirect(path + '?error=' + encodeURIComponent(problem) + '#metering-requests')
  revalidatePath(path)
  redirect(path + '?success=' + encodeURIComponent(enabled === 'on' ? 'Månadsjobbet begär mätvärden automatiskt.' : 'Månadsjobbet skapar uppgifter i stället för att begära mätvärden.') + '#metering-requests')
}
