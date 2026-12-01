#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-01.2 (API contract remediation package P6).
// Documents the additive optional `direction` filter on customer metering
// values (API-172) and the 422 codes of its filter validation (API-170/171). The
// default wire contract and the minimum supported revision are unchanged, and
// every prior immutable artifact is preserved byte for byte. Idempotent:
// running it again on the prepared documents changes nothing. Run
// `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-01.2'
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

const documenters = {
  'website-integration-v1': [documentAdvancingVersionHeaders],
  'customer-portal-v1': [documentMeteringDirection, documentAdvancingVersionHeaders],
  'staff-v1': [documentAdvancingVersionHeaders],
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
