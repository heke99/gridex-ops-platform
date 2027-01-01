import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { deliverCompanyInvitationIntent } from '@/lib/auth/companyInvitationFlow'
import { supabaseService } from '@/lib/supabase/service'

type ClaimedProvisioningJob = {
  id: string
  company_id: string
  job_key: string
  idempotency_key: string
  attempt_count: number
  max_attempts: number
  lease_token: string
}

type InvitationRow = {
  id: string
  company_id: string
  email: string
  full_name: string | null
  membership_role: string | null
  role_key: string | null
  status: string
  token: string | null
  invited_by: string | null
  invited_user_id: string | null
  metadata: Record<string, unknown> | null
}

// Databasklienten kan lämna ett vanligt objekt. Spara bara feltexten.
function provisioningError(error: unknown, fallback: string) {
  const value = typeof error === 'object' && error && 'message' in error ? error.message : error
  if (typeof value !== 'string' || !value.trim() || value.trim() === '[object Object]') return fallback
  // I jobbets interna logg behåller vi databasens felkod men aldrig detaljer ur raden.
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return !(error instanceof Error) && typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)
    ? value.trim() + ' · ' + code : value.trim()
}

async function complete(input: {
  job: ClaimedProvisioningJob
  succeeded: boolean
  errorCode?: string | null
  errorMessage?: string | null
}) {
  const { error } = await supabaseService.rpc('canonical_complete_company_provisioning_job', {
    p_job_id: input.job.id,
    p_lease_token: input.job.lease_token,
    p_succeeded: input.succeeded,
    p_error_code: input.errorCode ?? null,
    p_error_message: input.errorMessage ?? null,
    p_error_details: {},
  })
  if (error) throw error
}

// Only the scheduled worker needs the Ediel rule graph.
type ReadinessEvaluator = (
  companyId: string,
  options: { checkedBy: null; persist: true },
) => Promise<{ status: string; configurationSnapshot: { id: string } }>

async function processEdielReadinessRevalidation(
  job: ClaimedProvisioningJob,
  getCompanyProductionReadiness: ReadinessEvaluator,
) {
  try {
    // System revalidation is deliberately readiness-only. The readiness evaluator
    // persists evidence for the current immutable snapshot but does not create a
    // dry-run and does not transition production back to live.
    const readiness = await getCompanyProductionReadiness(job.company_id, {
      checkedBy: null,
      persist: true,
    })

    // A newer snapshot may have superseded this queued job before it was claimed.
    // In that case the evaluation above is already bound to the current snapshot;
    // the newer snapshot also has its own idempotent job, so this job can complete
    // without ever reviving stale evidence.
    // Jobbet sparar vilken version som bedömdes.
    const { error } = await supabaseService.rpc('canonical_complete_company_readiness_job' as never, {
      p_job_id: job.id, p_lease_token: job.lease_token, p_snapshot_id: readiness.configurationSnapshot.id,
    } as never)
    if (error) throw error
    return {
      outcome: 'completed' as const,
      readinessStatus: readiness.status,
      snapshotId: readiness.configurationSnapshot.id,
      superseded: readiness.configurationSnapshot.id !== job.idempotency_key,
    }
  } catch (error) {
    const message = provisioningError(error, 'Kontrollen av bolagets inställningar kunde inte slutföras.')
    await complete({
      job,
      succeeded: false,
      errorCode: 'ediel_readiness_revalidation_failed',
      errorMessage: message,
    })
    return {
      outcome: 'failed' as const,
      readinessStatus: null,
      snapshotId: null,
      superseded: false,
    }
  }
}

async function processInvitationJob(job: ClaimedProvisioningJob) {
  if (job.job_key !== 'auth_invite') {
    await complete({
      job,
      succeeded: false,
      errorCode: 'unsupported_provisioning_job',
      errorMessage: `Provisioning job type ${job.job_key} is not supported.`,
    })
    return { outcome: 'failed' as const }
  }

  const { data, error } = await supabaseService
    .from('company_invitations')
    .select('id,company_id,email,full_name,membership_role,role_key,status,token,invited_by,invited_user_id,metadata')
    .eq('company_id', job.company_id)
    .eq('idempotency_key', job.idempotency_key)
    .maybeSingle()
  if (error) {
    await complete({
      job,
      succeeded: false,
      errorCode: 'invitation_intent_lookup_failed',
      errorMessage: provisioningError(error, 'Inbjudan kunde inte hämtas.'),
    })
    return { outcome: 'failed' as const }
  }
  const invitation = data as InvitationRow | null
  if (!invitation) {
    await complete({
      job,
      succeeded: false,
      errorCode: 'invitation_intent_missing',
      errorMessage: 'The durable invitation intent is missing.',
    })
    return { outcome: 'failed' as const }
  }

  const providerStatus = typeof invitation.metadata?.provider_delivery_status === 'string'
    ? invitation.metadata.provider_delivery_status
    : null
  if (invitation.status !== 'pending' || (providerStatus === 'sent' && invitation.invited_user_id)) {
    await complete({ job, succeeded: true })
    return { outcome: 'completed' as const }
  }
  if (!invitation.token) {
    await complete({
      job,
      succeeded: false,
      errorCode: 'invitation_token_missing',
      errorMessage: 'The durable invitation intent has no delivery token.',
    })
    return { outcome: 'failed' as const }
  }

  try {
    await deliverCompanyInvitationIntent({
      invitationId: invitation.id,
      companyId: invitation.company_id,
      email: invitation.email,
      fullName: invitation.full_name,
      token: invitation.token,
      actorUserId: invitation.invited_by,
      source: 'tenant_provisioning_worker',
      membershipRole: invitation.membership_role ?? 'member',
      roleKey: invitation.role_key ?? 'member',
      sendEmail: true,
      provisioningJobId: job.id,
      provisioningLeaseToken: job.lease_token,
    })
    await complete({ job, succeeded: true })
    return { outcome: 'completed' as const }
  } catch (error) {
    const message = provisioningError(error, 'Inbjudan kunde inte skickas.')
    await complete({
      job,
      succeeded: false,
      errorCode: 'auth_invite_delivery_failed',
      errorMessage: message,
    })
    return { outcome: 'failed' as const }
  }
}

export async function processCompanyProvisioningJobs(input: {
  workerId: string
  evaluateReadiness: ReadinessEvaluator
  limit?: number
  leaseSeconds?: number
}) {
  const { data, error } = await supabaseService.rpc('canonical_claim_company_provisioning_jobs', {
    p_worker_id: input.workerId,
    p_limit: Math.min(Math.max(input.limit ?? 20, 1), 100),
    p_lease_seconds: Math.min(Math.max(input.leaseSeconds ?? 300, 30), 3600),
  })
  if (error) throw error

  const jobs = (data ?? []) as unknown as ClaimedProvisioningJob[]
  const outcomes = await mapWithConcurrency(jobs, 2, (job) =>
    job.job_key === 'ediel_readiness_revalidate'
      ? processEdielReadinessRevalidation(job, input.evaluateReadiness)
      : processInvitationJob(job))
  return {
    claimed: jobs.length,
    completed: outcomes.filter((item) => item.outcome === 'completed').length,
    failed: outcomes.filter((item) => item.outcome === 'failed').length,
  }
}

/** Races safely with cron through the same job lock and delivery lease. */
export async function processInitialAdminInvite(companyId: string, key: string) {
  const { data, error } = await supabaseService.rpc('canonical_claim_initial_admin_invite', {
    p_company_id: companyId,
    p_key: key,
  })
  if (error) throw error
  const [job] = (data ?? []) as ClaimedProvisioningJob[]
  if (!job) return
  if (job.company_id !== companyId || job.idempotency_key !== key ||
      job.job_key !== 'auth_invite' || !job.lease_token) {
    throw new Error('Invalid initial invitation claim')
  }
  return processInvitationJob(job)
}
