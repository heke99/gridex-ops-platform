#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-10.1 (AUD-API-2026-12-02, owner decision 2026-12-10).
// Documents the website quote retry outcomes of PR #1376: 503 distinguishes the
// idempotency store outage, an attempt whose result could not be bound to the
// Idempotency-Key (F4/F5, O1) and an unavailable credential response profile; 500
// website_quote_failed releases the key (O2). It corrects the client x-request-id
// parameter of the Customer Portal and POA archive documents to lib/api/requestId.ts
// (1-128 characters of [A-Za-z0-9._:-]; the earlier documents said maxLength 200) and states
// where a valid value appears; it never replaces the server request id. Staff versioned
// routes get their own release in the summary. The default wire contract and the minimum
// supported revision are unchanged, and every prior immutable artifact is preserved byte
// for byte. Idempotent: running it again on the prepared documents changes nothing. Run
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

const versionPath = (version, name) => `/api/v1/openapi/${version}/${name}.json`
const compactVersion = (version) => version.replace(/\D/g, '')

// Targeted bump: only the document version fields and the new versioned route change. The
// versioned route of VERSION is a copy of the previous revision's route whose summary,
// description and operationId name VERSION; X-Gridex-Contract-Version consts follow from
// documentVersionedOpenApiHeaders and the release manifest consts from releaseManifestSchemas.
// No other occurrence of the previous version string is rewritten.
function bumpRelease(original, previous) {
  if (![previous, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = structuredClone(original)
  spec.info.version = VERSION
  if (spec['x-gridex-release-version'] !== undefined) {
    if (spec['x-gridex-release-version'] !== previous) throw new Error('unexpected x-gridex-release-version')
    spec['x-gridex-release-version'] = VERSION
  }
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    const match = /^\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/([a-z0-9-]+)\.json$/.exec(route)
    if (match?.[1] === previous) {
      const next = structuredClone(item)
      for (const operation of Object.values(next)) {
        if (!operation || typeof operation !== 'object') continue
        for (const key of ['summary', 'description']) {
          if (typeof operation[key] === 'string') operation[key] = operation[key].split(previous).join(VERSION)
        }
        if (typeof operation.operationId === 'string') {
          operation.operationId = operation.operationId.replace(compactVersion(previous), compactVersion(VERSION))
        }
      }
      paths[versionPath(VERSION, match[2])] = next
    }
    paths[route] = spec.paths[route]
  }
  spec.paths = paths
  return spec
}

// The Staff versioned routes all carried the summary of the first Staff release
// ("Immutable Staff OpenAPI release 2026-10-04"). Earlier artifacts keep their bytes; from
// VERSION each summary names its own revision, like its description already does.
function documentStaffReleaseSummaries(spec) {
  for (const [route, item] of Object.entries(spec.paths)) {
    const version = /^\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/staff-v1\.json$/.exec(route)?.[1]
    if (version && item.get) item.get.summary = `Immutable Staff OpenAPI release ${version}`
  }
}

// ------------------------------------------------------- AUD-API-2026-12-02 O1/O2 (F4/F5)
// The quote 503 is an idempotency store outage (nothing ran), an attempt whose result could not
// be bound to the key as its receipt, or an unavailable credential response profile;
// website_quote_failed releases the key.
const QUOTE_STORE_OUTAGE = 'organization-scoped idempotency store unavailable. No new quote execution was started.'
const QUOTE_FAILED = 'Quote creation failed'
const QUOTE_503 = [
  'idempotency_store_unavailable (retryable=true): the organization-scoped idempotency store is unavailable; no new quote execution was started.',
  'idempotency_completion_unavailable (retryable=true): the attempt finished but its result could not be stored as the receipt of the Idempotency-Key. Either the quote was calculated and stored, or the request was refused as a business rejection and no quote was stored.',
  'Retry with the same Idempotency-Key and payload: an identical retry within 60 seconds of the original attempt\'s start answers 409 idempotency_in_progress; after that the request is processed again and a stored quote is calculated anew.',
  'api_contract_profile_unavailable (retryable=false): the response profile configured on the API credential is unavailable; the request was refused before any quote execution or Idempotency-Key claim and needs an operator correction, not a retry.',
].join(' ')
const QUOTE_500 = [
  'Quote creation failed with website_quote_failed (retryable=true): the attempt stopped and its Idempotency-Key was released, so the identical request may be retried with the same Idempotency-Key.',
  'If the release cannot be confirmed, the key is marked failed and a retry with it answers 409 idempotency_previous_attempt_failed; use a new Idempotency-Key.',
  'If marking it failed cannot be confirmed either, the key stays in progress: an identical retry answers 409 idempotency_in_progress until 60 seconds after the original attempt started, and after that the quote is calculated again.',
].join(' ')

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
// Like Staff: a valid value is at most a client correlation value and never replaces the
// server request id. Where it appears follows the actual routes:
// - Customer Portal JSON responses take request_id and X-Request-ID from customerPortalJson
//   (lib/customer-portal/externalApi.ts), never from the header; only the binary support
//   attachment download echoes it in X-Request-ID (lib/customer-service/supportApiHandlers.ts).
//   logIntegrationApiRequest stores it as the log id when a route passes no own request id.
// - POA archive success responses use one server UUID for body, header and log
//   (lib/customer-portal/poaArchiveRoutes.ts); only refusal log entries can carry it.
const CLIENT_REQUEST_ID_SCHEMA = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]{1,128}$' }
const CLIENT_REQUEST_ID_FORMAT = 'Optional client correlation value: 1-128 characters of A-Z, a-z, 0-9, ".", "_", ":" or "-" (surrounding whitespace is trimmed).'
const CLIENT_REQUEST_ID_INVALID = 'Any other value, including a longer one, does not reject the request; it is ignored and treated as absent.'
const CLIENT_REQUEST_ID_DESCRIPTION = {
  'customer-portal-v1': [
    CLIENT_REQUEST_ID_FORMAT,
    'It never replaces the server request id: request_id in every JSON body (including errors) and X-Request-ID on JSON responses are always issued by the server.',
    'A valid value is returned only in X-Request-ID of the binary support attachment download (GET /api/v1/customer/support/cases/{reference}/attachments/{attachmentReference}), where a server-issued UUID is used when it is absent or invalid.',
    'Otherwise it is only recorded for support correlation in the Gridex request log, where it can differ from the returned request_id.',
    CLIENT_REQUEST_ID_INVALID,
  ].join(' '),
  'poa-archive-v1': [
    CLIENT_REQUEST_ID_FORMAT,
    'It never replaces the server request id and is never returned: request_id in the body, X-Request-ID (including on the PDF download) and the request log entry of a successful read use the same server-issued UUID.',
    'A valid value is only recorded for support correlation in the Gridex request log of a refused or failed request.',
    CLIENT_REQUEST_ID_INVALID,
  ].join(' '),
}

function documentClientRequestId(spec, name) {
  const parameter = spec.components?.parameters?.RequestId
  if (!parameter || parameter.name !== 'x-request-id' || parameter.in !== 'header') throw new Error('RequestId parameter missing')
  spec.components.parameters.RequestId = {
    name: 'x-request-id',
    in: 'header',
    required: false,
    schema: structuredClone(CLIENT_REQUEST_ID_SCHEMA),
    description: CLIENT_REQUEST_ID_DESCRIPTION[name],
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

const documenters = {
  'website-integration-v1': [documentQuoteRetryOutcomes, documentAdvancingVersionHeaders],
  'customer-portal-v1': [documentClientRequestId, documentAdvancingVersionHeaders],
  'staff-v1': [documentStaffReleaseSummaries, documentAdvancingVersionHeaders],
  'poa-archive-v1': [documentClientRequestId, documentAdvancingVersionHeaders],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')), PREVIOUS[name])
  for (const step of steps) step(spec, name)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  }
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
