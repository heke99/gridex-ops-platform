'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { requeueProvisioningJob } from '@/lib/tenant/provisioningJobs'
import { isUuid } from '@/lib/validation/uuid'

export type RequeueProvisioningState = { ok: boolean; message: string } | null

export async function requeueProvisioningJobAction(
  _previous: RequeueProvisioningState,
  formData: FormData,
): Promise<RequeueProvisioningState> {
  await requirePlatformAdminActionAccess()
  const companyId = String(formData.get('company_id') ?? '')
  const jobId = String(formData.get('job_id') ?? '')
  const reason = String(formData.get('reason') ?? '').trim()
  if (!isUuid(companyId) || !isUuid(jobId)) return { ok: false, message: adminProblem('GX-SYSTEM-HEALTH-D160', 'Jobbet saknas. Läs in sidan igen.') }
  if (reason.length < 5) return { ok: false, message: 'Skriv varför jobbet ska köras om.' }

  const { data, error } = await requeueProvisioningJob({ companyId, jobId, reason })
  if (error) {
    console.error('[system-health] provisioning job requeue failed', { code: error.code })
    return { ok: false, message: adminProblem('GX-SYSTEM-HEALTH-D161', 'Jobbet kunde inte köas om. Läs in sidan igen och kontrollera dess läge.', 'verify') }
  }
  revalidatePath('/admin/system-health')
  return (data as { changed?: boolean } | null)?.changed
    ? { ok: true, message: 'Jobbet är köat igen.' }
    : { ok: false, message: 'Jobbet hade redan startats om eller blivit klart.' }
}
