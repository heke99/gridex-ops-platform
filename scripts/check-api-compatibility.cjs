#!/usr/bin/env node
const fs = require('node:fs')

const { currentDocumentationVersion: version, runtimeContractVersion } = require('./lib/current-api-contract.cjs')
const website = JSON.parse(
  fs.readFileSync('docs/openapi/website-integration-v1.json', 'utf8'),
)
const portal = JSON.parse(
  fs.readFileSync('docs/openapi/customer-portal-v1.json', 'utf8'),
)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const registry = fs.readFileSync('lib/api/publicRouteRegistry.ts', 'utf8')
const releaseOrder = new Intl.Collator('en', { numeric: true })
const previousVersion = [...registry.matchAll(
  /path:\s*['"]\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/(?:website-integration|customer-portal)-v1\.json['"]/g,
)]
  .map(([, publishedVersion]) => publishedVersion)
  .filter((publishedVersion) => releaseOrder.compare(publishedVersion, version) < 0)
  .sort((left, right) => releaseOrder.compare(right, left))[0]
assert(previousVersion, 'missing previous published Website/Customer Portal version')

const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
function assertPublishedOperations(name, document, fileName) {
  const artifactPath = `docs/openapi/releases/${previousVersion}/${fileName}`
  assert(fs.existsSync(artifactPath), `${name}: missing previous published artifact ${artifactPath}`)
  const previous = JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
  assert(previous.info?.version === previousVersion, `${name}: previous published artifact version mismatch`)
  let operationCount = 0
  for (const [path, item] of Object.entries(previous.paths ?? {})) {
    for (const method of httpMethods) {
      if (!item[method]) continue
      operationCount++
      assert(
        document.paths?.[path]?.[method],
        `${name}: removed published operation ${method.toUpperCase()} ${path} from ${previousVersion}`,
      )
    }
  }
  assert(operationCount > 0, `${name}: previous published artifact has no operations`)
}

for (const [name, document, fileName] of [
  ['website', website, 'website-integration-v1.json'],
  ['customer portal', portal, 'customer-portal-v1.json'],
]) {
  assert(document.info.version === version, `${name}: wrong info.version`)
  assert(
    document['x-contract-schema-version'] === runtimeContractVersion,
    `${name}: wrong contract schema version`,
  )
  assertPublishedOperations(name, document, fileName)
}

const publicBoundary = JSON.stringify({
  portalPaths: Object.fromEntries(
    Object.entries(portal.paths).filter(([path]) =>
      path.startsWith('/api/v1/customer/')),
  ),
  portalSchemas: portal.components.schemas,
  websiteApplication:
    website.components.schemas.CustomerApplicationResponse,
})
for (const forbidden of [
  '"customer_id"',
  '"contract_id"',
  '"site_id"',
  '"application_id"',
  '"document_id"',
]) {
  assert(
    !publicBoundary.includes(forbidden),
    `public customer boundary leaks internal field ${forbidden}`,
  )
}


const publicContractLegal = website.components.schemas.WebsiteLegalBlock
const publicContractLegalModule = website.components.schemas.LegalBundleDocument
assert(
  publicContractLegal?.properties?.legal_bundle_version_id,
  'public contract legal bundle version is missing',
)
assert(
  publicContractLegalModule?.properties?.legal_bundle_version_id,
  'public contract legal module bundle version is missing',
)
assert(
  publicContractLegal?.properties?.customer_documents,
  'public contract customer-facing legal documents are missing',
)
assert(
  website.components.schemas.CustomerLegalDocument?.additionalProperties === false,
  'customer legal document schema is not closed',
)
assert(
  website.components.schemas.WebsiteLegalBundle?.properties?.requirements?.maxItems === 3,
  'website legal bundle must expose at most three customer requirements',
)
const powerOfAttorneyScope =
  website.components.schemas.PowerOfAttorneyInput?.properties?.scope
assert(
  powerOfAttorneyScope?.contains?.const === 'supplier_switch',
  'power of attorney scope must explicitly include supplier_switch',
)
const priceOption = website.components.schemas.ContractPriceOption
assert(priceOption?.properties?.is_default, 'canonical is_default is missing')
assert(
  priceOption?.properties?.default?.deprecated === true,
  'default compatibility alias is not deprecated',
)

const syncSchema =
  portal.components.schemas.CustomerSyncRequest
const moveOutSchema =
  portal.components.schemas.CustomerMoveOutRequest
assert(syncSchema?.additionalProperties === false, 'customer sync is not closed')
assert(
  syncSchema?.properties?.legal_acceptances,
  'customer sync legal acceptances are undocumented',
)
assert(
  syncSchema?.properties?.power_of_attorney,
  'customer sync power of attorney is undocumented',
)
assert(moveOutSchema?.additionalProperties === false, 'move-out is not closed')
assert(
  moveOutSchema?.properties?.facility_reference,
  'move-out facility_reference is missing',
)

const websiteCheckout = website.components.schemas.WebsiteCheckoutResult
assert(websiteCheckout?.additionalProperties === false, 'website checkout result is not closed')
assert(websiteCheckout?.required?.includes('thank_you_ready'), 'website checkout result is missing thank_you_ready')
assert(websiteCheckout?.required?.includes('confirmation_email'), 'website checkout result is missing confirmation_email')
const websiteApplicationResponse = website.components.schemas.WebsiteCustomerApplicationData
assert(websiteApplicationResponse?.properties?.checkout, 'website application response is missing checkout truth')

const websiteApplication =
  website.components.schemas.CustomerApplicationRequest
assert(
  websiteApplication?.properties?.legal_acceptances,
  'website legal acceptances are missing',
)
// Private orders now carry two purpose-specific checkout choices. Neither
// may replace the document-bound acceptance or expose the old consent flags.
const required = websiteApplication.required ?? []
assert(
  required.includes('legal_bundle_version') && required.includes('legal_acceptances') &&
    websiteApplication.properties.legal_acceptances.$ref === '#/components/schemas/LegalAcceptances',
  'document-bound legal acceptances must remain mandatory',
)
const choices = websiteApplication.properties.consents
function closedFields(schema, fields) {
  return schema?.type === 'object' && schema.additionalProperties === false &&
    Object.keys(schema.properties ?? {}).length === fields.length && fields.every(key => Object.hasOwn(schema.properties, key)) &&
    !schema.patternProperties && !schema.allOf && !schema.oneOf && !schema.anyOf && !schema.$ref
}
assert(
  closedFields(choices, ['early_start_request', 'order_confirmation', 'dynamic_price_consent']),
  'legacy consent fallback is still published',
)
const { early_start_request: early, order_confirmation: order, dynamic_price_consent: dynamicPrice } = choices.properties
const payment = order?.properties?.payment_obligation
const receipt = order?.properties?.production_receipt_terms
assert(
  closedFields(dynamicPrice, ['accepted', 'risk_information_version']) && dynamicPrice.required?.length === 2 && dynamicPrice.properties.accepted?.const === true &&
    typeof dynamicPrice.properties.risk_information_version?.const === 'string' &&
    closedFields(early, ['requested', 'version']) && early.properties.requested?.const === true &&
    closedFields(order, ['payment_obligation', 'production_receipt_terms']) &&
    order.required?.includes('payment_obligation') &&
    !order.required.includes('production_receipt_terms') &&
    closedFields(payment, ['accepted', 'version']) && payment.required?.includes('accepted') &&
    payment.required?.includes('version') && payment.properties.accepted?.const === true &&
    payment.properties.version?.const === 'payment_obligation_v1' &&
    closedFields(receipt, ['accepted', 'sha256']) && receipt.required?.includes('sha256') &&
    receipt.required?.includes('accepted') && receipt.properties.accepted?.type === 'boolean' &&
    !Object.hasOwn(receipt.properties.accepted, 'const') && !Object.hasOwn(receipt.properties.accepted, 'default'),
  'invalid or open checkout choices',
)

console.log(`OpenAPI compatibility gate passed for ${version} against ${previousVersion}.`)
