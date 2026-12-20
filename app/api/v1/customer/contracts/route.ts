import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import {
  customerPortalJson,
  handleCustomerPortalRouteError,
  logCustomerPortalSuccess,
  requireCustomerPortalApiContext,
} from '@/lib/customer-portal/externalApi'
import { listPortalContractsPage, loadPortalReferenceLinks, portalContextFromResolved } from '@/lib/customer-portal/apiData'
import {
  contractResponseOptions,
  publicPageInput,
  publicPortalContract,
} from '@/lib/customer-portal/publicDto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

 async function profiledGET(request: NextRequest) {
  const context = await requireCustomerPortalApiContext(request, ['customer_contracts.read'])
  if (!context.ok) return context.response

  try {
    const portalContext = portalContextFromResolved({
      companyId: context.client.company_id,
      customerId: context.identity.customer_id,
      externalCustomerId: context.identity.external_customer_id,
      customerNumber: context.identity.customer_number,
      provider: context.identity.provider,
    })
    // AVT-087/AVT-090/AVT-100 (2026-12-19.1): the stored references link each
    // contract to its facility, and ?facility_reference= pages one facility's history.
    // Without a facility the page (and its cursor check) comes before any other read.
    const facilityReference = request.nextUrl.searchParams.get('facility_reference')?.trim() || null
    const pageInput = publicPageInput(request.nextUrl.searchParams)
    let links = facilityReference ? await loadPortalReferenceLinks(portalContext) : null
    const page = await listPortalContractsPage(portalContext, pageInput, undefined, links ?? undefined, facilityReference)
    links ??= await loadPortalReferenceLinks(portalContext)
    await logCustomerPortalSuccess({ request, client: context.client, startedAt: context.startedAt, resultCount: page.items.length })
    const { includeStartDates, separateVariableFee, headers } = contractResponseOptions(request)
    return customerPortalJson({
      data: page.items.map((row) => publicPortalContract(context.client.company_id, row, includeStartDates, separateVariableFee, links)),
      page: page.page,
    }, { headers })
  } catch (error) {
    return handleCustomerPortalRouteError({ request, client: context.client, startedAt: context.startedAt, error })
  }
}

export const GET = withApiContractRepresentation('customer', profiledGET)
