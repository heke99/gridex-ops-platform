// r4456: NY.61, PM.14
// The point created from a website application states the direction of the chosen offer. Real schema normaliser,
// readiness and command builder; only the final database call is captured.
import { expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

const io = vi.hoisted(() => ({ commands: [] as Record<string, unknown>[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(),
  onboardCustomerGraph: async (command: Record<string, unknown>) => { io.commands.push(command); throw Error('command captured') } }))

import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'

const PLAN = '00000000-0000-4000-8000-0000000003e7'
it.each([['00000000-0000-4000-8000-0000000003a0', 'production'], ['00000000-0000-4000-8000-0000000003b0', 'consumption']] as const)('company %s: a %s offer', async (company, direction) => {
  io.commands = []
  const client: IntegrationApiClient = { id: 'client', company_id: company, name: 'Synthetic integration', status: 'active', key_prefix: 'test', secret_hash: 'test-placeholder',
    scopes: ['website:applications'], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null }
  const publicOffer: PublicContractOffer = { id: 'offer', company_id: company, price_plan_id: PLAN, price_plan_version_id: '00000000-0000-4000-8000-0000000003e8', campaign_version_id: null,
    product_code: 'spot', public_name: 'Synthetic offer', public_description: null, contract_type: 'hourly_spot', billing_model: 'hourly_spot', energy_direction: direction, customer_type: 'private',
    monthly_fee_sek: 0, invoice_fee_sek: 0, markup_ore_per_kwh: 0, spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 0, fixed_price_ore_per_kwh: null, green_fee_mode: null, green_fee_value: null,
    terms_version: 'synthetic-v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {}, canonical_offer_reference: 'synthetic-offer' }
  const body = ApplicationSchema.parse(normalizeRawApplication({
    customer: { email: 'application@example.test', customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: '811218-9876' },
    metering_point: { site_facility_id: '735999100000000016', metering_point_id: '735999100000000016' }, grid_area_code: 'ABC', price_area_code: 'SE3',
    grid_owner_id: '00000000-0000-4000-8000-0000000003e2', grid_owner_verification_status: 'verified', resolution_status: 'grid_area_master_validated', price_plan_id: PLAN,
    consents: { terms: true }, requested_start_mode: 'earliest_possible', calculated_earliest_start_date: '2026-12-20',
    settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false, uses_actual_metered_consumption: true,
      market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' } }))
  await expect(onboardCanonicalWebsiteCustomerGraph({ client, body, rawBody: {}, externalCustomerId: 'external', applicationRowId: 'application', applicationNumber: 'SYNTHETIC-APP', publicOffer,
    offerReference: 'synthetic-offer', websiteQuote: null, readiness: assessWebsiteApplicationReadiness(body), legalVersions: [], structuredPoa: null,
    agreementAcceptedAt: '2026-12-01T10:00:00.000Z', idempotencyKey: 'synthetic' })).rejects.toThrow('command captured')
  expect(io.commands).toHaveLength(1)
  expect(io.commands[0]).toMatchObject({ company_id: company, site: { site_type: direction }, metering_point: { product_direction: direction, metering_type: direction, measurement_type: direction } })
})
