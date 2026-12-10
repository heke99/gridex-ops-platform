#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-10.1 (AUD-API-2026-12-02, owner decision 2026-12-10).
// Documents the website quote retry outcomes of PR #1376: 503 distinguishes the
// idempotency store outage (nothing ran) from a stored quote whose receipt could not be
// bound to the Idempotency-Key (F4/F5, O1), and 500 website_quote_failed releases the key
// (O2). It also corrects the client x-request-id parameter of the Customer Portal and
// POA archive documents: lib/api/requestId.ts keeps only 1-128 characters of
// [A-Za-z0-9._:-] and replaces any other value with a server-issued UUID (the earlier
// documents said maxLength 200). The default wire contract and the minimum supported
// revision are unchanged, and every prior immutable artifact is preserved byte for
// byte. Idempotent: running it again on the prepared documents changes nothing. Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-10.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-07.1',
  'customer-portal-v1': '2026-12-07.1',
  'staff-v1': '2026-12-07.1',
  'poa-archive-v1': '2026-12-07.1',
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

// ------------------------------------------------------- AUD-API-2026-12-02 O1/O2 (F4/F5)
// The quote 503 is either an idempotency store outage (nothing ran) or a stored quote whose
// receipt could not be bound to the key; website_quote_failed releases the key.
const QUOTE_STORE_OUTAGE = 'organization-scoped idempotency store unavailable. No new quote execution was started.'
const QUOTE_FAILED = 'Quote creation failed'
const QUOTE_503 = 'idempotency_store_unavailable: the organization-scoped idempotency store is unavailable; no new quote execution was started. idempotency_completion_unavailable: the quote was calculated and stored, but its receipt could not be bound to the Idempotency-Key (also when a business rejection could not be stored as the receipt). Both are retryable=true: retry with the same Idempotency-Key and payload. After idempotency_completion_unavailable, an identical retry within 60 seconds of the original attempt\'s start answers 409 idempotency_in_progress; after that the quote is calculated again.'
const QUOTE_500 = 'Quote creation failed with website_quote_failed (retryable=true): the attempt stopped and its Idempotency-Key was released, so the identical request may be retried with the same Idempotency-Key. Only when that release cannot be confirmed is the key marked failed; a retry with it then answers 409 idempotency_previous_attempt_failed and needs a new Idempotency-Key.'

function documentQuoteRetryOutcomes(spec) {
  const quote = spec.paths['/api/v1/website/quote']?.post
  const unavailable = quote?.responses?.['503']
  const failed = quote?.responses?.['500']
  if (!unavailable || unavailable.$ref || !failed || failed.$ref) throw new Error('website quote 500/503 responses missing')
  if (![QUOTE_STORE_OUTAGE, QUOTE_503].includes(unavailable.description)) throw new Error('unexpected website quote 503 description')
  if (![QUOTE_FAILED, QUOTE_500].includes(failed.description)) throw new Error('unexpected website quote 500 description')
  unavailable.description = QUOTE_503
  failed.description = QUOTE_500
}

// ------------------------------------------------------- client x-request-id (lib/api/requestId.ts)
const CLIENT_REQUEST_ID = {
  name: 'x-request-id',
  in: 'header',
  required: false,
  schema: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]{1,128}$' },
  description: 'Optional client correlation value: 1-128 characters of A-Z, a-z, 0-9, ".", "_", ":" or "-" (surrounding whitespace is trimmed). Any other value, including a longer one, does not reject the request; it is ignored and a server-issued UUID is used as the request id instead.',
}

function documentClientRequestId(spec) {
  const parameter = spec.components?.parameters?.RequestId
  if (!parameter || parameter.name !== 'x-request-id' || parameter.in !== 'header') throw new Error('RequestId parameter missing')
  spec.components.parameters.RequestId = structuredClone(CLIENT_REQUEST_ID)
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

const documenters = {
  'website-integration-v1': [documentQuoteRetryOutcomes, documentAdvancingVersionHeaders],
  'customer-portal-v1': [documentClientRequestId, documentAdvancingVersionHeaders],
  'staff-v1': [documentAdvancingVersionHeaders],
  'poa-archive-v1': [documentClientRequestId, documentAdvancingVersionHeaders],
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
