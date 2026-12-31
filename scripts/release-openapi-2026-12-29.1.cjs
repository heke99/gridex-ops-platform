#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Website ordering terms and two separate decisions. Keep old documents immutable.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-29.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-25.1',
  'customer-portal-v1': '2026-12-25.1',
  'staff-v1': '2026-12-25.1',
  'poa-archive-v1': '2026-12-25.1',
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

const text = { type: 'string', minLength: 1 }
const version = { type: 'string', const: 'payment_obligation_v1' }
const digest = { type: 'string', pattern: '^[0-9a-f]{64}$' }
const strict = (properties, required = Object.keys(properties)) => ({
  type: 'object', additionalProperties: false, required, properties,
})
const payment = strict({ version, text, button: text })
const price = strict({
  kind: { type: 'string', enum: ['quarter_hour', 'fixed'] },
  negativePrice: { type: 'string', enum: ['floor_zero', 'pay_negative_spot_only'] },
  adjustmentOrePerKwh: text, monthlyFeeSekExVat: text, fixedOrePerKwh: text,
  monthlyFeePartialMonth: { type: 'string', enum: ['per_day', 'full'] },
  sharedUnusedCompensated: { type: 'boolean' },
}, ['kind', 'negativePrice', 'adjustmentOrePerKwh', 'monthlyFeeSekExVat'])
const receipt = strict({
  sequence_number: { type: 'string', pattern: '^[1-9][0-9]*$' }, sha256: digest,
  valid_from: { type: 'string', format: 'date' }, created_at: { type: 'string', format: 'date-time' },
  terms_text: text, examples: text, optional_payment: text, price_model: price,
}, ['sequence_number', 'sha256', 'valid_from', 'created_at', 'terms_text', 'price_model'])
receipt.if = { properties: { price_model: { properties: { negativePrice: { const: 'pay_negative_spot_only' } } } } }
receipt.then = { required: ['examples', 'optional_payment'] }
receipt.else = { not: { required: ['optional_payment'] } }
const orderTerms = {
  ...strict({ payment_obligation: payment, production_receipt_terms: receipt }, ['payment_obligation']),
  description: 'For a complete private consumption offer, show the payment text and use the exact payment button label at the final order step. Show the applicable receipt terms, deduction and examples before signing. Render optional_payment as a separate unchecked opt-in only when supplied.',
}
const confirmation = {
  ...strict({
    payment_obligation: strict({ version, accepted: { type: 'boolean', const: true } }),
    production_receipt_terms: strict({ sha256: digest, accepted: { type: 'boolean' } }),
  }, ['payment_obligation']),
  description: 'Required for a private consumption order. Include production_receipt_terms exactly when offered and echo its current sha256. Send accepted=true only for a separate explicit opt-in to optional_payment. Otherwise send false for a zero floor. Missing, stale or invalid confirmation returns HTTP 422 order_confirmation_invalid.',
}
function documentOrder(spec) {
  const { WebsiteLegalBundle, CustomerApplicationRequest } = spec.components.schemas
  WebsiteLegalBundle.properties.order_terms = orderTerms
  CustomerApplicationRequest.properties.consents = {
    type: 'object', additionalProperties: false,
    properties: {
      early_start_request: strict({ requested: { type: 'boolean', const: true }, version: { type: 'integer', minimum: 1 } }),
      order_confirmation: confirmation,
      dynamic_price_consent: {
        ...strict({ accepted: { type: 'boolean', const: true }, risk_information_version: { type: 'string', const: 'dynpris-risk-2026-12' } }),
        description: 'Required when the chosen offer has an hourly or quarter-hour price, or is a mixed contract whose variable part follows the hour or quarter-hour. Send it only after the customer has read the risk information and actively checked a separate, unchecked box. A missing or outdated consent returns HTTP 422 dynamic_price_consent_required.',
      },
    },
  }
}

const documenters = {
  'website-integration-v1': [documentOrder],
  'customer-portal-v1': [],
  'staff-v1': [],
  'poa-archive-v1': [],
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
