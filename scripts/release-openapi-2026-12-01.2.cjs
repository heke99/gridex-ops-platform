#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.2 (API contract remediation package P6).
// Documents the additive optional `direction` filter on customer metering
// values and the per-row direction field (API-172), the 422 codes of its
// filter validation (API-170/171) and keeps the API-08 x-api-key sunset. The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. Idempotent:
// running it again on the prepared documents changes nothing. Run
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

const documenters = {
  'website-integration-v1': [documentLegacyApiKeySunset, documentAdvancingVersionHeaders, documentRateLimitUnit],
  'customer-portal-v1': [documentLegacyApiKeySunset, documentMeteringDirection, documentAdvancingVersionHeaders, documentRateLimitUnit, documentNotificationReadElements],
  'staff-v1': [documentLegacyApiKeySunset, documentAdvancingVersionHeaders, documentRateLimitUnit, documentStaffFileHeaders],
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
