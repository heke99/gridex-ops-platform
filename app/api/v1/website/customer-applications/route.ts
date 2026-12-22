import { createHash, randomUUID } from 'node:crypto'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import {
  customerPortalJson,
} from '@/lib/customer-portal/externalApi'
import {
  logIntegrationApiRequest,
  requireIntegrationApiAccess,
} from '@/lib/integrations/apiAuth'
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplications'
import { scheduleUsageEvent } from '@/lib/audit/actionLogger'
import { readJsonWithLimit } from '@/lib/http/payloadLimit'
import { publicWebsiteCustomerApplicationData } from '@/lib/website/publicCustomerApplication'
import { publicWebsiteApplicationAdditions } from '@/lib/website/customerApplicationLegal'
import { canonicalApiError, type ApiBlocker } from '@/lib/api/apiError'
import { bindPayloadToTenant, TenantContextError } from '@/lib/tenant/context'
import { loadTenantWebsiteFlowReadiness } from '@/lib/integrations/tenantWebsiteReadiness'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'


function readStringField(value: unknown, field: string): string | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  return typeof record[field] === 'string' && record[field].trim() ? record[field] : null
}

function requestAudit(request: NextRequest, requestId: string) {
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
  return {
    ipAddress: forwardedFor,
    ipHash: forwardedFor ? createHash('sha256').update(forwardedFor).digest('hex') : null,
    userAgent: request.headers.get('user-agent')?.slice(0, 1000) || null,
    requestId,
    traceId: request.headers.get('traceparent')?.slice(0, 255) || requestId,
  }
}

function readField(value: unknown, field: string): unknown {
  if (!value || typeof value !== 'object') return null
  return (value as Record<string, unknown>)[field] ?? null
}

function checkoutReadinessBlockers(
  blockers: Array<{ code: string; component: string }>,
) {
  return blockers.filter(
    (blocker) =>
      blocker.component !== 'portal' &&
      blocker.component !== 'webhook' &&
      blocker.code !== 'customer_portal_url_schema_missing',
  )
}

function readinessDiagnostics(readiness: {
  website_checkout_ready: boolean
  customer_portal_ready: boolean
  complete_tenant_website_ready: boolean
  portal_identity_submission_mode: string
  checks: Record<string, boolean>
  blockers: Array<{ code: string; component: string }>
}) {
  return {
    website_checkout_ready: readiness.website_checkout_ready,
    customer_portal_ready: readiness.customer_portal_ready,
    complete_tenant_website_ready: readiness.complete_tenant_website_ready,
    portal_identity_submission_mode: readiness.portal_identity_submission_mode,
    blocker_codes: readiness.blockers.map((blocker) => blocker.code),
    failed_checks: Object.entries(readiness.checks)
      .filter(([, ready]) => ready !== true)
      .map(([check]) => check),
  }
}

// Customer-facing diagnostics are limited to configured setup steps. Runtime
// policy reasons, provider errors, and raw readiness details are logged internally.
const publicCheckoutBlockerMessages = new Map([
  ['allowed_origin_missing', 'Configure a permitted HTTPS origin for the website integration.'],
  ['website_scopes_missing', 'Configure the required website permissions on the integration.'],
  ['public_contracts_missing', 'Publish an agreement that customers can accept on the website.'],
  ['legal_terms_missing', 'Publish the general terms for the website checkout.'],
  ['privacy_policy_missing', 'Publish the privacy policy for the website checkout.'],
  ['withdrawal_text_missing', 'Publish the withdrawal information for the website checkout.'],
  ['power_of_attorney_text_missing', 'Publish the power-of-attorney information for the website checkout.'],
  ['price_terms_missing', 'Publish the price terms for the website checkout.'],
  ['verified_email_sender_missing', 'Verify a sender for checkout email.'],
  ['required_email_templates_missing', 'Enable the required checkout email templates.'],
  ['required_email_rules_missing', 'Enable the required checkout email rules.'],
])

// Builds the standard JSON error contract:
//   { error: { code, message, stage, field, request_id, action? }, ... }
// Legacy flat keys (code, error_stage, field, hint, details) are preserved
// alongside the nested object for backward compatibility.
function publicApplicationErrorCode(value: unknown): string {
  const code = typeof value === 'string' && value.trim() ? value.trim() : 'website_application_error'
  return code.startsWith('tenant_') ? code.replace(/^tenant_/, 'organization_') : code
}

// Errors whose details are part of the public contract (2026-12-19.1). AVT-094:
// the risk text and version the customer must consent to. No other details leave the API.
const PUBLIC_ERROR_DETAIL_CODES = new Set(['dynamic_price_consent_required', 'dynamic_price_consent_outdated'])

function publicApplicationMessage(code: string): string {
  if (code.startsWith('dynamic_price_consent')) return 'A separate consent to the dynamic price is required for this agreement.'
  if (code.includes('idempotency')) return 'The request could not be completed with the supplied Idempotency-Key.'
  if (code.includes('quote')) return 'The authoritative quote could not be validated for this application.'
  if (code.includes('legal') || code.includes('acceptance')) return 'The legal acceptance evidence could not be validated.'
  if (code === 'power_of_attorney_missing') return 'Send the facility id of the site, or a signed power of attorney.'
  if (code === 'one_application_per_site_required') return 'Create one quote with site_count 1 and send one application per site.'
  if (code === 'offer_republish_required') return 'The electricity supplier must publish the offer again before it can be ordered.'
  if (code.includes('power_of_attorney')) return 'The power-of-attorney evidence could not be validated.'
  if (code.includes('portal_auth')) return 'The verified customer identity could not be validated.'
  if (code.includes('organization') || code.includes('integration')) return 'The integration is not currently ready to accept this request.'
  if (code.includes('payload') || code.includes('json') || code.includes('validation') || code.includes('required') || code.includes('invalid')) return 'The customer application could not be validated.'
  return 'The customer application could not be processed.'
}

function buildErrorBody(
  body: Record<string, unknown>,
  requestId: string,
  checkoutDiagnostics?: { blockers: ApiBlocker[]; hint: string },
) {
  const code = publicApplicationErrorCode(body.code)
  const stage = (readField(body, 'error_stage') as string | null)
    ?? (readField(body, 'stage') as string | null)
    ?? null
  return canonicalApiError({
    code,
    message: publicApplicationMessage(code),
    requestId,
    correlationId: typeof body.correlation_id === 'string' ? body.correlation_id : requestId,
    field: (body.field as string | null | undefined) ?? null,
    blockers: checkoutDiagnostics?.blockers ?? [],
    details: PUBLIC_ERROR_DETAIL_CODES.has(code) && body.details && typeof body.details === 'object' ? body.details : null,
    stage: stage === 'tenant_readiness' ? 'integration_readiness' : stage,
    hint: checkoutDiagnostics?.hint ?? null,
    retryable: body.retryable === true,
  })
}


export const POST = withApiContractRepresentation('website', submitApplication)

async function submitApplication(request: NextRequest) {
  const startedAt = Date.now()
  const requestId = randomUUID()
  const requestLog = { request, requestId, startedAt }
  const auth = await requireIntegrationApiAccess(request, ['website_applications.write'])

  if (!auth.ok) {
    await logIntegrationApiRequest({ ...requestLog, client: auth.client ?? null, statusCode: auth.status, errorCode: auth.errorCode })
    return customerPortalJson(
      buildErrorBody({ error: auth.error, code: auth.errorCode, error_stage: 'authorization' }, requestId),
      { status: auth.status },
    )
  }

  try {
    const readiness = await loadTenantWebsiteFlowReadiness({
      companyId: auth.context.companyId,
      client: auth.client,
    })
    const diagnostics = readinessDiagnostics(readiness)
    if (!readiness.website_checkout_ready) {
      const checkoutBlockers = checkoutReadinessBlockers(readiness.blockers)
      const schemaBlocked = checkoutBlockers.some((blocker) => blocker.component === 'database')
      const readinessStatus = schemaBlocked ? 503 : 409
      const readinessCode = schemaBlocked
        ? 'integration_schema_not_ready'
        : 'integration_not_ready'
      console.warn('[website-customer-application] checkout readiness blocked', {
        requestId,
        ...diagnostics,
        checkout_blocker_codes: checkoutBlockers.map((blocker) => blocker.code),
      })
      await logIntegrationApiRequest({
        ...requestLog,
        client: auth.client,
        statusCode: readinessStatus,
        errorCode: readinessCode,
        metadata: {
          request_id: requestId,
          blockers: checkoutBlockers.map((blocker) => blocker.code),
        },
      })
      const blockers = schemaBlocked ? [] : checkoutBlockers.flatMap(({ code }) => {
        const message = publicCheckoutBlockerMessages.get(code)
        return message ? [{ code, message }] : []
      })
      return customerPortalJson(
        buildErrorBody({
          code: readinessCode,
          error_stage: 'integration_readiness',
          retryable: true,
        }, requestId, {
          blockers,
          hint: schemaBlocked
            ? 'Contact Gridex support if this condition persists.'
            : 'Review the integration setup before retrying or contact Gridex support.',
        }),
        { status: readinessStatus },
      )
    }

    // Customer portal readiness is a continuation concern. Anonymous website
    // checkout must not be rejected merely because the customer's portal can
    // only be linked or activated after the agreement is accepted.
    if (!readiness.complete_tenant_website_ready) {
      console.info('[website-customer-application] checkout ready; portal continuation incomplete', {
        requestId,
        ...diagnostics,
      })
    }

    const parsed = await readJsonWithLimit(request)
    if (!parsed.ok) {
      const status = parsed.code === 'payload_too_large' ? 413 : 400
      await logIntegrationApiRequest({ ...requestLog, client: auth.client, statusCode: status, errorCode: parsed.code })
      return customerPortalJson(
        buildErrorBody({
          error: parsed.code === 'payload_too_large'
            ? 'The request payload is too large.'
            : 'The request body contains invalid JSON.',
          code: parsed.code,
          error_stage: 'validation',
        }, requestId),
        { status },
      )
    }
    const body = bindPayloadToTenant(
      auth.context,
      (parsed.body ?? {}) as Record<string, unknown>,
    )
    const result = await processWebsiteCustomerApplication({
      client: auth.client,
      rawBody: body,
      idempotencyKey: request.headers.get('idempotency-key')?.trim() || null,
      requestAudit: requestAudit(request, requestId),
      portalIdentitySubmissionMode: readiness.portal_identity_submission_mode,
    })

    const applicationMetadata = {
      request_id: requestId,
      result_count: result.ok ? 1 : 0,
      external_customer_id: typeof body?.external_customer_id === 'string' ? body.external_customer_id : body?.customer_external_id,
      customer_number: readStringField(result.ok ? result.body.data : null, 'customer_number'),
      application_id: readStringField(result.ok ? result.body.data : null, 'application_id'),
      error_stage: result.ok ? null : readStringField(result.body, 'error_stage'),
      error_code: result.ok ? null : readStringField(result.body, 'code'),
      field: result.ok ? null : readStringField(result.body, 'field'),
    }

    await logIntegrationApiRequest({
      ...requestLog,
      client: auth.client,
      statusCode: result.status,
      errorCode: result.ok ? null : String(result.body.error ?? 'website_application_error'),
      metadata: applicationMetadata,
    })
    await scheduleUsageEvent({
      companyId: auth.context.companyId,
      apiClientId: auth.client.id,
      customerId: readStringField(result.ok ? result.body.data : null, 'customer_id'),
      entityType: 'website_customer_application',
      entityId: readStringField(result.ok ? result.body.data : null, 'application_id'),
      eventKey: result.ok ? 'api.website_application.created' : 'api.website_application.failed',
      actionLabel: result.ok ? 'Tog emot kundansökan från hemsida' : 'Kundansökan från hemsida misslyckades',
      source: 'website_api',
      billable: result.ok,
      billingUnit: 'customer_application',
      metadata: applicationMetadata,
    })

    const responseBody = result.ok
      ? {
          ...result.body,
          data: {
            ...publicWebsiteCustomerApplicationData(
              result.body.data,
              auth.context.companyId,
            ),
            // AVT-087, AVT-091, AVT-094: optional, additive (2026-12-19.1).
            ...publicWebsiteApplicationAdditions(result.body.data),
          },
          request_id: requestId,
          correlation_id: requestId,
        }
      : buildErrorBody(result.body as Record<string, unknown>, requestId)
    return customerPortalJson(responseBody, { status: result.status })
  } catch (error) {
    if (error instanceof TenantContextError) {
      await logIntegrationApiRequest({
        ...requestLog,
        client: auth.client,
        statusCode: error.status,
        errorCode: error.code.toLowerCase(),
        metadata: { request_id: requestId },
      })
      return customerPortalJson(
        buildErrorBody({
          error: error.message,
          code: error.code.toLowerCase(),
          error_stage: 'authorization',
        }, requestId),
        { status: error.status },
      )
    }

    console.error('[website-customer-application] failed', { requestId, error })
    await logIntegrationApiRequest({
      ...requestLog,
      client: auth.client,
      statusCode: 500,
      errorCode: 'website_application_failed',
      metadata: { request_id: requestId },
    })
    return customerPortalJson(
      buildErrorBody({
        error: 'The customer application could not be processed at this time.',
        code: 'website_application_failed',
        error_stage: 'internal_error',
      }, requestId),
      { status: 500 },
    )
  }
}
