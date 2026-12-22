#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Documentation release 2026-12-22.1 (samlad åtgärdsplan 2026-12-19, API rows).
// - Website: the pre-contract information of a quote and the statement that the customer saw it;
//   without it the application is accepted but the customer signs on a link (contract_signature).
//   A site without facility id needs a power of attorney. The contract feed states VAT and a notice
//   period in days. The quote's price_per_kwh_* fields and the 409/422 codes that lacked documentation.
// - Customer portal: notice_days on a contract 409 customer_identifier_conflict and
//   503 customer_assertion_configuration_required (a new company without a customer login).
// - Both: start_type and move_in_date, how the supply starts.
// - Both: a facility or metering point id with a wrong check digit or length is refused; empty is allowed.
// - Staff: same_party_confirmed on an identity change.
// - POA archive: version bump only.
// The default wire contract and the minimum supported revision are unchanged, and every prior
// immutable artifact is preserved byte for byte. Idempotent: running it again on the prepared
// documents changes nothing. Run `npm run api:materialize` afterwards.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2026-12-22.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = '2026-12-19.1'

const versionPath = (version, name) => `/api/v1/openapi/${version}/${name}.json`
const compactVersion = (version) => version.replace(/\D/g, '')

// Targeted bump, as in 2026-12-19.1: only the document version fields and the new versioned route.
function bumpRelease(original) {
  if (![PREVIOUS, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = structuredClone(original)
  spec.info.version = VERSION
  if (spec['x-gridex-release-version'] !== undefined) {
    if (spec['x-gridex-release-version'] !== PREVIOUS) throw new Error('unexpected x-gridex-release-version')
    spec['x-gridex-release-version'] = VERSION
  }
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    const match = /^\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/([a-z0-9-]+)\.json$/.exec(route)
    if (match?.[1] === PREVIOUS) {
      const next = structuredClone(item)
      for (const operation of Object.values(next)) {
        if (!operation || typeof operation !== 'object') continue
        for (const key of ['summary', 'description']) {
          if (typeof operation[key] === 'string') operation[key] = operation[key].split(PREVIOUS).join(VERSION)
        }
        if (typeof operation.operationId === 'string') {
          operation.operationId = operation.operationId.replace(compactVersion(PREVIOUS), compactVersion(VERSION))
        }
      }
      paths[versionPath(VERSION, match[2])] = next
    }
    paths[route] = spec.paths[route]
  }
  spec.paths = paths
  return spec
}

function schemaOf(spec, name) {
  const schema = spec.components?.schemas?.[name]
  if (!schema?.properties) throw new Error(`${name} missing`)
  return schema
}

/** Sets optional properties right after an existing one; required fields are never changed. */
function addAfter(schema, after, additions) {
  if (!schema.properties[after]) throw new Error(`${after} missing`)
  const properties = {}
  for (const [key, value] of Object.entries(schema.properties)) {
    if (key in additions) continue
    properties[key] = value
    if (key === after) Object.assign(properties, structuredClone(additions))
  }
  schema.properties = properties
}

/** Appends sentences to a description once. */
function describe(target, text, where) {
  if (!target || target.$ref) throw new Error(`${where} missing`)
  if ((target.description ?? '').includes(text)) return
  target.description = [target.description, text].filter(Boolean).join(' ')
}

// ---------------------------------------------------------------- pre-contract information
// lib/customer-contracts/preContractInformation.ts, lib/website/customerApplicationProcess.ts
const PRE_CONTRACT_INFORMATION = JSON.parse(fs.readFileSync('lib/customer-contracts/preContractInformation.schema.json', 'utf8'))
const STATEMENT = {
  type: 'object',
  additionalProperties: false,
  required: ['shown', 'sha256', 'button_text', 'shown_at'],
  description: 'States that the customer saw the quote\'s pre_contract_information and pressed a button with exactly its button_text. '
    + 'Without a correct statement the application is still accepted, but nothing binds the customer: contract_signature is customer_signature_required and Gridex e-mails the customer a signing link.',
  properties: {
    shown: { type: 'boolean', const: true },
    sha256: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'pre_contract_information.sha256 of the quote the customer accepted.' },
    button_text: { type: 'string', description: 'The text of the button the customer pressed; must equal pre_contract_information.button_text.' },
    shown_at: { type: 'string', format: 'date-time', description: 'When the information was shown; not after the acceptance.' },
  },
}
const CONTRACT_SIGNATURE = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'reason'],
  description: 'signed: the contract is signed with this application. customer_signature_required: the contract is not binding until the customer signs on the link Gridex e-mails; next_step is sign_contract.',
  properties: {
    status: { type: 'string', enum: ['signed', 'customer_signature_required'] },
    reason: {
      type: ['string', 'null'],
      enum: ['not_available', 'not_stated', 'other_information', 'other_button', 'invalid_time', 'identity_not_confirmed', null],
      description: 'Why the customer must sign: the quote has no pre-contract information (not_available), no statement was sent (not_stated), the sha256 (other_information) or button text (other_button) is another one, or shown_at is missing or after the acceptance (invalid_time), or the application matched an existing customer without the customer\'s own linked login (identity_not_confirmed; the link goes to the e-mail address stored on the customer). Null when signed.',
    },
  },
}

function documentPreContractInformation(spec) {
  spec.components.schemas.PreContractInformation = structuredClone(PRE_CONTRACT_INFORMATION)
  addAfter(schemaOf(spec, 'WebsiteQuoteData'), 'offer', {
    pre_contract_information: {
      anyOf: [{ $ref: '#/components/schemas/PreContractInformation' }, { type: 'null' }],
      description: 'What the customer must see before ordering. Null when it could not be prepared; the customer then signs on a link.',
    },
  })
  addAfter(schemaOf(spec, 'CustomerApplicationRequest'), 'dynamic_price_consent', { pre_contract_information: STATEMENT })
  addAfter(schemaOf(spec, 'WebsiteCustomerApplicationData'), 'portal_references', { contract_signature: CONTRACT_SIGNATURE })
  const next = 'sign_contract: the customer must sign the contract on the e-mailed link before anything starts.'
  describe(schemaOf(spec, 'WebsiteCustomerApplicationData').properties.next_step, next, 'next_step')
  for (const name of ['WebsiteCustomerApplicationStatusData', 'CustomerApplicationStatus']) {
    describe(schemaOf(spec, name).properties.next_step, next, `${name}.next_step`)
  }
}

// ---------------------------------------------------------------- facility id and error codes
const FACILITY = 'Optional. Without site.facility_id and metering_point.metering_point_id a signed powerOfAttorney is required, so that the facility details can be fetched from the grid owner; otherwise 422 power_of_attorney_missing.'
const APPLICATION_409 = 'offer_republish_required: the electricity supplier must publish the offer again before it can be sold. Read the contract feed again and create a new quote.'
const QUOTE_409 = APPLICATION_409
const APPLICATION_422 = 'one_application_per_site_required: the quote is for several sites. Create one quote with site_count 1 and send one application per site. '
  + 'power_of_attorney_missing: no facility id was sent and there is no signed power of attorney. Nothing is stored for either.'

function documentApplicationRules(spec) {
  const site = schemaOf(spec, 'CustomerApplicationRequest').properties.site
  if (!site?.properties?.facility_id) throw new Error('site.facility_id missing')
  site.properties.facility_id.description = FACILITY
  site.properties.grid_area_code.description = 'Optional. Gridex finds the grid area from the address when it is left out.'
  const application = spec.paths['/api/v1/website/customer-applications']?.post
  describe(application?.responses?.['409'], APPLICATION_409, 'customer-applications 409')
  describe(application?.responses?.['422'], APPLICATION_422, 'customer-applications 422')
  describe(spec.paths['/api/v1/website/quote']?.post?.responses?.['409'], QUOTE_409, 'quote 409')
}

// lib/api/facilityIdInput.ts: the same check everywhere an id is sent in.
const ID_FORMAT = 'An id of digits only must have 18 digits and a correct GS1 check digit; a grid owner\'s own reference with letters is 6-35 letters, digits and hyphens. Leave it out when it is not known.'
const ID_422 = 'invalid_facility_id and invalid_metering_point_id: the id has a wrong length or check digit; field names it. Correct the id or leave it out, the grid owner then supplies it. Nothing is stored.'

function documentFacilityIds(schemas, operations) {
  return (spec) => {
    for (const [where, resolve] of schemas) {
      const properties = resolve(spec)
      const found = ['facility_id', 'site_facility_id', 'metering_point_id'].filter((name) => properties?.[name])
      if (!found.length) throw new Error(`${where} ids missing`)
      for (const name of found) describe(properties[name], ID_FORMAT, `${where}.${name}`)
    }
    for (const path of operations) describe(spec.paths[path]?.post?.responses?.['422'], ID_422, `${path} 422`)
  }
}
const documentWebsiteFacilityIds = documentFacilityIds([
  ['site', (spec) => schemaOf(spec, 'CustomerApplicationRequest').properties.site.properties],
  ['metering_point', (spec) => schemaOf(spec, 'CustomerApplicationRequest').properties.metering_point.properties],
  ['energy area', (spec) => schemaOf(spec, 'EnergyAreaResolveRequest').properties],
  ['website energy area', (spec) => schemaOf(spec, 'WebsiteEnergyAreaResolveRequest').properties],
], ['/api/v1/website/customer-applications', '/api/v1/website/energy-area/resolve'])
const documentPortalFacilityIds = documentFacilityIds([
  ['facility_data', (spec) => schemaOf(spec, 'CustomerSyncRequest').properties.facility_data.items.properties],
], ['/api/v1/customer/sync'])

// ---------------------------------------------------------------- prices and notice period
const NOTICE_DAYS = { type: ['integer', 'null'], minimum: 1, description: 'The notice period in days, when the offer states it in days. notice_months is then 0 or null. Null when the notice period is in months.' }

function documentPrices(spec) {
  for (const name of ['PublicContract', 'ApiPublicContract']) addAfter(schemaOf(spec, name), 'price_options', { notice_days: NOTICE_DAYS })
  addAfter(schemaOf(spec, 'ContractPriceOption'), 'monthly_fee', {
    prices_include_vat: { type: 'boolean', const: false, description: 'Every price of the option is excluding VAT. Show consumers prices including VAT.' },
    vat_rate: { type: 'number', minimum: 0, exclusiveMaximum: 1, description: 'VAT as a fraction: 0.25 is 25 %.' },
  })
  const pricing = schemaOf(spec, 'WebsiteQuoteData').properties.pricing
  pricing.properties = {
    ...pricing.properties,
    price_per_kwh_ore: { type: 'number', description: 'Price per kWh in öre, excluding VAT. price_per_kwh_scope says what it contains.' },
    price_per_kwh_includes_vat: { type: 'boolean', const: false },
    price_per_kwh_scope: {
      type: 'string',
      enum: ['fixed_energy_price', 'fixed_share_energy_price', 'production_compensation', 'energy_and_per_kwh_fees', 'estimated_monthly_total'],
      description: 'What price_per_kwh_ore contains.',
    },
    price_per_kwh_description: { type: 'string', description: 'The same in Swedish, ready to show.' },
  }
}

function documentPortalNotice(spec) {
  addAfter(schemaOf(spec, 'CustomerContract'), 'notice_months', {
    notice_days: { type: ['number', 'null'], description: 'The notice period in days, when the contract states it in days; notice_months is then null or 0.' },
  })
}

// lib/customer-portal/customerResolver.ts (H25): every identifier must name the same customer.
const IDENTIFIER_409 = 'customer_identifier_conflict: the customer identifiers of the request belong to different customers. Send identifiers of one customer; nothing is read or changed.'

function documentIdentifierConflict(spec) {
  const paths = Object.entries(spec.paths).filter(([path]) => path.startsWith('/api/v1/customer/'))
  if (!paths.length) throw new Error('customer paths missing')
  for (const [path, item] of paths) {
    for (const method of ['get', 'post']) {
      if (item[method]) describe(item[method].responses?.['409'], IDENTIFIER_409, `${method} ${path} 409`)
    }
  }
}

// ---------------------------------------------------------------- staff identity change
// lib/customer-service/identityChange.ts
const SAME_PARTY = 'identity_change_same_party_required: same_party_confirmed is false. A new person or company is a new customer, so the number is not changed; register the new customer and make a new contract. identity_change_email_missing: the customer must approve but has no e-mail address.'

function documentSameParty(spec) {
  addAfter(schemaOf(spec, 'StaffIdentityChangeRequest'), 'reason', {
    same_party_confirmed: {
      type: 'boolean',
      description: 'Optional. true: staff certify that the new number belongs to the same person or company as before, for example a corrected typing error; a customer with a contract still approves the change by e-mail. Left out: the customer always approves. false: refused, because a new party is a new customer.',
    },
  })
  const responses = spec.paths['/api/v1/staff/customers/{ref}/identity-change']?.post?.responses
  describe(responses?.['422'], SAME_PARTY, 'identity-change 422')
}

// ---------------------------------------------------------------- how the supply starts
const START = 'How the supply starts: switch (the customer already lives there and changes supplier), move_in or takeover.'
const MOVE_IN = 'The day the customer moves in. Send it only for a move-in or a takeover.'
const startType = (rest) => ({ start_type: { type: 'string', enum: ['switch', 'move_in', 'takeover'], description: `${START} ${rest}` } })

function documentWebsiteSupplyStart(spec) {
  const site = schemaOf(spec, 'CustomerApplicationRequest').properties.site
  describe(site.properties.move_in_date, `${MOVE_IN} The wished start of an ordinary supplier switch is contract.requested_start_date.`, 'site.move_in_date')
  addAfter(site, 'move_in_date', startType('Ask the customer. Without it, an application that has move_in_date is reviewed by staff before anything is sent to the grid owner.'))
}

function documentPortalSupplyStart(spec) {
  const facility = schemaOf(spec, 'CustomerSyncRequest').properties.facility_data.items
  describe(facility.properties.move_in_date, MOVE_IN, 'facility_data.move_in_date')
  addAfter(facility, 'metadata', startType('Without it, a facility that has move_in_date is reviewed by staff before anything is sent to the grid owner.'))
}

// lib/customer-portal/externalApi.ts (H22): a new company must have a customer login before customer data is read.
const LOGIN_503 = 'customer_assertion_configuration_required: the electricity supplier must set up customer login before customer data can be read. This applies to every company created after the rule, until a customer login is configured. Do not retry; contact the electricity supplier.'

function documentLoginRequirement(spec) {
  for (const [path, item] of Object.entries(spec.paths)) {
    if (!path.startsWith('/api/v1/customer/')) continue
    for (const method of ['get', 'post']) {
      if (item[method]) describe(item[method].responses?.['503'], LOGIN_503, `${method} ${path} 503`)
    }
  }
}

const documenters = {
  'website-integration-v1': [documentPreContractInformation, documentApplicationRules, documentPrices, documentWebsiteSupplyStart, documentWebsiteFacilityIds],
  'customer-portal-v1': [documentPortalNotice, documentIdentifierConflict, documentPortalSupplyStart, documentLoginRequirement, documentPortalFacilityIds],
  'staff-v1': [documentSameParty],
  'poa-archive-v1': [],
}

for (const [name, steps] of Object.entries(documenters)) {
  const file = `docs/openapi/${name}.json`
  const spec = bumpRelease(JSON.parse(fs.readFileSync(file, 'utf8')))
  for (const step of steps) step(spec)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
  }
  documentVersionedOpenApiHeaders(spec)
  fs.writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`)
}

console.log(`OpenAPI documentation release ${VERSION} prepared; run npm run api:materialize next.`)
