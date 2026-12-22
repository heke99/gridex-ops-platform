// Runs processWebsiteCustomerApplication against the real website onboarding SQL
// in PGlite. Replaced (each test file mocks these modules with the ports below):
// the offer, quote and energy lookups, legal documents and signature, portal
// identity and link, and the provisioning commit with its continuation job. The
// reservation, the onboarding command, linking, statuses and errors are real.
import type { PGlite } from '@electric-sql/pglite'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { buildPreContractInformation, ORDER_BUTTON_TEXT } from '@/lib/customer-contracts/preContractInformation'
import { PRICE_ROWS, summaryInput } from './agreementSummaryFixture'
import { createServiceClient, syntheticFacilityId } from './customerMatchReviewDatabase'
import { WEBSITE_OFFER } from './websiteOnboardingDatabase'

type Row = Record<string, unknown>

export const ports = {
  client: null as ReturnType<typeof createServiceClient>['client'] | null,
  calls: [] as Array<{ port: string; input: Row }>,
  signatureError: null as Error | null,
  offerAvailable: true,
}

export function resetPorts() {
  ports.calls = []
  ports.signatureError = null
  ports.offerAvailable = true
}

export const portCalls = (port: string) => ports.calls.filter((call) => call.port === port).map((call) => call.input)

export function record(port: string, input: Row) { ports.calls.push({ port, input }) }

/** The Data API port: PGlite plus upsert by (company_id, idempotency_key) for the intake mirror. */
export function connect(db: PGlite) {
  const service = createServiceClient(db)
  ports.client = service.client
  return service
}

export const supabaseServicePort = {
  from: (table: string) => {
    const query = ports.client!.from(table) as Row
    if (table === 'external_contract_intakes') {
      query.upsert = (values: Row) => {
        record('intake_mirror', values)
        const done = { data: { id: 'mirror' }, error: null }
        return { select: () => ({ maybeSingle: async () => done }) }
      }
    }
    if (!query.neq) {
      // Only the duplicate lookups use neq; the harness never reuses a payload under another key.
      query.neq = () => ({ in: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }), then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve) }) }) }) })
    }
    return query
  },
  rpc: async (name: string, args: Row = {}) => {
    if (name === 'gridex_fail_website_contract_signature') { record('signature_failed', args); return { data: null, error: null } }
    if (name === 'gridex_register_api_contract_sales_channel_v1') { record('sale', args); return { data: { id: 'sale', created: true, customer_kind: 'consumer' }, error: null } }
    return ports.client!.rpc(name, args)
  },
}

export const offer = (companyId: string) => ({
  id: WEBSITE_OFFER.id, company_id: companyId, price_plan_id: WEBSITE_OFFER.pricePlan, price_plan_version_id: WEBSITE_OFFER.pricePlanVersion,
  contract_product_id: WEBSITE_OFFER.product, contract_product_version_id: WEBSITE_OFFER.productVersion, contract_publication_version_id: WEBSITE_OFFER.publicationVersion,
  legal_bundle_version_id: WEBSITE_OFFER.legalBundleVersion, campaign_version_id: null, product_code: 'spot', public_name: 'Rörligt', public_description: null,
  contract_type: 'variable_monthly', billing_model: 'variable_monthly', energy_direction: 'consumption', customer_type: 'private', monthly_fee_sek: 0, invoice_fee_sek: 0,
  markup_ore_per_kwh: 1, spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 0, fixed_price_ore_per_kwh: null, green_fee_mode: null, green_fee_value: null,
  terms_version: 'v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {}, canonical_offer_reference: WEBSITE_OFFER.reference, price_areas: ['SE3'],
})

const settlement = {
  model: 'market_monthly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false, uses_actual_metered_consumption: true,
  market_data_role: 'indicative_preview_only', settlement_resolution: 'month',
}

export async function loadQuote(db: PGlite, input: Row) {
  const quote = (await db.query<{ row: Row }>('SELECT to_jsonb(q) AS row FROM public.website_contract_quotes q WHERE quote_reference = $1', [input.quoteReference])).rows[0].row
  record('validate_quote', input)
  return quote
}

export const apiClient = (companyId: string) => ({
  id: '00000000-0000-4000-8000-00000000fc01', company_id: companyId, name: 'Synthetic integration', status: 'active', key_prefix: 'test', secret_hash: 'test-placeholder',
  scopes: ['website_applications.write'], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null,
}) as IntegrationApiClient

let sequence = 0

/** What the quote says the customer must see before ordering. */
export const PRE_CONTRACT_INFORMATION = buildPreContractInformation(summaryInput({
  contract: { bindingMonths: 12, automaticRenewal: true }, pricingSnapshot: { vat_rate: 0.25, price_components: PRICE_ROWS },
}))
/** The website's statement that the customer saw it, one minute ago. */
export const shownStatement = (extra: Row = {}) => ({
  shown: true, sha256: PRE_CONTRACT_INFORMATION.sha256, button_text: ORDER_BUTTON_TEXT, shown_at: new Date(Date.now() - 60_000).toISOString(), ...extra })

/** A complete website application payload with a fresh quote, where the customer saw the pre-contract information. */
export async function websitePayload(db: PGlite, companyId: string, customer: Row, overrides: Row = {}) {
  sequence += 1
  const quoteReference = `QUOTE-PROCESS-${sequence}`
  await db.query(`INSERT INTO public.website_contract_quotes(company_id, quote_reference, offer_reference, contract_product_id, contract_product_version_id,
      contract_publication_version_id, price_plan_id, price_plan_version_id, legal_bundle_version_id, customer_type, price_area, annual_consumption_kwh, start_date,
      pricing_snapshot_schema_version, quote_snapshot, valid_until, quote_hash, energy_direction, price_option_reference, invoice_delivery_method)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'private','SE3',5000,'2027-02-01','test',$10,now() + interval '1 day','hash','consumption','option-1','email')`,
  [companyId, quoteReference, WEBSITE_OFFER.reference, WEBSITE_OFFER.product, WEBSITE_OFFER.productVersion, WEBSITE_OFFER.publicationVersion,
    WEBSITE_OFFER.pricePlan, WEBSITE_OFFER.pricePlanVersion, WEBSITE_OFFER.legalBundleVersion, JSON.stringify({ settlement, pre_contract_information: PRE_CONTRACT_INFORMATION })])
  return {
    external_customer_id: `external-${sequence}`,
    customer: { customer_type: 'private', ...customer },
    site: { facility_id: syntheticFacilityId(9000 + sequence), street: 'Ansökansgatan 1', postal_code: '11122', city: 'Stad', price_area_code: 'SE3', grid_area_code: 'ABC' },
    grid_area_code: 'ABC', price_area_code: 'SE3', resolution_status: 'grid_area_master_validated',
    offer_reference: WEBSITE_OFFER.reference, quote_reference: quoteReference,
    price_option_reference: 'option-1', invoice_delivery_method: 'email', selected_component_references: [], site_count: 1,
    consents: { terms: true }, requested_start_mode: 'earliest_possible', settlement, pre_contract_information: shownStatement(), ...overrides,
  }
}

export const nextRequestKey = () => { sequence += 1; return `synthetic-process-${String(sequence).padStart(6, '0')}` }
