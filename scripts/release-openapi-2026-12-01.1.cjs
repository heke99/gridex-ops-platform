#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.1 (API contract remediation package P1).
// Publishes OpenAPI text for runtime behaviour that is already shipped. The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. Idempotent:
// running it again on the prepared documents changes nothing. Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-01.1'
// Historical value published in the immutable 2026-12-01.1 documents. The current
// cutoff lives in lib/integrations/legacyApiCompatibility.json (2026-12-01.2 on).
const LEGACY_API_KEY_SUNSET_AT = '2027-03-31T23:59:59.000Z'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
// The POA archive is an independent document with its own previous revision.
const PREVIOUS = {
  'website-integration-v1': '2026-11-23.1',
  'customer-portal-v1': '2026-11-23.1',
  'staff-v1': '2026-11-23.1',
  'poa-archive-v1': '2026-10-19.1',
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

// ------------------------------------------------------------- API-01
// OpenAPI 3.1 Security Scheme Objects have no `deprecated` field. Keep the
// information as the x-deprecated extension so strict validators accept it.
function documentLegacyApiKeyScheme(spec) {
  const scheme = spec.components?.securitySchemes?.legacyApiKeyAuth
  if (!scheme) return
  if (Object.hasOwn(scheme, 'deprecated')) {
    const { deprecated, ...rest } = scheme
    spec.components.securitySchemes.legacyApiKeyAuth = { ...rest, 'x-deprecated': deprecated === true }
  }
  // API-08 owner decision: supported until the single catalogue sunset.
  const legacy = spec.components.securitySchemes.legacyApiKeyAuth
  legacy.description = `Deprecated compatibility header. New integrations MUST use Authorization: Bearer <GRIDEX_API_KEY>. Still accepted until the sunset ${LEGACY_API_KEY_SUNSET_AT}; responses to x-api-key requests carry Deprecation and Sunset headers.`
  legacy['x-sunset'] = LEGACY_API_KEY_SUNSET_AT
}

// --------------------------------------------- API-05, API-66, API-75, API-87
// Statuses the mounted routes already return but the operations did not list.
function errorLike(operation, description) {
  const template = ['400', '409', '422', '404'].map((status) => operation.responses[status]).find(Boolean)
  if (!template) throw new Error('No error response template for operation')
  return { ...structuredClone(template), description }
}

function addResponse(spec, path, method, status, response) {
  const operation = spec.paths[path]?.[method]
  if (!operation) throw new Error(`Missing operation ${method.toUpperCase()} ${path}`)
  if (operation.responses[status]) return
  operation.responses[status] = typeof response === 'function' ? response(operation) : response
  sortResponses(operation)
}

const PAYLOAD_TOO_LARGE = 'payload_too_large: the JSON request body exceeds 256000 bytes. Nothing is stored; send a smaller body.'
const INTERNAL_ERROR = 'internal_error: an unexpected server error. The body never contains internal details; retry later with the same Idempotency-Key when the operation requires one.'

function documentWebsiteStatuses(spec) {
  const applications = '/api/v1/website/customer-applications'
  addResponse(spec, applications, 'post', '413', (op) => errorLike(op, PAYLOAD_TOO_LARGE))
  addResponse(spec, applications, 'post', '500', (op) => errorLike(op, INTERNAL_ERROR))
  const status = `${applications}/{application_number}`
  addResponse(spec, status, 'get', '401', { $ref: '#/components/responses/Unauthorized' })
  addResponse(spec, status, 'get', '403', { $ref: '#/components/responses/Forbidden' })
  addResponse(spec, status, 'get', '429', { $ref: '#/components/responses/RateLimited' })
  addResponse(spec, status, 'get', '500', (op) => errorLike(op, INTERNAL_ERROR))
  addResponse(spec, '/api/v1/website/customer-events', 'post', '422', (op) => errorLike(op, 'The customer event failed business validation; error.code and error.field identify the rejected value.'))
  addResponse(spec, '/api/v1/website/portfolio-prices', 'get', '500', (op) => errorLike(op, INTERNAL_ERROR))
}

function documentCustomerPortalStatuses(spec) {
  addResponse(spec, '/api/v1/customer/invoices/{id}', 'get', '404', (op) => errorLike(op, 'resource_not_found: no invoice with this reference belongs to the verified customer.'))
  for (const [path, notFound] of [
    ['/api/v1/customer/profile-update', 'resource_not_found: the verified customer account was not found for this organization.'],
    ['/api/v1/customer/move-out', 'resource_not_found: the facility or contract reference does not belong to the verified customer.'],
    ['/api/v1/customer/notifications/read', 'notification_reference_not_found: a notification reference does not belong to the verified customer; no notification is marked as read.'],
    ['/api/v1/customer/sync', 'resource_not_found: the customer account to link was not found for this organization.'],
  ]) {
    addResponse(spec, path, 'post', '404', (op) => errorLike(op, notFound))
    addResponse(spec, path, 'post', '413', (op) => errorLike(op, PAYLOAD_TOO_LARGE))
  }
  for (const path of ['/api/v1/customer/support/cases', '/api/v1/customer/support/cases/{reference}/messages']) {
    addResponse(spec, path, 'post', '413', (op) => errorLike(op, PAYLOAD_TOO_LARGE))
  }
  for (const path of ['/api/v1/customer/support/cases', '/api/v1/customer/support/cases/{reference}/messages', '/api/v1/customer/support/cases/{reference}/attachments']) {
    const created = spec.paths[path].post.responses['201']
    created.headers = created.headers ?? {}
    created.headers['Idempotency-Replayed'] = {
      description: 'true when the stored result of an earlier identical request (same Idempotency-Key and body) is returned and nothing new is stored; false for a new write.',
      schema: { type: 'string', enum: ['true', 'false'] },
    }
  }
  appendSentence(spec.paths['/api/v1/customer/sync'].post, 'description', 'The JSON request body may be at most 256000 bytes; larger bodies return 413 payload_too_large.')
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

function documentCustomerPortalQueries(spec) {
  spec.components.parameters.PortalPageLimit = {
    name: 'limit',
    in: 'query',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: 'Maximum number of items in this page. Values above 100 are capped at 100; a missing or invalid value uses 50.',
  }
  spec.components.parameters.PortalPageCursor = {
    name: 'cursor',
    in: 'query',
    required: false,
    schema: { type: 'string' },
    description: 'Opaque continuation value from the previous response. Send it unchanged with the same filters to read the next page. It is bound to the organization, the verified customer and the list; a modified or foreign cursor returns 400.',
  }
  for (const resource of ['contracts', 'documents', 'events', 'invoices', 'legal-acceptances', 'metering-values', 'notifications', 'powers-of-attorney', 'sites']) {
    const operation = spec.paths[`/api/v1/customer/${resource}`].get
    addQueryParameter(spec, operation, { $ref: '#/components/parameters/PortalPageLimit' })
    addQueryParameter(spec, operation, { $ref: '#/components/parameters/PortalPageCursor' })
    appendSentence(operation, 'description', resource === 'sites'
      ? 'Paged: read page.sites.has_more and send page.sites.next_cursor as cursor to read the next page of sites. A single response is not the complete list while has_more is true.'
      : 'Paged: read page.has_more and send page.next_cursor as cursor to read the next page. A single response is not the complete list while has_more is true.')
  }
  const metering = spec.paths['/api/v1/customer/metering-values'].get
  addQueryParameter(spec, metering, { name: 'from', in: 'query', required: false, schema: { type: 'string' }, description: 'Only values whose period_start is at or after this ISO 8601 instant. Use the same value for every page.' })
  addQueryParameter(spec, metering, { name: 'to', in: 'query', required: false, schema: { type: 'string' }, description: 'Only values whose period_end is at or before this ISO 8601 instant. Use the same value for every page.' })
  addQueryParameter(spec, metering, { name: 'facility_id', in: 'query', required: false, schema: { type: 'string' }, description: 'Only values for this facility id of the verified customer. Use the same value for every page.' })

  const bundleParameters = [
    { name: 'summary', in: 'query', required: false, schema: { type: 'string', enum: ['1', 'true', 'yes'] }, description: 'Summary mode: limits metering_values, documents and events to 30 items each unless the matching *_limit is supplied. Any other value means full mode.' },
    { name: 'include', in: 'query', required: false, schema: { type: 'string' }, description: 'Comma-separated optional sections to read: metering_values, documents, events, invoices, notifications. Omitted sections are not read and are returned as empty lists; contracts, sites, metering_points, powers_of_attorney, legal_acceptances and website_applications are always read. Without include every optional section is read.' },
    { name: 'metering_values_limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1 }, description: 'Maximum number of metering_values items.' },
    { name: 'documents_limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1 }, description: 'Maximum number of documents items.' },
    { name: 'events_limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1 }, description: 'Maximum number of events items.' },
  ]
  const bundle = spec.paths['/api/v1/customer/portal-bundle']
  spec.components.schemas.PortalBundleUnavailableEnvelope = {
    type: 'object',
    additionalProperties: false,
    required: ['data', 'request_id', 'contract_schema_version'],
    description: 'A required bundle section (contracts, sites or metering points) could not be read. data contains every section that was read; data.bundle_status lists the unavailable sections. Retry the bundle or read the listed resources separately.',
    properties: {
      ...structuredClone(spec.components.schemas.ClosedPortalResourceEnvelope.properties),
      data: {
        type: 'object',
        required: ['bundle_status'],
        properties: {
          bundle_status: {
            type: 'object',
            required: ['status', 'complete', 'unavailable_sections', 'warnings'],
            properties: {
              status: { type: 'string', const: 'unavailable' },
              complete: { type: 'boolean', const: false },
              unavailable_sections: { type: 'array', items: { type: 'string' } },
              warnings: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    },
  }
  for (const method of ['get', 'post']) {
    for (const parameter of bundleParameters) addQueryParameter(spec, bundle[method], structuredClone(parameter))
    const unavailable = bundle[method].responses['503']
    const schema = unavailable.content['application/json'].schema
    if (!schema.oneOf) {
      unavailable.content['application/json'].schema = {
        oneOf: [schema, { $ref: '#/components/schemas/PortalBundleUnavailableEnvelope' }],
      }
      appendSentence(unavailable, 'description', 'When a required bundle section is unavailable the body is PortalBundleUnavailableEnvelope: the sections that were read plus data.bundle_status.status unavailable.')
    }
  }
}

// ------------------------------------------------------------- API-15
// Current-document aliases and business responses advance with every new
// documentation revision. A frozen document must therefore describe them by
// format, not by the revision that happened to be current when it was frozen.
// Versioned immutable routes keep their exact const.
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

const documenters = {
  'website-integration-v1': [documentLegacyApiKeyScheme, documentWebsiteStatuses, documentAdvancingVersionHeaders],
  'customer-portal-v1': [documentLegacyApiKeyScheme, documentCustomerPortalStatuses, documentCustomerPortalQueries, documentAdvancingVersionHeaders],
  'staff-v1': [documentLegacyApiKeyScheme, documentAdvancingVersionHeaders],
  'poa-archive-v1': [documentLegacyApiKeyScheme, documentAdvancingVersionHeaders],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')), PREVIOUS[name])
  for (const step of steps) step(spec)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  }
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
