import { randomUUID } from 'node:crypto'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { publicContractDiagnosticsDeprecationHeaders } from '@/lib/integrations/legacyCompatibilityStatus'
import { NextRequest, NextResponse } from 'next/server'
import { customerPortalJson } from '@/lib/customer-portal/externalApi'
import { logIntegrationApiRequest, requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'
import {
  diagnosePublicContractOffers,
  listPublicContractOffers as loadPublicContracts,
  publicContractResponse,
  PublicContractFeedConsistencyError,
} from '@/lib/website/publicContracts'
import { scheduleUsageEvent } from '@/lib/audit/actionLogger'
import { loadExternalTenantReference } from '@/lib/integrations/tenantContext'
import { classifyPublicContractsError } from '@/lib/integrations/publicApiErrors'
import {
  buildPublicContractFeedEtag,
  buildPublicContractRepresentationEtag,
  ifNoneMatchMatches,
  loadPublicationRevision,
  parsePublicContractsQuery,
  PublicContractsQueryError,
  PUBLIC_CONTRACT_REPRESENTATION_REVISION,
  PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
  requestId,
  selectPublicContractProfile,
} from '@/lib/website/publicContractApi'
import { mapContractPublicationToPublicDto } from '@/lib/external-contracts/publicationDto'
import { supabaseService } from '@/lib/supabase/service'
import { assertPublicResponsePayload } from '@/lib/api/publicPayloadSafety'
import { publicOrganizationReference } from '@/lib/integrations/publicReferences'
import { publicEnergyDirection } from '@/lib/website/publicContracts.part-1'
import { filterProductionOffers } from '@/lib/production/offerGate'
import { publicContractOfferCache } from '@/lib/website/publicContractOfferCache'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function responseHeaders(input: { etag?: string; limit: number; remaining: number; resetAt: string | null; requestId: string }): Record<string, string> {
  return {
    'Cache-Control': 'private, no-store, max-age=0',
    Pragma: 'no-cache',
    Expires: '0',
    // The representation depends on the credential (tenant/profile); shared
    // caches must never reuse it across Authorization values.
    Vary: 'Authorization',
    ...(input.etag ? { ETag: input.etag } : {}),
    'X-Gridex-Contract-Version': PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
    'X-Request-ID': input.requestId,
    'X-RateLimit-Limit': String(input.limit),
    'X-RateLimit-Remaining': String(input.remaining),
    ...(input.resetAt ? { 'X-RateLimit-Reset': input.resetAt } : {}),
  }
}

export const GET = withApiContractRepresentation('website', getPublicContracts)

async function getPublicContracts(request: NextRequest) {
  const startedAt = Date.now()
  const currentRequestId = requestId()
  let query
  try {
    query = parsePublicContractsQuery(request)
  } catch (error) {
    if (error instanceof PublicContractsQueryError) {
      return customerPortalJson(
        { error: { code: error.code, message: error.message, field: error.field, request_id: currentRequestId } },
        {
          status: 400,
          headers: {
            'X-Gridex-Contract-Version': PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
            'X-Request-ID': currentRequestId,
          },
        },
      )
    }
    throw error
  }

  const requiredScopes = query.diagnostics
    ? ['website_contracts.read', 'website_contracts.diagnostics']
    : ['website_contracts.read']
  // Phase timings (ms) recorded in the request log only, to locate latency before optimizing.
  const timings: Record<string, number> = {}
  let phaseStart = Date.now()
  const lap = (phase: string) => { const now = Date.now(); timings[phase] = now - phaseStart; phaseStart = now }
  const auth = await requireIntegrationApiAccess(request, requiredScopes)
  lap('auth')
  if (!auth.ok) {
    await logIntegrationApiRequest({ client: auth.client ?? null, request, statusCode: auth.status, startedAt, errorCode: auth.errorCode })
    const headers = new Headers({
      'X-Gridex-Contract-Version': PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
      'X-Request-ID': currentRequestId,
    })
    if (auth.retryAfterSeconds) headers.set('Retry-After', String(auth.retryAfterSeconds))
    return customerPortalJson({ error: { code: auth.errorCode, message: auth.error, request_id: currentRequestId } }, { status: auth.status, headers })
  }

  let currentTenantReference: string | null = null
  try {
    const branch = <T,>(name: string, work: Promise<T>) => {
      const branchStart = Date.now()
      return work.then((value) => { timings[`load_${name}`] = Date.now() - branchStart; return value })
    }
    const loadTenant = () => branch('tenant', loadExternalTenantReference(auth.context.companyId).then((reference) => {
      currentTenantReference = reference
      return reference
    }))
    // Unconditional reads always need a live company check. Start it after
    // authentication alongside the fingerprint, never on a possible 304.
    const earlyTenant = !query.diagnostics && !request.headers.has('if-none-match') ? loadTenant() : null
    // Observe an early rejection while awaiting the fingerprint. Promise.all
    // below still awaits the original promise and propagates the tenant error.
    void earlyTenant?.catch(() => undefined)
    const { data: fingerprintRows, error: fingerprintError } = await supabaseService.rpc('public_contract_feed_fingerprint_v1', {
      p_company_id: auth.context.companyId,
      p_customer_type: query.customerType,
      p_channel: 'website',
    })
    if (fingerprintError) throw fingerprintError
    lap('fingerprint')
    const fingerprintRow = (Array.isArray(fingerprintRows) ? fingerprintRows[0] : fingerprintRows) as {
      fingerprint?: string | null
      publication_revision?: number | null
      publication_updated_at?: string | null
    } | null
    const fingerprint = String(fingerprintRow?.fingerprint ?? '').trim()
    if (!/^[a-f0-9]{32}$/.test(fingerprint)) {
      throw new Error('public_contract_feed_fingerprint_invalid')
    }
    // F16: the cheap ETag binds tenant, customer type, channel, selected
    // profile and representation revision, not only the DB fingerprint.
    const profile = selectPublicContractProfile()
    const fingerprintEtag = buildPublicContractFeedEtag({
      companyId: auth.context.companyId,
      customerType: query.customerType,
      channel: 'website',
      dbFingerprint: fingerprint,
      profile,
      contractSchemaVersion: PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
      representationRevision: PUBLIC_CONTRACT_REPRESENTATION_REVISION,
    })
    const earlyHeaders = responseHeaders({
      etag: fingerprintEtag,
      limit: auth.rateLimit.limit,
      remaining: auth.rateLimit.remaining,
      resetAt: auth.rateLimit.resetAt,
      requestId: currentRequestId,
    })
    if (!query.diagnostics && ifNoneMatchMatches(request, fingerprintEtag)) {
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: 304,
        startedAt,
        metadata: { request_id: currentRequestId, feed_fingerprint: fingerprint, representation_etag: fingerprintEtag, contract_profile: profile.revision, timings_ms: timings },
      })
      return new NextResponse(null, { status: 304, headers: earlyHeaders })
    }

    // The fingerprint RPC reads the revision and timestamp from the same
    // tenant/channel row in one snapshot. Keep the direct read as a fallback
    // for incomplete responses and for the uncached diagnostics path.
    const { publication_revision: revisionNumber, publication_updated_at: updatedAt } = fingerprintRow ?? {}
    const revisionRead = !query.diagnostics
      && typeof revisionNumber === 'number' && Number.isSafeInteger(revisionNumber) && revisionNumber >= 0
      && (updatedAt === null || (typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt))))
      ? Promise.resolve({ revision: revisionNumber, updatedAt })
      : loadPublicationRevision(auth.context.companyId, 'website')
    let offersCache: 'hit' | 'miss' | 'shared' | 'bypass' = 'bypass'
    const [revision, tenantReference, publishedOffers] = await Promise.all([
      branch('revision', revisionRead),
      earlyTenant ?? loadTenant(),
      // The validated offers are memoized per instance on the fingerprint ETag
      // (the same key the 304 branch above trusts). Recomputing them ran the
      // planning-heavy canonical views on every full read and saturated the
      // database under concurrent traffic; auth, fingerprint, tenant identity
      // and publication revision are still checked per request.
      // Operator diagnostics always read fresh.
      branch('offers', query.diagnostics
        ? loadPublicContracts({ client: auth.client, customerType: query.customerType })
        : publicContractOfferCache.load(
          { companyId: auth.context.companyId, customerType: query.customerType, feedEtag: fingerprintEtag },
          () => loadPublicContracts({ client: auth.client, customerType: query.customerType }),
        ).then((result) => {
          offersCache = result.cache
          return result.offers
        })),
    ])
    lap('load')
    // Filtered after the shared cache. The fingerprint carries the setting, so an old 304 cannot remain.
    const { offers, hidden: hiddenProduction } = await filterProductionOffers(auth.context.companyId, publishedOffers, publicEnergyDirection)
    const organizationReference = publicOrganizationReference(tenantReference)
    if (!organizationReference) throw new Error('PUBLIC_ORGANIZATION_REFERENCE_UNAVAILABLE')
    const headers = responseHeaders({
      limit: auth.rateLimit.limit,
      remaining: auth.rateLimit.remaining,
      resetAt: auth.rateLimit.resetAt,
      requestId: currentRequestId,
    })

    const data: Record<string, unknown>[] = []
    const mappingIssues: Array<{
      canonical_offer_reference: string
      publication_version_id: string | null
      diagnostic_code: string
    }> = []
    for (const offer of offers) {
      try {
        data.push(
          mapContractPublicationToPublicDto({
            publication: publicContractResponse(offer),
            channel: 'website',
            companyId: auth.context.companyId,
          }),
        )
      } catch (mappingError) {
        const mapping = mappingError as {
          name?: unknown
          code?: unknown
          path?: unknown
        }
        const offerReference =
          offer.canonical_offer_reference ?? offer.offer_code ?? offer.id
        mappingIssues.push({
          canonical_offer_reference: offerReference,
          publication_version_id:
            offer.contract_publication_version_id ?? null,
          diagnostic_code:
            typeof mapping.code === 'string'
              ? mapping.code
              : 'PUBLIC_CONTRACT_SCHEMA_INVALID',
        })
        console.error('[public-contracts] rejected malformed publication', {
          requestId: currentRequestId,
          companyId: auth.context.companyId,
          organizationReference,
          apiClientId: auth.client.id,
          channel: 'website',
          offerReference,
          publicationVersionId: offer.contract_publication_version_id ?? null,
          contractVersion: PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
          schema: 'website-integration-v1.json',
          errorName: typeof mapping.name === 'string' ? mapping.name : null,
          errorCode: typeof mapping.code === 'string' ? mapping.code : null,
          errorPath: typeof mapping.path === 'string' ? mapping.path : null,
        })
      }
    }
    if (mappingIssues.length > 0) {
      throw new PublicContractFeedConsistencyError(mappingIssues)
    }
    const canonicalDiagnostics = query.diagnostics || data.length === 0
      ? await diagnosePublicContractOffers({ client: auth.client, customerType: query.customerType })
      : null
    const diagnostics = query.diagnostics ? canonicalDiagnostics : null
    if (query.diagnostics) Object.assign(headers, publicContractDiagnosticsDeprecationHeaders())

    const diagnosticsPayload = diagnostics
      ? {
          publication: {
            total: diagnostics.total,
            visible: diagnostics.visible,
            hidden: diagnostics.hidden,
            offers: diagnostics.offers.map((offer) => ({
              offer_reference: offer.offer_reference,
              name: offer.name,
              product_code: offer.product_code,
              publication_status: offer.publication_status,
              channel_state: offer.channel_state,
              website_enabled: offer.website_enabled,
              valid_from: offer.valid_from,
              valid_to: offer.valid_to,
              customer_type: offer.customer_type,
              visible: offer.visible,
              blockers: offer.blockers,
              graph: offer.graph,
              pricing_readiness: offer.pricing_readiness,
              readiness: offer.readiness,
            })),
          },
          source_of_truth: 'canonical_public_contract_delivery_readiness_v',
        }
      : null
    const emptyFeedAuthorization = (() => {
      if (data.length > 0) return null
      if (!canonicalDiagnostics || canonicalDiagnostics.visible !== hiddenProduction) {
        throw new PublicContractFeedConsistencyError([
          {
            canonical_offer_reference: 'canonical_feed',
            publication_version_id: null,
            diagnostic_code: 'EMPTY_FEED_AUTHORIZATION_INCONSISTENT',
          },
        ])
      }
      const blockers = Array.from(
        new Set([
          ...canonicalDiagnostics.offers.flatMap((offer) => offer.blockers),
          ...(hiddenProduction > 0 ? ['PRODUCTION_OFFERS_CLOSED'] : []),
        ]),
      ).sort()
      const affectedOfferReferences = Array.from(
        new Set(
          canonicalDiagnostics.offers
            .map((offer) => offer.offer_reference)
            .filter((value): value is string => Boolean(value)),
        ),
      ).sort()
      const reason = canonicalDiagnostics.total === 0
        ? 'no_canonical_publications'
        : canonicalDiagnostics.offers.every((offer) =>
            offer.blockers.includes('PUBLICATION_EXPIRED'),
          )
          ? 'publication_validity_ended'
          : canonicalDiagnostics.offers.every((offer) =>
              offer.blockers.some((blocker) =>
                [
                  'PUBLICATION_NOT_PUBLISHED',
                  'PUBLICATION_VERSION_NOT_PUBLISHED',
                  'WEBSITE_PUBLICATION_NOT_PUBLISHED',
                  'PUBLICATION_MISSING',
                ].includes(blocker),
              ),
            )
            ? 'canonical_unpublished_or_archived'
            : 'canonical_no_visible_contracts'
      return {
        authorized: true as const,
        reason,
        publication_revision: revision.revision,
        canonical_source: 'canonical_public_contract_delivery_readiness_v' as const,
        affected_offer_references: affectedOfferReferences,
        blockers,
      }
    })()
    const responseBody = {
      data,
      contracts: data,
      meta: {
        organization_reference: organizationReference,
        api_version: 'v1',
        channel: 'website',
        count: data.length,
        publication_revision: revision.revision,
        publication_updated_at: revision.updatedAt,
        contract_schema_version: PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
        feed_state: data.length === 0 ? 'canonical_empty' : 'contracts_present',
        empty_feed_authorization: emptyFeedAuthorization,
        deprecated_aliases: ['contracts', 'contract_offer_id', 'publication_reference'],
      },
      ...(diagnosticsPayload ? { diagnostics: diagnosticsPayload } : {}),
      request_id: currentRequestId,
    }
    const responseEtag = query.diagnostics ? buildPublicContractRepresentationEtag({
      organizationReference,
      channel: 'website',
      customerType: query.customerType,
      contractSchemaVersion: PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
      contracts: data,
      feedState: data.length === 0 ? 'canonical_empty' : 'contracts_present',
      emptyFeedAuthorization,
      ...(diagnosticsPayload ? { diagnostics: diagnosticsPayload } : {}),
    }) : fingerprintEtag
    lap('build')
    headers.ETag = responseEtag

    if (!query.diagnostics && ifNoneMatchMatches(request, responseEtag)) {
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: 304,
        startedAt,
        metadata: {
          request_id: currentRequestId,
          publication_revision: revision.revision,
          representation_etag: responseEtag,
        },
      })
      return new NextResponse(null, { status: 304, headers })
    }

    await logIntegrationApiRequest({
      client: auth.client,
      request,
      statusCode: 200,
      startedAt,
      metadata: {
        request_id: currentRequestId,
        result_count: data.length,
        rejected_contracts: 0,
        customer_type: query.customerType,
        diagnostics: query.diagnostics,
        publication_revision: revision.revision,
        representation_etag: responseEtag,
        timings_ms: timings,
        offers_cache: offersCache,
      },
    })
    await scheduleUsageEvent({
      companyId: auth.context.companyId,
      apiClientId: auth.client.id,
      entityType: 'api_client',
      entityId: auth.client.id,
      eventKey: 'api.website_contracts.read',
      actionLabel: 'Hämtade publicerade avtal',
      source: 'website_api',
      billable: true,
      billingUnit: 'api_request',
      metadata: {
        result_count: data.length,
        rejected_contracts: 0,
        customer_type: query.customerType,
        diagnostics: query.diagnostics,
        representation_etag: responseEtag,
      },
    })

    assertPublicResponsePayload(responseBody)
    return NextResponse.json(responseBody, { status: 200, headers })
  } catch (error) {
    const traceId = randomUUID()
    const classified = classifyPublicContractsError(error)
    console.error('[public-contracts] failed', {
      traceId,
      requestId: currentRequestId,
      companyId: auth.context.companyId,
      apiClientId: auth.client.id,
      endpoint: '/api/v1/website/public-contracts',
      channel: 'website',
      errorCode: classified.code,
      errorPath: classified.path,
      databaseCode: classified.databaseCode,
      contractVersion: PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
      schema: 'website-integration-v1.json',
      errorName:
        error && typeof error === 'object' && 'name' in error
          ? String((error as { name?: unknown }).name ?? '')
          : null,
    })
    await logIntegrationApiRequest({
      client: auth.client,
      request,
      statusCode: classified.status,
      startedAt,
      errorCode: classified.code,
      metadata: {
        trace_id: traceId,
        request_id: currentRequestId,
        channel: 'website',
        database_code: classified.databaseCode,
        error_path: classified.path,
      },
    })
    return customerPortalJson(
      {
        error: {
          code: classified.code,
          message: classified.message,
          trace_id: traceId,
          request_id: currentRequestId,
          correlation_id: auth.context.correlationId,
          ...(error instanceof PublicContractFeedConsistencyError
            ? {
                retryable: true,
                details: {
                  tenant_reference: currentTenantReference,
                  affected_contracts: error.issues,
                },
              }
            : {}),
          // A temporary dependency failure (public-api-error-registry: 503, retryable).
          ...(classified.status === 503 && classified.code === 'PUBLIC_CONTRACTS_TEMPORARILY_UNAVAILABLE' ? { retryable: true } : {}),
        },
      },
      {
        status: classified.status,
        headers: {
          'X-Gridex-Contract-Version': PUBLIC_CONTRACT_RESPONSE_SCHEMA_VERSION,
          'X-Request-ID': currentRequestId,
          ...(classified.status === 503 && classified.code === 'PUBLIC_CONTRACTS_TEMPORARILY_UNAVAILABLE' ? { 'Retry-After': '2' } : {}),
        },
      },
    )
  }
}
