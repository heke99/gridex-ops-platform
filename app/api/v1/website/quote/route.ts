import { randomUUID } from 'node:crypto'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { NextRequest } from 'next/server'
import { scheduleUsageEvent } from '@/lib/audit/actionLogger'
import { customerPortalJson } from '@/lib/customer-portal/externalApi'
import { readJsonWithLimit } from '@/lib/http/payloadLimit'
import {
  logIntegrationApiRequest,
  requireIntegrationApiAccess,
} from '@/lib/integrations/apiAuth'
import {
  claimIntegrationWriteIdempotency,
  completeIntegrationWriteIdempotency,
  failIntegrationWriteIdempotency,
  IntegrationWriteIdempotencyError,
  releaseIntegrationWriteIdempotency,
} from '@/lib/integrations/writeIdempotency'
import { calculateOfferQuote, OfferQuoteError } from '@/lib/pricing/offerQuote'
import {
  projectPublicWebsiteQuoteEnvelope,
  PublicWebsiteQuoteProjectionError,
} from '@/lib/pricing/publicWebsiteQuote'
import { WebsiteQuoteValidationError } from '@/lib/pricing/websiteQuotes'
import { websiteQuoteEarliestStart } from '@/lib/pricing/websiteQuoteStart'
import { canonicalApiError } from '@/lib/api/apiError'
import {
  INVOICE_DELIVERY_METHODS,
  type InvoiceDeliveryMethod,
} from '@/lib/pricing/commercialModel'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const QUOTE_ROUTE = '/api/v1/website/quote'
// Longer than one normal attempt, so a concurrent identical request still gets in_progress.
const QUOTE_RESUME_STALE_PROCESSING_AFTER_MS = 60_000

function text(body: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = body[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function numeric(body: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = body[key]
    if (value === null || value === undefined || value === '') continue
    const parsed =
      typeof value === 'number'
        ? value
        : Number(String(value).replace(',', '.'))
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function stringArray(body: Record<string, unknown>, key: string): string[] {
  const value = body[key]
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string' || !entry.trim())
  ) {
    throw new OfferQuoteError(
      `${key} måste vara en lista med stabila referenser.`,
      'invalid_quote_input',
      400,
      key,
    )
  }
  return value.map((entry) => String(entry).trim())
}

function retryableErrorCode(code: string): boolean {
  return [
    'market_price_unavailable',
    'market_price_stale',
    'market_price_provider_unavailable',
    'market_reference_window_incomplete',
    'current_market_price_unavailable',
    'idempotency_store_unavailable',
    'idempotency_in_progress',
    'website_quote_failed',
  ].includes(code)
}

function errorBody(input: {
  code: string
  message: string
  requestId: string
  field?: string | null
  details?: Record<string, unknown>
  retryable?: boolean
}) {
  return canonicalApiError({
    code: input.code,
    message: input.message,
    requestId: input.requestId,
    field: input.field,
    details: input.details,
    retryable: input.retryable ?? retryableErrorCode(input.code),
  })
}

/** The stored and returned body of a business rejection (also the key's replay receipt). */
function rejectionBody(
  error: PublicWebsiteQuoteProjectionError | OfferQuoteError | WebsiteQuoteValidationError,
  requestId: string,
) {
  if (error instanceof PublicWebsiteQuoteProjectionError) {
    return errorBody({
      code: error.code,
      message: 'Prisquote skapades men kunde inte projiceras till det publika API-kontraktet.',
      requestId,
      retryable: false,
    })
  }
  return errorBody({
    code: error.code,
    message: error.message,
    requestId,
    field: error.field ?? null,
    details: error.details,
  })
}

export const POST = withApiContractRepresentation('website', createQuote)

async function createQuote(request: NextRequest) {
  const startedAt = Date.now()
  const requestId = randomUUID()
  const auth = await requireIntegrationApiAccess(request, [
    'website_quotes.write',
  ])
  if (!auth.ok) {
    await logIntegrationApiRequest({
      client: auth.client ?? null,
      request,
      statusCode: auth.status,
      startedAt,
      errorCode: auth.errorCode,
    })
    return customerPortalJson(
      errorBody({ code: auth.errorCode, message: auth.error, requestId }),
      { status: auth.status },
    )
  }

  let idempotencyRecordId: string | null = null
  let attemptStartedAt: string | undefined

  try {
    const parsed = await readJsonWithLimit(request)
    if (!parsed.ok) {
      const status = parsed.code === 'payload_too_large' ? 413 : 400
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: status,
        startedAt,
        errorCode: parsed.code,
      })
      return customerPortalJson(
        errorBody({
          code: parsed.code,
          message:
            status === 413
              ? 'Förfrågans innehåll är för stort.'
              : 'Ogiltig JSON i förfrågan.',
          requestId,
        }),
        { status },
      )
    }

    const body = (parsed.body ?? {}) as Record<string, unknown>
    const allowedFields = new Set([
      'resolution_id',
      'offer_reference',
      'customer_type',
      'annual_consumption_kwh',
      'start_date',
      'price_option_reference',
      'invoice_delivery_method',
      'selected_component_references',
      'site_count',
      'early_start_requested',
    ])
    const unknownFields = Object.keys(body).filter(
      (key) => !allowedFields.has(key),
    )
    if (unknownFields.length > 0) {
      return customerPortalJson(
        errorBody({
          code: 'unknown_field',
          message:
            'Förfrågan innehåller fält som inte ingår i API-kontraktet.',
          requestId,
          field: unknownFields[0],
          details: { unknown_fields: unknownFields },
          retryable: false,
        }),
        { status: 400 },
      )
    }

    const requiredCommercialFields = [
      'customer_type',
      'invoice_delivery_method',
      'selected_component_references',
      'site_count',
    ].filter((key) => !Object.prototype.hasOwnProperty.call(body, key))
    if (requiredCommercialFields.length > 0) {
      return customerPortalJson(
        errorBody({
          code: 'missing_field',
          message: 'Förfrågan saknar obligatoriska kommersiella fält.',
          requestId,
          field: requiredCommercialFields[0],
          details: { missing_fields: requiredCommercialFields },
          retryable: false,
        }),
        { status: 400 },
      )
    }

    const customerType = text(body, 'customer_type')
    if (!customerType) {
      throw new OfferQuoteError(
        'customer_type måste vara private eller business.',
        'invalid_customer_type',
        400,
        'customer_type',
      )
    }

    const invoiceDeliveryMethod = text(body, 'invoice_delivery_method')
    if (
      !invoiceDeliveryMethod ||
      !INVOICE_DELIVERY_METHODS.includes(
        invoiceDeliveryMethod as InvoiceDeliveryMethod,
      )
    ) {
      throw new OfferQuoteError(
        'invoice_delivery_method är ogiltigt.',
        'invalid_invoice_delivery_method',
        400,
        'invoice_delivery_method',
      )
    }

    const earlyStartValue = body.early_start_requested
    if (earlyStartValue !== undefined && typeof earlyStartValue !== 'boolean') {
      throw new OfferQuoteError(
        'early_start_requested måste vara true eller false.',
        'invalid_early_start_requested',
        400,
        'early_start_requested',
      )
    }

    const quoteInput = {
      resolution_id: text(body, 'resolution_id'),
      offer_reference: text(body, 'offer_reference') ?? '',
      customer_type: customerType,
      annual_consumption_kwh:
        numeric(body, 'annual_consumption_kwh') ?? Number.NaN,
      start_date: text(body, 'start_date'),
      price_option_reference: text(body, 'price_option_reference'),
      invoice_delivery_method:
        invoiceDeliveryMethod as InvoiceDeliveryMethod,
      selected_component_references: stringArray(
        body,
        'selected_component_references',
      ),
      site_count: numeric(body, 'site_count') ?? Number.NaN,
      // Omitted from the idempotency payload when not sent, so earlier keys still match.
      ...(typeof earlyStartValue === 'boolean' ? { early_start_requested: earlyStartValue } : {}),
    }
    // A consumer without an early-start request starts no earlier than the day
    // after the withdrawal period (signing today), not at the market lead time.
    const earliestStart = websiteQuoteEarliestStart({
      customerType: customerType === 'private' ? 'private' : 'business',
      earlyStartRequested: earlyStartValue === true,
    })

    const earliestSwitchStart = request.headers.get('prefer') === 'earliest-switch-start'
    const preferenceHeaders: Record<string, string> = earliestSwitchStart ? { 'Preference-Applied': 'earliest-switch-start' } : {}

    const claim = await claimIntegrationWriteIdempotency({
      companyId: auth.context.companyId,
      apiClientId: auth.client.id,
      route: QUOTE_ROUTE,
      idempotencyKey: request.headers.get('idempotency-key'),
      payload: earliestSwitchStart ? { ...quoteInput, start_policy: "earliest-switch-start" } : quoteInput,
      required: true,
      // A quote is a recalculation without customer commitment: after a lost receipt
      // (503 idempotency_completion_unavailable) the identical retry may run again.
      resumeStaleProcessingAfterMs: QUOTE_RESUME_STALE_PROCESSING_AFTER_MS,
    })

    if (claim.outcome === 'replay') {
      const responseBody = projectPublicWebsiteQuoteEnvelope(
        claim.responseBody,
        requestId,
      )
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: claim.statusCode,
        startedAt,
        metadata: {
          request_id: requestId,
          idempotency_replayed: true,
          idempotency_record_id: claim.recordId,
        },
      })
      return customerPortalJson(responseBody, {
        status: claim.statusCode,
        headers: {
          'Cache-Control': 'no-store',
          'Idempotency-Replayed': 'true',
          ...preferenceHeaders,
        },
      })
    }
    if (claim.outcome === 'claimed') {
      idempotencyRecordId = claim.recordId
      attemptStartedAt = claim.attemptStartedAt
    }

    const result = await calculateOfferQuote({
      client: auth.client,
      offerReference: quoteInput.offer_reference,
      resolutionId: quoteInput.resolution_id,
      resolutionBindingRequired: true,
      sharePublicOfferRead: true,
      priceArea: null,
      annualConsumptionKwh: quoteInput.annual_consumption_kwh,
      startDate: earliestSwitchStart ? earliestStart.date : quoteInput.start_date,
      customerType: quoteInput.customer_type,
      gridAreaCode: null,
      postalCode: null,
      priceOptionReference: quoteInput.price_option_reference,
      invoiceDeliveryMethod: quoteInput.invoice_delivery_method,
      selectedComponentReferences: quoteInput.selected_component_references,
      siteCount: quoteInput.site_count,
    })

    const requestedTooEarly = Boolean(quoteInput.start_date && !earliestSwitchStart && quoteInput.start_date < earliestStart.date)
    const responseBody = projectPublicWebsiteQuoteEnvelope(
      {
        data: {
          ...result,
          earliest_start: earliestStart,
          warnings: [
            ...(Array.isArray(result.warnings) ? result.warnings : []),
            ...(requestedTooEarly ? [`Önskat startdatum ${quoteInput.start_date} är tidigare än tidigaste möjliga start ${earliestStart.date}. ${earliestStart.note}`] : []),
          ],
        },
        request_id: requestId,
      },
      requestId,
    )
    await completeIntegrationWriteIdempotency({
      recordId: idempotencyRecordId,
      attemptStartedAt,
      companyId: auth.context.companyId,
      statusCode: 201,
      responseBody,
    })

    await logIntegrationApiRequest({
      client: auth.client,
      request,
      statusCode: 201,
      startedAt,
      metadata: {
        request_id: requestId,
        offer_reference: result.offer_reference,
        quote_reference: result.quote_reference,
        price_area: (result.input as Record<string, unknown>).price_area,
        idempotency_record_id: idempotencyRecordId,
        idempotency_replayed: false,
      },
    })
    await scheduleUsageEvent({
      companyId: auth.context.companyId,
      apiClientId: auth.client.id,
      entityType: 'website_contract_quote',
      entityId: result.quote_reference,
      eventKey: 'api.website_quote.created',
      actionLabel: 'Skapade canonical prisquote',
      source: 'website_api',
      billable: true,
      billingUnit: 'api_request',
      metadata: {
        offer_reference: result.offer_reference,
        quote_reference: result.quote_reference,
        price_area: (result.input as Record<string, unknown>).price_area,
        idempotency_record_id: idempotencyRecordId,
      },
    })

    return customerPortalJson(responseBody, {
      status: 201,
      headers: {
        'Cache-Control': 'no-store',
        'Idempotency-Replayed': 'false',
        ...preferenceHeaders,
      },
    })
  } catch (caught) {
    let error: unknown = caught
    let rejection: ReturnType<typeof rejectionBody> | null = null
    if (
      error instanceof PublicWebsiteQuoteProjectionError ||
      error instanceof OfferQuoteError ||
      error instanceof WebsiteQuoteValidationError
    ) {
      rejection = rejectionBody(error, requestId)
      // A stored rejection is the key's receipt. When that write fails, answer the documented
      // retryable idempotency error instead of letting it escape as a framework 500 (F5).
      try {
        await completeIntegrationWriteIdempotency({
          recordId: idempotencyRecordId,
          attemptStartedAt,
          companyId: auth.context.companyId,
          statusCode: error.status,
          responseBody: rejection,
        })
      } catch (completionError) {
        if (!(completionError instanceof IntegrationWriteIdempotencyError)) throw completionError
        error = completionError
      }
    }
    if (error instanceof IntegrationWriteIdempotencyError) {
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: error.status,
        startedAt,
        errorCode: error.code,
        metadata: { request_id: requestId, field: error.field },
      })
      return customerPortalJson(
        errorBody({
          code: error.code,
          message: error.message,
          requestId,
          field: error.field,
          retryable: error.retryable,
        }),
        {
          status: error.status,
          headers: { 'Cache-Control': 'no-store' },
        },
      )
    }

    if (error instanceof PublicWebsiteQuoteProjectionError) {
      const responseBody = rejection ?? rejectionBody(error, requestId)
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: error.status,
        startedAt,
        errorCode: error.code,
        metadata: {
          request_id: requestId,
          idempotency_record_id: idempotencyRecordId,
        },
      })
      return customerPortalJson(responseBody, {
        status: error.status,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    if (
      error instanceof OfferQuoteError ||
      error instanceof WebsiteQuoteValidationError
    ) {
      const responseBody = rejection ?? rejectionBody(error, requestId)
      await logIntegrationApiRequest({
        client: auth.client,
        request,
        statusCode: error.status,
        startedAt,
        errorCode: error.code,
        metadata: {
          request_id: requestId,
          field: error.field ?? null,
          idempotency_record_id: idempotencyRecordId,
        },
      })
      return customerPortalJson(responseBody, {
        status: error.status,
        headers: { 'Cache-Control': 'no-store' },
      })
    }

    // website_quote_failed is documented as retryable: release the key so the identical retry
    // runs again (a quote is a recalculation). Only an unconfirmed release marks it failed (O2).
    if (!await releaseIntegrationWriteIdempotency({ recordId: idempotencyRecordId, attemptStartedAt, companyId: auth.context.companyId })) {
      await failIntegrationWriteIdempotency({
        recordId: idempotencyRecordId,
        attemptStartedAt,
        companyId: auth.context.companyId,
        errorCode: 'website_quote_failed',
      })
    }
    console.error('[website-quote] failed', { requestId, error })
    await logIntegrationApiRequest({
      client: auth.client,
      request,
      statusCode: 500,
      startedAt,
      errorCode: 'website_quote_failed',
      metadata: {
        request_id: requestId,
        idempotency_record_id: idempotencyRecordId,
      },
    })
    return customerPortalJson(
      errorBody({
        code: 'website_quote_failed',
        message: 'Prisquote kunde inte skapas just nu.',
        requestId,
      }),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
