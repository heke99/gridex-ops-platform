import { createHash } from 'node:crypto'

const quotePath = '/api/checkout/quote'
const priceArea = /^SE[1-4]$/
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// The OPS quote writer currently validates this exact canonical snapshot schema.
const pricingSchema = 'gridex_contract_pricing_v6_selection'

function text(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function quoteRequest(response, scope) {
  if (!response) return null
  const url = new URL(response.url())
  if (url.origin !== scope.origin || url.pathname !== quotePath) return null
  const request = response.request()
  if (request.method() !== 'POST') return null

  let input
  try {
    input = request.postDataJSON()
  } catch {
    return null
  }
  if (input?.offer_reference !== scope.selectedOffer || input.annual_consumption_kwh !== scope.annualKwh
    || typeof input.quote_attempt_id !== 'string' || !uuidV4.test(input.quote_attempt_id)
    || typeof input.price_area_code !== 'string' || !priceArea.test(input.price_area_code)) return null

  return { attempt: input.quote_attempt_id, priceArea: input.price_area_code }
}

export function matchesPreflightQuoteResponse(response, scope) {
  return quoteRequest(response, scope) !== null
}

// Only accept the very response recorded by the page listener, never a lookalike.
export function observedQuoteResponse(response, seen) {
  return response && seen.has(response) ? response : null
}

export async function verifyPreflightQuoteResponse(response, scope) {
  const request = quoteRequest(response, scope)
  if (!request) throw new Error('quote_preflight_observation_missing')

  const status = response.status()
  if (status < 200 || status >= 300) throw new Error('quote_preflight_http_not_successful')

  const body = await response.json().catch(() => null)
  const quote = body?.data
  if (typeof body?.upstream_request_id !== 'string' || !uuidV4.test(body.upstream_request_id)
    || quote?.canonical_source !== 'ops' || quote.contract?.offer_reference !== scope.selectedOffer
    || quote.annual_consumption_kwh !== scope.annualKwh || quote.price_area_code !== request.priceArea
    || !text(quote.ops_quote_reference) || !text(quote.pricing_snapshot_reference)
    || quote.pricing_snapshot_schema_version !== pricingSchema
    || !Number.isFinite(quote.totalMonthlyCostInclVatSek)
    || (quote.publication_revision != null && (!Number.isSafeInteger(quote.publication_revision) || quote.publication_revision < 0))) {
    throw new Error('quote_preflight_evidence_incomplete')
  }

  return {
    pathname: quotePath,
    status,
    canonical_source: 'ops',
    price_area: request.priceArea,
    pricing_snapshot_schema_version: quote.pricing_snapshot_schema_version,
    publication_revision: quote.publication_revision ?? null,
    ops_receipt_fingerprint: receiptFingerprint(body.upstream_request_id, quote.ops_quote_reference,
      scope.selectedOffer, request.priceArea),
    quote_binding_fingerprint: createHash('sha256').update(JSON.stringify([
      request.attempt, quote.ops_quote_reference, quote.pricing_snapshot_reference,
    ])).digest('hex'),
  }
}

function receiptFingerprint(requestId, reference, offer, area) {
  return createHash('sha256').update(JSON.stringify([requestId, reference, offer, area])).digest('hex')
}

// For a separately collected OPS log projection. The Web request ID is unrelated.
export function verifyOpsQuoteReceipt(proof, row, expected) {
  const meta = row?.metadata
  return text(expected?.companyId) && text(expected?.clientId)
    && row?.company_id === expected.companyId && row.api_client_id === expected.clientId
    && row.route === '/api/v1/website/quote' && row.method === 'POST' && row.status_code === 201
    && meta?.idempotency_replayed === false && text(meta.request_id) && uuidV4.test(meta.request_id)
    && text(meta.quote_reference) && text(meta.offer_reference) && priceArea.test(meta.price_area)
    && proof?.pricing_snapshot_schema_version === pricingSchema && proof.price_area === meta.price_area
    && proof.ops_receipt_fingerprint === receiptFingerprint(meta.request_id, meta.quote_reference,
      meta.offer_reference, meta.price_area)
}
