'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

export type RequeueProvisioningState = { ok: boolean; message: string } | null

export async function requeueProvisioningJobAction(
  _previous: RequeueProvisioningState,
  formData: FormData,
): Promise<RequeueProvisioningState> {
  const admin = await requirePlatformAdminActionAccess()
  const companyId = String(formData.get('company_id') ?? '')
  const jobId = String(formData.get('job_id') ?? '')
  const reason = String(formData.get('reason') ?? '').trim()
  if (!isUuid(companyId) || !isUuid(jobId)) return { ok: false, message: 'Jobbet saknas. Läs in sidan igen.' }
  if (reason.length < 5) return { ok: false, message: 'Skriv varför jobbet ska köras om.' }

  const { data, error } = await (supabaseService as unknown as {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>
  }).rpc('gridex_requeue_company_provisioning_job_v1', {
    p_company_id: companyId, p_job_id: jobId, p_actor_user_id: admin.userId, p_reason: reason,
  })
  if (error) {
    console.error('[system-health] provisioning job requeue failed', { code: error.code })
    return { ok: false, message: 'Jobbet kunde inte köas om. Läs in sidan igen och kontrollera dess läge.' }
  }
  revalidatePath('/admin/system-health')
  return (data as { changed?: boolean } | null)?.changed
    ? { ok: true, message: 'Jobbet är köat igen.' }
    : { ok: false, message: 'Jobbet hade redan startats om eller blivit klart.' }
}
