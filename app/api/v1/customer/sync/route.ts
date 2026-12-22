import { NextRequest } from 'next/server'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { executeIdempotentPortalWrite, readJsonObject } from '@/lib/api/strictRequest'
import { facilityIdRequestError } from '@/lib/api/facilityIdInput'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import {
  customerPortalJson,
  handleCustomerPortalRouteError,
  logCustomerPortalSuccess,
  portalIdentifiersFromPayload,
  requireCustomerPortalApiContextForIdentifiers,
} from '@/lib/customer-portal/externalApi'
import { syncTenantCustomerRecords, type TenantCustomerSyncPayload } from '@/lib/customer-portal/tenantSync'
import { parseTenantCustomerSyncPayload } from '@/lib/customer-portal/customerSyncContract'
import { syncPoaPeriodEndedError } from '@/lib/customer-portal/syncPoaValidity'
import { publicReference } from '@/lib/integrations/publicReferences'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withApiContractRepresentation(['customer', 'website'], syncCustomer)

async function syncCustomer(request: NextRequest) {
  const startedAt = Date.now()
  let client: IntegrationApiClient | null = null

  try {
    const body = parseTenantCustomerSyncPayload(
      await readJsonObject(request),
    ) as TenantCustomerSyncPayload
    const context = await requireCustomerPortalApiContextForIdentifiers(request, portalIdentifiersFromPayload(body), ['customer_sync.write'], {
      // Tenant master-data sync is the explicit link operation and a machine flow (logged as API client).
      mode: 'link',
      allowIdentifierBoundWrite: true,
    })
    if (!context.ok) return context.response
    client = context.client

    const write = await executeIdempotentPortalWrite<Record<string, unknown>>({
      request,
      companyId: context.client.company_id,
      clientId: context.client.id,
      customerId: context.identity.customer_id,
      operation: '/api/v1/customer/sync',
      payload: body,
      // A fullmakt period that has already ended (owner decision 2026-12-19) is
      // refused for a new request only: a completed request with this key replays.
      // The same for a facility or metering point id with a wrong check digit.
      invalidRequest: facilityIdRequestError((body.facility_data ?? []).flatMap((facility, index) => [
        { value: facility.facility_id, field: `facility_data.${index}.facility_id` },
        { value: facility.metering_point_id, field: `facility_data.${index}.metering_point_id`, label: 'Mätpunkts-ID' as const },
      ])) ?? (body.power_of_attorney ? syncPoaPeriodEndedError(body.power_of_attorney) ?? undefined : undefined),
      execute: async () => {
        const result = await syncTenantCustomerRecords({ client: context.client, identity: context.identity, payload: body })
        return {
          statusCode: 200,
          body: {
            data: {
              status: 'synced',
              customer_reference: publicReference('customer', context.client.company_id, context.identity.customer_id),
              customer_number: context.identity.customer_number,
              external_customer_id: context.identity.external_customer_id,
              summary: result.summary,
            },
          },
        }
      },
    })
    await logCustomerPortalSuccess({
      request,
      client: context.client,
      startedAt: context.startedAt,
      resultCount: 1,
      metadata: { action: 'tenant_customer_sync', idempotency_replay: write.replayed },
    })
    return customerPortalJson(write.body, { status: write.statusCode })
  } catch (error) {
    return handleCustomerPortalRouteError({ request, client, startedAt, error })
  }
}
