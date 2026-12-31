import 'server-only'
import { requirePlatformAdminAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

export type StoppedProvisioningJob = {
  id: string
  company_id: string
  attempt_count: number
  dead_letter_at: string | null
  companies: { name: string | null } | Array<{ name: string | null }> | null
}

/** Startjobb som gett upp, för alla bolag. Bara plattformens administratör. */
export async function listStoppedProvisioningJobs(): Promise<{ rows: StoppedProvisioningJob[]; error: boolean }> {
  await requirePlatformAdminAccess()
  const { data, error } = await supabaseService
    .from('company_provisioning_jobs')
    .select('id,company_id,attempt_count,dead_letter_at,companies(name)')
    .eq('status', 'dead_letter')
    .order('dead_letter_at', { ascending: true })
    .limit(50)
  return { rows: (data ?? []) as unknown as StoppedProvisioningJob[], error: Boolean(error) }
}

/** Köar om jobbet. Behörigheten prövas här och en gång till i databasen, som också loggar skälet. */
export async function requeueProvisioningJob(input: { companyId: string; jobId: string; reason: string }) {
  const admin = await requirePlatformAdminActionAccess()
  return (supabaseService as unknown as {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>
  }).rpc('gridex_requeue_company_provisioning_job_v1', {
    p_company_id: input.companyId, p_job_id: input.jobId, p_actor_user_id: admin.userId, p_reason: input.reason,
  })
}
