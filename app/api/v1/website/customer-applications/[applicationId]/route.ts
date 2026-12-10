import { randomUUID } from 'node:crypto'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import { customerPortalJson } from '@/lib/customer-portal/externalApi'
import { canonicalApiError } from '@/lib/api/apiError'
import { logIntegrationApiRequest, requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'
import { isWellFormedApplicationNumber } from '@/lib/website/applicationNumber'
import { loadWebsiteCustomerApplicationStatus, WebsiteCustomerApplicationStatusError } from '@/lib/website/customerApplicationStatus'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ applicationId: string }> }

export const GET = withApiContractRepresentation('website', getApplication)

async function getApplication(request: NextRequest, { params }: Props) {
  const startedAt = Date.now()
  const requestId = randomUUID()
  const auth = await requireIntegrationApiAccess(request, ['website_switch_status.read'])
  if (!auth.ok) {
    await logIntegrationApiRequest({ client: auth.client ?? null, request, statusCode: auth.status, startedAt, errorCode: auth.errorCode })
    return customerPortalJson(canonicalApiError({ code: auth.errorCode, message: auth.error, requestId }), { status: auth.status })
  }

  const { applicationId: applicationNumber } = await params
  // Numbers are PREFIX-NNNNNN; anything outside a bounded reference alphabet cannot exist and gets
  // the documented 404 before any read (AUD-API-2026-12-02 O5).
  if (!isWellFormedApplicationNumber(applicationNumber)) {
    await logIntegrationApiRequest({ client: auth.client, request, statusCode: 404, startedAt, errorCode: 'application_not_found' })
    return customerPortalJson(canonicalApiError({ code: 'application_not_found', message: 'Kundansökan hittades inte.', requestId }), { status: 404 })
  }
  try {
    const preference = 'omit-webhook-diagnostics'
    const omitWebhook = request.headers.get('prefer')?.trim().toLowerCase() === preference
    const status = await loadWebsiteCustomerApplicationStatus({
      companyId: auth.context.companyId,
      applicationNumber,
      includeWebhookDiagnostics: !omitWebhook,
    })
    await logIntegrationApiRequest({ client: auth.client, request, statusCode: 200, startedAt, metadata: { application_number: applicationNumber, request_id: requestId } })
    return customerPortalJson(
      { data: status, request_id: requestId, correlation_id: requestId },
      { status: 200, headers: {
        'Cache-Control': 'private, no-store',
        Vary: 'Prefer',
        ...(omitWebhook ? { 'Preference-Applied': preference } : {}),
      } },
    )
  } catch (error) {
    if (error instanceof WebsiteCustomerApplicationStatusError) {
      await logIntegrationApiRequest({ client: auth.client, request, statusCode: error.status, startedAt, errorCode: error.code })
      return customerPortalJson(canonicalApiError({ code: error.code, message: error.message, requestId }), { status: error.status })
    }
    console.error('[website-customer-application-status] failed', { requestId, applicationNumber, error })
    await logIntegrationApiRequest({ client: auth.client, request, statusCode: 500, startedAt, errorCode: 'application_status_unavailable' })
    return customerPortalJson(canonicalApiError({ code: 'application_status_unavailable', message: 'Kundansökans status kunde inte hämtas.', requestId }), { status: 500 })
  }
}
