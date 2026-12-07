import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import { ApiInputError } from '@/lib/api/strictRequest'
import {
  customerPortalJson,
  logCustomerPortalSuccess,
  requireCustomerPortalApiContext,
} from '@/lib/customer-portal/externalApi'
import { listPortalEventsPage, portalContextFromResolved } from '@/lib/customer-portal/apiData'
import { PortalCursorError } from '@/lib/customer-portal/keysetPagination'
import { handleCustomerPortalPaginationError } from '@/lib/customer-portal/paginationReadinessError'
import {
  publicPageInput,
  publicPortalEvent,
} from '@/lib/customer-portal/publicDto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

 async function profiledGET(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request, ['customer_events.read'])
  if (!context.ok) return context.response
  try {
    const portalContext = portalContextFromResolved({ companyId: context.client.company_id, customerId: context.identity.customer_id, externalCustomerId: context.identity.external_customer_id, customerNumber: context.identity.customer_number, provider: context.identity.provider })
    const page = await listPortalEventsPage(portalContext, publicPageInput(request.nextUrl.searchParams))
    await logCustomerPortalSuccess({ request, client: context.client, startedAt: context.startedAt, resultCount: page.items.length })
    return customerPortalJson({
      data: page.items.map((row) => publicPortalEvent(context.client.company_id, row)),
      page: page.page,
    })
  } catch (cause) {
    const error = cause instanceof PortalCursorError
      ? new ApiInputError('Ogiltig sidmarkör.', cause.code, cause.status, cause.field)
      : cause
    // API-156: a missing pagination RPC is reported as 503 platform_schema_not_ready.
    return handleCustomerPortalPaginationError(
      { request, client: context.client, startedAt: context.startedAt, error },
      ['portal_customer_events_page_v1'],
    )
  }
}

export const GET = withApiContractRepresentation('customer', profiledGET)
