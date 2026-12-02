#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.2 (API contract remediation package P6).
// Documents the additive optional `direction` filter on customer metering
// values and the per-row direction field (API-172), the 422 codes of its
// filter validation (API-170/171) and keeps the API-08 x-api-key sunset. The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. P5 adds the
// customer write refusals (429 Retry-After, support_text_too_long, move-out
// identity/object checks) to the unpublished customer-portal document. P7 adds
// (API-113) the Staff list has_more field with the opt-in include_total=false
// light page. P8 adds Staff file headers on the download only (API-29), the
// rate-limit unit (API-137) and string-only notification references. Idempotent:
// running it again on the prepared documents changes nothing. AUD-API-2026-12-02 adds the
// website quote retry outcomes (503 completion vs store outage, 500 releases the key). Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-01.2'
const LEGACY_API_KEY_SUNSET_AT = require('../lib/integrations/legacyApiCompatibility.json').legacyApiKeyHeader.sunset_at
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-01.1',
  'customer-portal-v1': '2026-12-01.1',
  'staff-v1': '2026-12-01.1',
}

function replaceVersion(value, previous) {
  if (typeof value === 'string') return value.split(previous).join(VERSION)
  if (Array.isArray(value)) return value.map((item) => replaceVersion(item, previous))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceVersion(item, previous)]))
  }
  return value
}

// Moves the current document to VERSION and adds the versioned route for
// VERSION next to the preserved route of the previous revision.
function bumpRelease(original, previous) {
  if (![previous, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = replaceVersion(original, previous)
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    if (!route.startsWith(`/api/v1/openapi/${previous}/`)) {
      paths[route] = spec.paths[route]
      continue
    }
    const next = replaceVersion(item, previous)
    for (const operation of Object.values(next)) {
      if (operation && typeof operation.operationId === 'string') {
        operation.operationId = operation.operationId.replace(previous.replace(/\D/g, ''), VERSION.replace(/\D/g, ''))
      }
    }
    paths[route.replace(previous, VERSION)] = next
    paths[route] = structuredClone(item)
  }
  spec.paths = paths
  return spec
}

function appendSentence(target, key, sentence) {
  const current = typeof target[key] === 'string' ? target[key] : ''
  if (current.includes(sentence)) return
  target[key] = current ? `${current} ${sentence}` : sentence
}

function sortResponses(operation) {
  operation.responses = Object.fromEntries(
    Object.entries(operation.responses).sort(([a], [b]) => Number(a) - Number(b)),
  )
}

function appendSentence(target, key, sentence) {
  const current = typeof target[key] === 'string' ? target[key] : ''
  if (current.includes(sentence)) return
  target[key] = current ? `${current} ${sentence}` : sentence
}

function sortResponses(operation) {
  operation.responses = Object.fromEntries(
    Object.entries(operation.responses).sort(([a], [b]) => Number(a) - Number(b)),
  )
}

// ---------------------------------------------------- API-16, API-17, API-18
function resolveParameter(spec, parameter) {
  return parameter.$ref ? spec.components.parameters[parameter.$ref.split('/').pop()] : parameter
}

function addQueryParameter(spec, operation, parameter) {
  operation.parameters = operation.parameters ?? []
  const exists = operation.parameters.some((item) => {
    const resolved = resolveParameter(spec, item)
    return resolved?.in === 'query' && resolved.name === (parameter.$ref ? resolveParameter(spec, parameter).name : parameter.name)
  })
  if (!exists) operation.parameters.push(parameter)
}

// ------------------------------------------------------------- API-172
const DIRECTIONS = ['consumption', 'production', 'net_consumption', 'net_production']

function documentMeteringDirection(spec) {
  const metering = spec.paths['/api/v1/customer/metering-values'].get
  addQueryParameter(spec, metering, {
    name: 'direction',
    in: 'query',
    required: false,
    schema: { type: 'string', enum: DIRECTIONS },
    description: 'Only values of this series direction. Without the parameter every stored direction is returned, as before. Use the same value for every page; a cursor from another direction returns 400. Any other value returns 422 invalid_direction.',
  })
  appendSentence(metering, 'description', 'Each value carries direction (consumption, production, net_consumption or net_production) so series of the same metering point and period can be told apart; the same field is returned for metering_values in the portal bundle.')
  for (const parameter of metering.parameters) {
    const resolved = resolveParameter(spec, parameter)
    if (resolved?.in !== 'query') continue
    if (resolved.name === 'facility_id') appendSentence(resolved, 'description', 'It must contain exactly 18 digits after removing spaces and hyphens; otherwise 422 invalid_facility_id.')
    if (resolved.name === 'from' || resolved.name === 'to') appendSentence(resolved, 'description', 'An invalid date returns 422 invalid_date; a range ending before it starts returns 422 invalid_date_range.')
  }
}

// ------------------------------------- P5: API-58/59/65/67/68/70/71/73
// Documents existing runtime behaviour of the customer write routes: the
// per-customer support quotas (429 support_quota_exceeded with Retry-After,
// 429 attachment_quota_exceeded), field errors instead of silent truncation,
// the move-out identity/object checks and the reference-set notification batch.
function ensureRetryAfter(spec, operation) {
  const response = operation.responses['429']
  if (!response) return
  if (response.$ref) operation.responses['429'] = structuredClone(spec.components.responses[response.$ref.split('/').pop()])
  const resolved = operation.responses['429']
  resolved.headers = resolved.headers ?? {}
  if (!resolved.headers['Retry-After']) resolved.headers['Retry-After'] = { $ref: '#/components/headers/RetryAfter' }
}

function documentCustomerWriteRefusals(spec) {
  const cases = spec.paths['/api/v1/customer/support/cases'].post
  const messages = spec.paths['/api/v1/customer/support/cases/{reference}/messages'].post
  const attachments = spec.paths['/api/v1/customer/support/cases/{reference}/attachments'].post
  const moveOut = spec.paths['/api/v1/customer/move-out'].post
  const notifications = spec.paths['/api/v1/customer/notifications/read'].post
  for (const operation of [cases, messages]) {
    ensureRetryAfter(spec, operation)
    appendSentence(operation.responses['422'], 'description', 'support_text_too_long: title (above 180 characters), message (above 8000 characters) or category (above 120 characters) exceeds its documented limit after trimming; error.field names the field. Text is never shortened.')
  }
  appendSentence(cases.responses['429'], 'description', 'support_quota_exceeded: the end customer opened 50 support cases in the last 24 hours. Nothing was written; Retry-After (86400) gives a conservative delay and the same Idempotency-Key and payload may be retried.')
  appendSentence(cases.responses['409'], 'description', 'idempotency_conflict is also returned when the Idempotency-Key already identifies a support case of this customer opened by another API client or with other content.')
  appendSentence(cases.responses['201'], 'description', 'Idempotency-Replayed is true when an earlier attempt with the same key had already created this case.')
  appendSentence(messages.responses['429'], 'description', 'support_quota_exceeded: the end customer sent 150 messages in the last hour (the first message of a new case counts but is not checked). Nothing was written; Retry-After (3600) gives a conservative delay and the same Idempotency-Key and payload may be retried.')
  ensureRetryAfter(spec, attachments)
  appendSentence(attachments.responses['429'], 'description', 'attachment_quota_exceeded: the end customer uploaded 20 attachments in the last 24 hours (staff files never count). The slot is reserved atomically; nothing was written and the same Idempotency-Key may be retried later.')
  appendSentence(attachments.responses['503'], 'description', 'attachment_unavailable: the upload stopped before its content check was stored and nothing of it remains; retry with the same Idempotency-Key, headers and bytes.')
  appendSentence(moveOut.responses['400'], 'description', 'invalid_json_object: new_address, contact_details or metadata was sent with a non-object value (error.field names it); the key is not reserved. invalid_field: authenticated_user_reference is not a non-empty string of at most 200 characters.')
  appendSentence(moveOut.responses['403'], 'description', 'customer_identity_binding_required with error.field authenticated_user_reference: the body field names another account than the linked portal user resolved for the request. The field never selects the customer.')
  appendSentence(notifications, 'description', 'notification_references is a set: duplicates and order do not change the request, so a retry may list the same references in any order under the same Idempotency-Key.')
}

// ------------------------------------------------------------- API-113
function documentStaffCustomerLightPage(spec) {
  const list = spec.paths['/api/v1/staff/customers'].get
  addQueryParameter(spec, list, {
    name: 'include_total',
    in: 'query',
    required: false,
    schema: { type: 'string', enum: ['true', 'false'], default: 'true' },
    description: 'Default true returns the exact total and total_pages as before. false returns a lighter page that only reads page_size + 1 customers and omits total and total_pages; use has_more to decide whether to request the next page. Any other value returns 422 invalid_field.',
  })
  // The default (and every pinned client) keeps the exact total: StaffCustomerPagination keeps its
  // published required fields and only gains the optional has_more. The opt-in light page has its own
  // schema so include_total=false never weakens the default contract.
  const pagination = spec.components.schemas.StaffCustomerPagination
  pagination.properties.has_more = {
    type: 'boolean',
    description: 'Whether a later page has at least one customer. Present in every response.',
  }
  pagination.required = ['page', 'page_size', 'total', 'total_pages']
  pagination.description = 'Default page with the exact total. has_more is additive and present in every response.'
  spec.components.schemas.StaffCustomerLightPagination = {
    type: 'object',
    additionalProperties: false,
    required: ['page', 'page_size', 'has_more'],
    properties: {
      page: { type: 'integer', minimum: 1 },
      page_size: { type: 'integer', minimum: 1, maximum: 100 },
      has_more: { type: 'boolean', description: 'Whether a later page has at least one customer.' },
    },
    description: 'Returned only with include_total=false: no total or total_pages.',
  }
  spec.components.schemas.getApiV1StaffCustomersResponse.properties.data.properties.pagination = {
    oneOf: [
      { $ref: '#/components/schemas/StaffCustomerPagination' },
      { $ref: '#/components/schemas/StaffCustomerLightPagination' },
    ],
  }
}


const REVISION_PATTERN = '^\\d{4}-\\d{2}-\\d{2}\\.\\d+$'
const ALIAS_PATHS = new Set([
  '/api/v1/openapi/poa-archive-v1.json',
  '/api/v1/openapi/website-integration-v1.json',
  '/api/v1/openapi/customer-portal-v1.json',
  '/api/v1/openapi/staff-v1.json',
])

function documentAdvancingVersionHeaders(spec) {
  const documentation = spec.components?.headers?.GridexDocumentationVersion
  if (documentation) {
    documentation.description = 'Current documentation revision of the deployment that served this business response (the info.version of the current OpenAPI document). It advances with new documentation revisions and does not change contract_schema_version or the supported wire schema.'
    documentation.schema = { type: 'string', pattern: REVISION_PATTERN }
  }
  for (const path of ALIAS_PATHS) {
    for (const status of ['200', '304']) {
      const header = spec.paths[path]?.get?.responses?.[status]?.headers?.['X-Gridex-Contract-Version']
      if (!header) continue
      header.description = 'Documentation revision (info.version) of the current OpenAPI document being served. This alias advances to each new revision; pin a versioned URL for a fixed revision. Business responses use x-contract-schema-version.'
      header.schema = { type: 'string', pattern: REVISION_PATTERN }
    }
  }
}

// API-08: the legacy header stays accepted until the single catalogue sunset.
function documentLegacyApiKeySunset(spec) {
  const legacy = spec.components?.securitySchemes?.legacyApiKeyAuth
  if (!legacy) return
  legacy.description = `Deprecated compatibility header. New integrations MUST use Authorization: Bearer <GRIDEX_API_KEY>. Still accepted until the sunset ${LEGACY_API_KEY_SUNSET_AT}; responses to x-api-key requests carry Deprecation and Sunset headers.`
  legacy['x-sunset'] = LEGACY_API_KEY_SUNSET_AT
}


// ------------------------------------------------- API-29 (package P8)
// File headers belong to the binary attachment download only; JSON Staff
// responses never carry them. The download also declares the Content-Length
// and Content-Security-Policy it actually sends.
const FILE_ONLY_HEADERS = ['X-Gridex-Sha256', 'Content-Disposition', 'X-Content-Type-Options']
const STAFF_FILE_PATH = '/api/v1/staff/cases/{reference}/attachments/{attachmentReference}/file'

function documentStaffFileHeaders(spec) {
  for (const [path, item] of Object.entries(spec.paths)) {
    if (!path.startsWith('/api/v1/staff/')) continue
    for (const operation of Object.values(item)) {
      for (const response of Object.values(operation?.responses ?? {})) {
        if (!response?.headers || !response.content?.['application/json']) continue
        for (const header of FILE_ONLY_HEADERS) delete response.headers[header]
      }
    }
  }
  const download = spec.paths[STAFF_FILE_PATH]?.get?.responses?.['200']
  if (!download) throw new Error('Staff attachment download response missing')
  download.headers = download.headers ?? {}
  download.headers['Content-Length'] = { description: 'Exact byte length of the released attachment.', schema: { type: 'integer', minimum: 0 } }
  download.headers['Content-Security-Policy'] = { description: "Always default-src 'none'; sandbox. The file is never rendered as active content.", schema: { type: 'string' } }
}

// ------------------------------------------------- API-137 (package P8)
const RATE_LIMIT_UNIT = 'Request limit of the current window. Limits apply per API client and operation: the operation is the HTTP method class and the route template, so resource references in the path do not create separate limits, and reads and writes on the same path are counted separately. Write and expensive operations consume more of the configured per-minute budget than reads.'

function documentRateLimitUnit(spec) {
  const header = spec.components?.headers?.RateLimitLimit
  if (!header) throw new Error('RateLimitLimit header component missing')
  header.description = RATE_LIMIT_UNIT
}

// --------------------------------------- API-178 contract variant (P8)
// The route rejects null elements with 422 notification_reference_invalid.
function documentNotificationReadElements(spec) {
  const items = spec.components?.schemas?.CustomerNotificationReadRequest?.properties?.notification_references?.items
  if (!items) throw new Error('CustomerNotificationReadRequest items missing')
  items.type = 'string'
}

// ------------------------------------------------------- AUD-API-2026-12-02 O1/O2
// The quote 503 is either an idempotency store outage (nothing ran) or a stored quote whose
// receipt could not be bound to the key; website_quote_failed releases the key.
const QUOTE_STORE_OUTAGE = 'organization-scoped idempotency store unavailable. No new quote execution was started.'
function documentQuoteRetryOutcomes(spec) {
  const quote = spec.paths['/api/v1/website/quote'].post
  const unavailable = quote.responses['503']
  const failed = quote.responses['500']
  if (!unavailable || unavailable.$ref || !failed || failed.$ref) throw new Error('website quote 500/503 responses missing')
  if (unavailable.description === QUOTE_STORE_OUTAGE) {
    unavailable.description = 'idempotency_store_unavailable: the organization-scoped idempotency store is unavailable; no new quote execution was started.'
  }
  appendSentence(unavailable, 'description', 'idempotency_completion_unavailable: the quote was calculated and stored, but its receipt could not be bound to the Idempotency-Key (also when a business rejection could not be stored as the receipt). Retry with the same key and payload (retryable=true): an identical retry within 60 seconds answers 409 idempotency_in_progress; afterwards it runs again.')
  appendSentence(failed, 'description', 'website_quote_failed (retryable=true): the attempt stopped and its Idempotency-Key was released, so the identical request may be retried with the same Idempotency-Key.')
}

const documenters = {
  'website-integration-v1': [documentLegacyApiKeySunset, documentAdvancingVersionHeaders, documentRateLimitUnit, documentQuoteRetryOutcomes],
  'customer-portal-v1': [documentLegacyApiKeySunset, documentMeteringDirection, documentCustomerWriteRefusals, documentAdvancingVersionHeaders, documentRateLimitUnit, documentNotificationReadElements],
  'staff-v1': [documentLegacyApiKeySunset, documentStaffCustomerLightPage, documentAdvancingVersionHeaders, documentRateLimitUnit, documentStaffFileHeaders],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')), PREVIOUS[name])
  for (const step of steps) step(spec)
  Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
