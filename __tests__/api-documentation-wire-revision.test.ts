import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import website from '@/docs/openapi/website-integration-v1.json'
import customer from '@/docs/openapi/customer-portal-v1.json'
import staff from '@/docs/openapi/staff-v1.json'
import onboarding from '@/docs/openapi/staff-onboarding-v1.json'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { API_DOCUMENTATION_VERSION, WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'

const { releaseManifestSchemas } = createRequire(import.meta.url)('../scripts/lib/openapi-release-schemas.cjs') as {
  releaseManifestSchemas: (documentationVersion: string, minimumVersion: string, options: { runtimeVersion: string; includeStaff: boolean }) => { OpenApiReleaseManifest: unknown }
}
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema: (document: unknown, value: unknown, schema: unknown) => string[]
}
function documentedError(document: unknown, path: string, value: unknown, method: string, status: string): string[] {
  const spec = document as { paths: Record<string, Record<string, { responses: Record<string, { $ref?: string; content?: { 'application/json'?: { schema: unknown } } }> }>>; components: { responses: Record<string, { content?: { 'application/json'?: { schema: unknown } } }> } }
  const response = spec.paths[path][method].responses[status]
  const resolved = response.$ref ? spec.components.responses[response.$ref.split('/').pop()!] : response
  const schema = resolved.content?.['application/json']?.schema
  expect(schema, `${method} ${path}: ${status} error schema`).toBeDefined()
  return validateSchema(document, value, schema)
}
function withoutDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDescriptions)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'description').map(([key, child]) => [key, withoutDescriptions(child)]))
}
const error = (code: string) => ({ error: { code, message: 'Request refused.', retryable: false, field: null, blockers: [] }, request_id: 'request-docs', correlation_id: 'request-docs', contract_schema_version: '2026-10-09.1' })

describe('documentation releases preserve the business wire revision', () => {
  it('materializes docs-only revisions, rejects runtime drift before writes, and refuses frozen byte changes', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'gridex-docs-wire-'))
    const names = ['website-integration-v1', 'customer-portal-v1', 'staff-v1']
    const script = resolve('scripts/materialize-openapi-release.cjs')
    try {
      mkdirSync(resolve(dir, 'docs/openapi'), { recursive: true })
      mkdirSync(resolve(dir, 'scripts/lib'), { recursive: true })
      copyFileSync(resolve('scripts/lib/unit-loopback-network-boundary.cjs'), resolve(dir, 'scripts/lib/unit-loopback-network-boundary.cjs'))
      copyFileSync(resolve('scripts/lib/refactor-safe-static-read.cjs'), resolve(dir, 'scripts/lib/refactor-safe-static-read.cjs'))
      const source = (runtime: string, title = 'Public API') => JSON.stringify({ info: { version: '2026-10-12.1', title }, 'x-contract-schema-version': runtime })
      for (const name of names) writeFileSync(resolve(dir, `docs/openapi/${name}.json`), source('2026-10-09.1'))
      writeFileSync(resolve(dir, 'docs/openapi/staff-v1.json'), source('2026-10-05.2'))
      expect(() => execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })).toThrow('runtime schema revisions must independently match')
      expect(existsSync(resolve(dir, 'docs/openapi/releases'))).toBe(false)
      writeFileSync(resolve(dir, 'docs/openapi/staff-v1.json'), source('2026-10-09.1'))
      execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })
      const artifact = resolve(dir, 'docs/openapi/releases/2026-10-12.1/staff-v1.json')
      const frozen = readFileSync(artifact, 'utf8')
      expect(JSON.parse(frozen)['x-contract-schema-version']).toBe('2026-10-09.1')
      writeFileSync(resolve(dir, 'docs/openapi/staff-v1.json'), source('2026-10-09.1', 'Changed'))
      expect(() => execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })).toThrow('Refusing to mutate immutable OpenAPI release artifact')
      expect(readFileSync(artifact, 'utf8')).toBe(frozen)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('generates a closed manifest schema with independent documentation and runtime revisions', () => {
    const schemas = releaseManifestSchemas(API_DOCUMENTATION_VERSION, '2026-10-02.3', { runtimeVersion: '2026-10-09.1', includeStaff: true })
    const manifest = buildOpenApiReleaseManifest()
    expect(validateSchema(website, manifest, schemas.OpenApiReleaseManifest)).toEqual([])
    expect(validateSchema(website, { ...manifest, runtime_contract_version: '2026-10-12.1' }, schemas.OpenApiReleaseManifest)).not.toEqual([])
  })
  it('publishes new document revisions and immutable URLs while retaining the supported wire revision', () => {
    const manifest = buildOpenApiReleaseManifest()
    expect(manifest.release_version).toBe(API_DOCUMENTATION_VERSION)
    expect(manifest.guide_version).toBe(API_DOCUMENTATION_VERSION)
    expect(manifest.runtime_contract_version).toBe('2026-10-09.1')
    expect(manifest.minimum_tenant_integration_version).toBe('2026-10-02.3')
    expect(WEBSITE_INTEGRATION_CONTRACT_VERSION).toBe('2026-10-09.1')
    for (const item of Object.values(manifest.specifications)) {
      expect(item.contract_version).toBe(API_DOCUMENTATION_VERSION)
      expect(item.immutable_url).toContain(`/openapi/${API_DOCUMENTATION_VERSION}/`)
    }
    for (const document of [website, customer, staff]) {
      expect(document.info.version).toBe(API_DOCUMENTATION_VERSION)
      expect(document['x-contract-schema-version']).toBe('2026-10-09.1')
      expect(validateSchema(document, manifest, { $ref: '#/components/schemas/OpenApiReleaseManifest' })).toEqual([])
      expect(validateSchema(document, error('organization_paused'), { $ref: '#/components/schemas/ErrorEnvelope' })).toEqual([])
      expect(validateSchema(document, { ...error('organization_paused'), contract_schema_version: '2026-10-12.1' }, { $ref: '#/components/schemas/ErrorEnvelope' })).not.toEqual([])
    }
    expect(onboarding.info.version).toBe('2026-10-05.2')
    expect(onboarding['x-contract-schema-version']).toBe('2026-10-05.2')
  })

  it('retains frozen request contracts and business schemas except verified optional response documentation', () => {
    for (const [name, current] of [['website-integration-v1', website], ['customer-portal-v1', customer], ['staff-v1', staff]] as const) {
      const frozen = JSON.parse(readFileSync(`docs/openapi/releases/2026-10-09.1/${name}.json`, 'utf8')) as { components: { schemas: Record<string, unknown> } }
      for (const [schema, expected] of Object.entries(frozen.components.schemas)) {
        if (['OpenApiReleaseManifest', 'OpenApiReleaseSpecification'].includes(schema)) continue
        const actual = structuredClone((current.components.schemas as Record<string, unknown>)[schema]) as { properties?: Record<string, unknown> }
        // These fields are already emitted by mounted runtime paths; only docs were incomplete.
        if (name === 'customer-portal-v1' && schema === 'ClosedPortalResourceEnvelope') delete actual.properties?.page
        if (name === 'customer-portal-v1' && schema === 'CustomerMoveOutData') delete actual.properties?.submitted_at
        if (name === 'website-integration-v1' && schema === 'WebsiteQuoteValidationData') {
          expect(withoutDescriptions(actual.properties!.market_reference)).toEqual({ anyOf: [{ $ref: '#/components/schemas/MarketReference' }, { type: 'null' }] })
          actual.properties!.market_reference = { $ref: '#/components/schemas/MarketReference' }
        }
        // API-113: the mounted Staff list always emits the additive has_more; the default page keeps its
        // required total/total_pages. The opt-in include_total=false page has its own schema.
        if (name === 'staff-v1' && schema === 'StaffCustomerPagination') {
          expect(actual.properties).toHaveProperty('has_more')
          delete actual.properties!.has_more
        }
        if (name === 'staff-v1' && schema === 'getApiV1StaffCustomersResponse') {
          const data = actual.properties!.data as { properties: Record<string, unknown> }
          expect(data.properties.pagination).toEqual({ oneOf: [{ $ref: '#/components/schemas/StaffCustomerPagination' }, { $ref: '#/components/schemas/StaffCustomerLightPagination' }] })
          data.properties.pagination = { $ref: '#/components/schemas/StaffCustomerPagination' }
        }
        // BILLNEG01.04 (2026-12-07.1): additive optional credit fields on every invoice; required is unchanged.
        if (name === 'customer-portal-v1' && schema === 'CustomerInvoice') {
          for (const field of ['credited_amount', 'remaining_amount']) {
            expect(withoutDescriptions(actual.properties![field])).toEqual({ type: ['number', 'null'] })
            delete actual.properties![field]
          }
          // QB6-4 (owner decision 2026-12-19, documentation 2026-12-19.1): optional, only on invoices with
          // deducted credit notes.
          expect(withoutDescriptions(actual.properties!.amount_to_pay)).toEqual({ type: 'number', minimum: 0 })
          expect(withoutDescriptions(actual.properties!.credit_deducted_amount)).toEqual({ type: 'number', minimum: 0 })
          expect((actual.properties!.deducted_credit_notes as { type: string }).type).toBe('array')
          for (const field of ['amount_to_pay', 'credit_deducted_amount', 'deducted_credit_notes']) delete actual.properties![field]
          // Documentation 2026-12-22.1: optional, only when a new invoice replaces a fully credited one.
          expect(withoutDescriptions(actual.properties!.replaces_invoice_number)).toEqual({ type: 'string' })
          expect(withoutDescriptions(actual.properties!.replaced_by_invoice_numbers)).toEqual({ type: 'array', items: { type: 'string' } })
          for (const field of ['replaces_invoice_number', 'replaced_by_invoice_numbers']) {
            expect((actual as { required?: string[] }).required ?? []).not.toContain(field)
            delete actual.properties![field]
          }
        }
        // Owner decision 2026-12-19 (00e1637957, documentation 2026-12-19.1): the quote's optional early-start
        // request; not required, default false, so a request without it keeps its meaning.
        if (name === 'website-integration-v1' && schema === 'WebsiteQuoteRequest') {
          expect(withoutDescriptions(actual.properties!.early_start_requested)).toEqual({ type: 'boolean', default: false })
          expect((actual as { required?: string[] }).required ?? []).not.toContain('early_start_requested')
          delete actual.properties!.early_start_requested
        }
        // Fullmakt validity (owner decision 2026-12-19, documentation 2026-12-19.1): an optional request choice
        // validated on the server and the stored period on the public power_of_attorney, both additive.
        if (name === 'website-integration-v1' && schema === 'PowerOfAttorneyInput') {
          expect(actual.properties!.validity).toEqual({ $ref: '#/components/schemas/PowerOfAttorneyValidityInput' })
          expect((actual as { required?: string[] }).required ?? []).not.toContain('validity')
          delete actual.properties!.validity
        }
        // The same optional validity choice on POST /api/v1/customer/sync (owner decision 2026-12-19).
        if (name === 'customer-portal-v1' && schema === 'CustomerSyncRequest') {
          const poa = actual.properties!.power_of_attorney as { properties: Record<string, unknown>; required: string[] }
          expect(poa.properties.validity).toEqual({ $ref: '#/components/schemas/CustomerSyncPowerOfAttorneyValidityInput' })
          expect(poa.required).not.toContain('validity')
          delete poa.properties.validity
          // N1: the explicit type of supply start, optional per site.
          const sites = Object.values(actual.properties!).map((value) => (value as { items?: { properties?: Record<string, unknown>; required?: string[] } }).items)
            .filter((items) => items?.properties?.start_type)
          expect(sites).toHaveLength(1)
          expect(withoutDescriptions(sites[0]!.properties!.start_type)).toEqual({ type: 'string', enum: ['switch', 'move_in', 'takeover'] })
          expect(sites[0]!.required ?? []).not.toContain('start_type')
          delete sites[0]!.properties!.start_type
        }
        if (name === 'website-integration-v1' && schema === 'WebsiteCustomerApplicationData') {
          const poa = actual.properties!.power_of_attorney as { properties: Record<string, unknown>; required: string[] }
          for (const field of ['valid_from', 'valid_until']) {
            expect(withoutDescriptions(poa.properties[field])).toEqual({ type: ['string', 'null'], format: 'date' })
            expect(poa.required).not.toContain(field)
            delete poa.properties[field]
          }
        }
        // AVT-094 and AVT-091 (documentation 2026-12-19.1): the optional separate dynamic-price consent and
        // the customer's grid-agreement declaration; not required, so a request without them keeps its meaning.
        if (name === 'website-integration-v1' && schema === 'CustomerApplicationRequest') {
          const request = actual as { properties: Record<string, { type?: unknown; required?: string[] }>; required?: string[] }
          expect(request.properties.dynamic_price_consent.required).toEqual(['accepted', 'risk_information_version'])
          expect(withoutDescriptions(request.properties.grid_agreement_holder)).toEqual({ type: 'boolean' })
          // N1: the explicit type of supply start, optional in the site.
          const site = request.properties.site as unknown as { properties: Record<string, unknown>; required?: string[] }
          expect(withoutDescriptions(site.properties.start_type)).toEqual({ type: 'string', enum: ['switch', 'move_in', 'takeover'] })
          expect(site.required ?? []).not.toContain('start_type')
          delete site.properties.start_type
          for (const field of ['dynamic_price_consent', 'grid_agreement_holder']) {
            expect(request.required ?? []).not.toContain(field)
            delete request.properties[field]
          }
        }
        // AVT-087, AVT-091, AVT-094 (documentation 2026-12-19.1): optional answer fields.
        if (name === 'website-integration-v1' && schema === 'WebsiteCustomerApplicationData') {
          for (const field of ['portal_references', 'grid_agreement', 'dynamic_price_consent']) {
            expect(actual.properties).toHaveProperty(field)
            expect((actual as { required?: string[] }).required ?? []).not.toContain(field)
            delete actual.properties![field]
          }
        }
        // Documentation 2026-12-22.1: the pre-contract information with its statement and outcome, VAT and
        // notice days, and the staff same-party statement. All optional.
        const optional = ({
          'website-integration-v1': {
            WebsiteQuoteData: ['pre_contract_information'], CustomerApplicationRequest: ['pre_contract_information'],
            WebsiteCustomerApplicationData: ['contract_signature'], PublicContract: ['notice_days'], ApiPublicContract: ['notice_days'],
            ContractPriceOption: ['prices_include_vat', 'vat_rate'],
          },
          'customer-portal-v1': { CustomerContract: ['notice_days'] },
          'staff-v1': { StaffIdentityChangeRequest: ['same_party_confirmed'] },
        } as Record<string, Record<string, string[]>>)[name]?.[schema] ?? []
        for (const field of optional) {
          expect(actual.properties, `${schema}.${field}`).toHaveProperty(field)
          expect((actual as { required?: string[] }).required ?? []).not.toContain(field)
          delete actual.properties![field]
        }
        if (name === 'website-integration-v1' && schema === 'WebsiteQuoteData') {
          const pricing = actual.properties!.pricing as { additionalProperties: boolean; properties?: Record<string, unknown> }
          expect(pricing.additionalProperties).toBe(true)
          expect(Object.keys(pricing.properties ?? {})).toEqual(['price_per_kwh_ore', 'price_per_kwh_includes_vat', 'price_per_kwh_scope', 'price_per_kwh_description'])
          delete pricing.properties
        }
        // AVT-100 and AVT-090 (documentation 2026-12-19.1): optional contract fields.
        if (name === 'customer-portal-v1' && schema === 'CustomerContract') {
          expect((actual.properties!.start_date_basis as { enum: string[] }).enum).toEqual(['actual', 'confirmed', 'planned', 'requested'])
          for (const field of ['start_date_basis', 'facility_reference']) {
            expect((actual as { required?: string[] }).required ?? []).not.toContain(field)
            delete actual.properties![field]
          }
        }
        // Same release: the optional earliest_start result and the discount period on a quote's discount line.
        if (name === 'website-integration-v1' && schema === 'WebsiteQuoteData') {
          expect(actual.properties!.earliest_start).toEqual({ $ref: '#/components/schemas/WebsiteQuoteEarliestStart' })
          expect((actual as { required?: string[] }).required ?? []).not.toContain('earliest_start')
          delete actual.properties!.earliest_start
          const items = (actual.properties!.lines as { items: { properties?: Record<string, { required?: string[] }> } }).items
          expect(Object.keys(items.properties ?? {})).toEqual(['discount_period'])
          expect(items.properties!.discount_period.required).toEqual(['text'])
          delete items.properties
        }
        // API-178 variant: the mounted route always rejected null elements with 422; 2026-12-01.2 documents it.
        if (name === 'customer-portal-v1' && schema === 'CustomerNotificationReadRequest') {
          const items = (actual.properties!.notification_references as { items: { type: unknown } }).items
          expect(items.type).toBe('string')
          items.type = ['string', 'null']
        }
        expect(withoutDescriptions(actual), `${name}: ${schema}`).toEqual(withoutDescriptions(expected))
      }
    }
  })

  it('documents a null market reference for a fixed-price quote without changing required fields', () => {
    const validation = website.components.schemas.WebsiteQuoteValidationData
    expect(validateSchema(website, null, validation.properties.market_reference)).toEqual([])
    expect(validation.required).toContain('market_reference')
  })

  it('documents organization closure and pause errors for every authenticated business operation', () => {
    for (const document of [website, customer, staff, onboarding]) {
      for (const [path, pathItem] of Object.entries(document.paths)) {
        if (path.includes('/openapi/')) continue
        for (const [method, operation] of Object.entries(pathItem)) {
          if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue
          for (const [status, code] of [['410', 'organization_closed'], ['423', 'organization_paused']]) {
            const envelope = document === onboarding
              ? { error: { code, message: 'Request refused.' }, request_id: 'request-docs', contract_schema_version: '2026-10-05.2' }
              : error(code)
            expect((operation as { responses: Record<string, unknown> }).responses[status], `${method} ${path}: ${status}`).toBeDefined()
            expect(documentedError(document, path, envelope, method, status), `${method} ${path}: ${status}`).toEqual([])
          }
        }
      }
    }
  })

  it('documents payload_too_large for JSON staff writes using the existing error envelope', () => {
    for (const [path, pathItem] of Object.entries(staff.paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        if (!['post', 'put', 'patch', 'delete'].includes(method)) continue
        const op = operation as { requestBody?: { content?: Record<string, unknown> }; responses: Record<string, unknown> }
        if (!op.requestBody?.content?.['application/json']) continue
        expect(op.responses['413'], `${method} ${path}: 413`).toBeDefined()
        expect(documentedError(staff, path, error('payload_too_large'), method, '413')).toEqual([])
      }
    }
  })
})
