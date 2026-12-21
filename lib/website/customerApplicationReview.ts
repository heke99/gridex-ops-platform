import 'server-only'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'

/**
 * Finishes a website application whose customer match review case staff have
 * decided (lib/customers/matchReviewCases.ts). The decision has already
 * committed the customer, site, contract and fullmakt in the database; what is
 * left is the same work the website route does after that commit: the contract
 * signature, the portal identity and the continuation job. It reuses the stored
 * submission with its original acceptance time and can be run again after a
 * failure.
 */
type StoredApplication = {
  id: string
  status: string
  idempotency_key: string | null
  api_client_id: string | null
  raw_payload: unknown
  response_payload: Record<string, unknown> | null
}
type StoredCommand = { application_number: string | null; accepted_at: string | null; request_audit: unknown }

export type ReviewedWebsiteSubmission = { application: StoredApplication; command: StoredCommand; client: IntegrationApiClient }

/** Another run of the same application is refused while it may still be working. */
const IN_PROGRESS_MINUTES = 5

export function isWebsiteApplicationUnfinished(application: { status: string; response_payload?: Record<string, unknown> | null }): boolean {
  return !['rejected', 'cancelled'].includes(application.status) && application.response_payload?.workflow_state !== 'canonical_data_committed'
}

/** Everything needed to finish the application, or null when something is missing. Read before the decision is made. */
export async function loadReviewedWebsiteSubmission(input: { companyId: string; applicationId: string; operationId: string }): Promise<ReviewedWebsiteSubmission | null> {
  const [application, command] = await Promise.all([
    tenantSelect(input.companyId, 'website_customer_applications', 'id,status,idempotency_key,api_client_id,raw_payload,response_payload')
      .eq('id', input.applicationId).maybeSingle(),
    tenantSelect(input.companyId, 'customer_onboarding_operations',
      'application_number:command_snapshot->contract->metadata->>application_number,accepted_at:command_snapshot->legal->>accepted_at,request_audit:command_snapshot->legal->acceptance_snapshot->request_audit')
      .eq('id', input.operationId).maybeSingle(),
  ])
  if (application.error) throw application.error
  if (command.error) throw command.error
  const row = application.data as unknown as StoredApplication | null
  const stored = command.data as unknown as StoredCommand | null
  if (!row?.api_client_id || !row.idempotency_key || !stored?.application_number || !stored.accepted_at) return null
  // The key itself is never needed here, so its hash is not read.
  const client = await tenantSelect(input.companyId, 'integration_api_clients',
    'id,company_id,name,status,key_prefix,scopes,allowed_ips,allowed_origins,metadata,rate_limit_per_minute,expires_at').eq('id', row.api_client_id).maybeSingle()
  if (client.error) throw client.error
  return client.data ? { application: row, command: stored, client: { ...(client.data as unknown as Omit<IntegrationApiClient, 'secret_hash'>), secret_hash: '' } } : null
}

/** True when this run took over the application; false when another run may still be working on it. */
async function claim(companyId: string, application: StoredApplication): Promise<boolean> {
  const now = Date.now()
  let query = tenantUpdate(companyId, 'website_customer_applications', { status: 'processing', updated_at: new Date(now).toISOString() })
    .eq('id', application.id)
    .eq('status', application.status)
  if (application.status === 'processing') query = query.lt('updated_at', new Date(now - IN_PROGRESS_MINUTES * 60_000).toISOString())
  const { data, error } = await query.select('id')
  if (error) throw error
  return Boolean(data?.length)
}

/**
 * `decidedNow` is true when the decision was committed by this very request, so
 * the application is already reserved for it. A repeated decision only finishes
 * an application that is still unfinished.
 */
export async function finishReviewedWebsiteApplication(input: {
  companyId: string
  submission: ReviewedWebsiteSubmission
  decidedNow: boolean
}): Promise<'finished' | 'in_progress' | 'failed'> {
  const { application, command, client } = input.submission
  if (!input.decidedNow) {
    if (!isWebsiteApplicationUnfinished(application)) return 'finished'
    if (!(await claim(input.companyId, application))) return 'in_progress'
  }
  const audit = command.request_audit
  const result = await processWebsiteCustomerApplication({
    client,
    rawBody: application.raw_payload,
    idempotencyKey: application.idempotency_key,
    requestAudit: audit && typeof audit === 'object' ? audit as Parameters<typeof processWebsiteCustomerApplication>[0]['requestAudit'] : undefined,
    portalIdentitySubmissionMode: application.response_payload?.portal_identity_submission_mode === 'pre_auth_required' ? 'pre_auth_required' : 'post_auth_allowed',
    reviewed: {
      applicationId: application.id,
      applicationNumber: command.application_number as string,
      agreementAcceptedAt: command.accepted_at as string,
    },
  })
  if (result.ok) return 'finished'
  // The process normally stores the failure itself; a refusal before that point
  // must not leave the application looking as if it were still being processed.
  const { error } = await tenantUpdate(input.companyId, 'website_customer_applications', { status: 'partial', updated_at: new Date().toISOString() })
    .eq('id', application.id).eq('status', 'processing')
  if (error) throw error
  console.warn('[customer-match-review] website application not finished', { application_id: application.id, code: result.body.code })
  return 'failed'
}
