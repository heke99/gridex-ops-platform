/* eslint-disable @typescript-eslint/no-explicit-any -- loose reads of the public response */
// AVT-060 and the owner decision 2026-12-19: a published offer's discount
// says how long it lasts; the website feed shows no invoice fee amount.
import { describe, expect, it } from 'vitest'
import { publicContractResponse, type PublicContractOffer } from '@/lib/website/publicContracts'

function offer(overrides: Partial<PublicContractOffer>): PublicContractOffer {
  return {
    id: 'offer-row', company_id: 'company-a', price_plan_id: 'plan', price_plan_version_id: 'plan-v1', campaign_version_id: null,
    product_code: 'variable', public_name: 'Rörligt', public_description: null, contract_type: 'variable_monthly',
    energy_direction: 'consumption', billing_model: 'spot', customer_type: 'both', monthly_fee_sek: 39, invoice_fee_sek: 0,
    markup_ore_per_kwh: null, spot_markup_ore_per_kwh: 4, variable_fee_ore_per_kwh: null, fixed_price_ore_per_kwh: null,
    green_fee_mode: 'none', green_fee_value: null, terms_version: 'v1', valid_from: null, valid_to: null, sort_order: 1,
    metadata: {}, canonical_offer_reference: 'offer_variable_v1', pricing_snapshot: {}, price_areas: ['SE3'],
    legal_bundle_version_id: '00000000-0000-4000-8000-000000000201',
    legal_versions: [{
      id: '00000000-0000-4000-8000-000000000202', type: 'general_consumer_terms', version: 'v1', title: 'Allmänna villkor',
      published_at: '2026-08-01T00:00:00.000Z', content_sha256: 'b'.repeat(64),
      legal_bundle_version_id: '00000000-0000-4000-8000-000000000201', origin: 'canonical_bundle_document',
    }],
    ...overrides,
  }
}

describe('public offer discount period', () => {
  it('a 6-month discount gives its period text', () => {
    const response = publicContractResponse(offer({ discount_value: 10, discount_unit: 'ore_per_kwh', discount_months: 6 })) as Record<string, any>
    expect(response.pricing.discount).toMatchObject({
      amount: 10, unit: 'ore_per_kwh', duration_months: 6,
      period_text: 'i 6 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt',
    })
  })

  it('a one-time discount says so', () => {
    const response = publicContractResponse(offer({ discount_value: 100, discount_unit: 'sek_once', discount_months: 1 })) as Record<string, any>
    expect(response.pricing.discount.period_text).toBe('en gång på första fakturan')
  })

  it('two companies with the same offer shape get the same period, never an invoice fee amount', () => {
    for (const company of ['company-a', 'company-b']) {
      const response = publicContractResponse(offer({ company_id: company, discount_value: 5, discount_unit: 'sek_month', discount_months: 12, invoice_fee_sek: 25 })) as Record<string, any>
      expect(response.pricing.discount.period_text).toContain('i 12 månader')
      expect(JSON.stringify(response.pricing.invoice_fee ?? null)).not.toContain('25')
    }
  })
})
