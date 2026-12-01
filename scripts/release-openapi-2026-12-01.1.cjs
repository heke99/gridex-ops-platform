#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.1 (API contract remediation package P1).
// Publishes OpenAPI text for runtime behaviour that is already shipped. The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. Idempotent:
// running it again on the prepared documents changes nothing. Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')

const VERSION = '2026-12-01.1'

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

const documenters = {
  'website-integration-v1': [documentLegacyApiKeyScheme, documentWebsiteStatuses],
  'customer-portal-v1': [documentLegacyApiKeyScheme, documentCustomerPortalStatuses],
  'staff-v1': [documentLegacyApiKeyScheme],
  'poa-archive-v1': [documentLegacyApiKeyScheme],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const step of steps) step(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
