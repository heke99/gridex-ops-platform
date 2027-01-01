// OPS-137: ett mixavtal ska räknas med det prisalternativ kunden valt, inte med det som ligger först i mallen.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { calculateOfferQuote } from '@/lib/pricing/offerQuote'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

const io = vi.hoisted(() => ({ offer: vi.fn(), persist: vi.fn(), sources: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => { throw new Error(`Oväntad läsning: ${table}`) } } }))
vi.mock('@/lib/website/publicContracts', async original => ({ ...await original<typeof import('@/lib/website/publicContracts')>(), resolvePublicContractOffer: io.offer }))
vi.mock('@/lib/pricing/websiteQuotes', () => ({ persistWebsiteQuote: io.persist }))
vi.mock('@/lib/pricing/priceSourceResolver', async original => ({ ...await original<typeof import('@/lib/pricing/priceSourceResolver')>(), resolveBasePriceSourceValues: io.sources }))

const client = { id: 'client', company_id: 'company-1', name: 'x', scopes: [] } as unknown as IntegrationApiClient
const option = (reference: string, amounts: Record<string, number>, first: boolean) => ({
  price_option_reference: reference, option_code: reference, customer_name: reference, customer_type: 'both', default: first, selection_required: false, internal_description: null, contract_type: 'mixed',
  binding_months: 12, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null, valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 1, version_number: 1,
  area_prices: Object.entries(amounts).map(([price_area, amount]) => ({ price_row_reference: `${reference}_${price_area.toLowerCase()}`, price_area, amount, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} })), metadata: {},
})
const LOW = { SE3: 100, SE4: 110 }, HIGH = { SE3: 140, SE4: 150 }
const spot = { source_type: 'spot', label: 'Spotpris', weight_percent: 50, fixed_price_sek_per_kwh: null, price_area: null }

async function quote(order: 'low-first' | 'high-first', chosen: 'option_low' | 'option_high', priceArea = 'SE3') {
  const first = order === 'low-first' ? LOW : HIGH
  const options = [option('option_low', LOW, order === 'low-first'), option('option_high', HIGH, order === 'high-first')]
  io.offer.mockResolvedValue({
    id: 'offer', company_id: 'company-1', price_plan_id: 'plan', price_plan_version_id: null, campaign_version_id: null, product_code: 'el', public_name: 'Mix', public_description: null, contract_type: 'mixed',
    energy_direction: 'consumption', billing_model: 'mixed', customer_type: 'both', monthly_fee_sek: null, invoice_fee_sek: 0, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null,
    fixed_price_ore_per_kwh: null, green_fee_mode: null, green_fee_value: null, terms_version: null, valid_from: null, valid_to: null, sort_order: 1, metadata: {}, price_areas: ['SE3', 'SE4'], spot_weight_percent: 50, portfolio_weight_percent: 0, fixed_weight_percent: 50,
    pricing_snapshot: {
      schema_version: 'gridex_contract_pricing_v6_selection', snapshot_schema: 'gridex_contract_pricing_v6_selection', vat_rate: 0.25,
      price_options: order === 'low-first' ? options : [...options].reverse(), commercial_components: [], invoice_delivery_methods: ['email'],
      // Mallen fryser det första alternativets pris i grundraderna.
      base_components: [spot, ...Object.entries(first).map(([price_area, ore]) => ({ source_type: 'fixed', label: 'Fast pris', weight_percent: 50, fixed_price_sek_per_kwh: ore / 100, price_area }))],
      price_components: [{ component_code: 'invoice_fee', component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 0, calculation_type: 'per_invoice', unit: 'sek_invoice', status: 'active' }],
    },
  } as unknown as PublicContractOffer)
  return calculateOfferQuote({ client, offerReference: 'offer_ref', priceArea, annualConsumptionKwh: 12_000, startDate: '2026-10-01', customerType: 'private', priceOptionReference: chosen })
}

beforeEach(() => {
  vi.clearAllMocks()
  io.persist.mockResolvedValue({ quoteReference: 'quote_test', validUntil: '2027-01-01T00:00:00.000Z' })
  io.sources.mockImplementation(async ({ fixedSekPerKwh }: { fixedSekPerKwh: number | null }) => ({ fixedSekPerKwh, spotSekPerKwh: 0.8 }))
})

describe('mixavtal med två fasta prisalternativ', () => {
  // 1 000 kWh i månaden: hälften spot à 80 öre och hälften fast pris.
  it.each([
    ['low-first', 'option_low', 900], ['low-first', 'option_high', 1100],
    ['high-first', 'option_low', 900], ['high-first', 'option_high', 1100],
  ] as const)('%s, valt %s ger %s kr exklusive moms', async (order, chosen, expected) => {
    const result = await quote(order, chosen)
    expect(result.estimate).toMatchObject({ monthly_ex_vat: expected })
    // Det sparade underlaget för avtal och faktura bär samma pris och samma andelar.
    const saved = io.persist.mock.calls[0][0].resolvedBaseComponents
    expect(saved).toHaveLength(2)
    expect(saved[0]).toEqual(spot)
    expect(saved[1]).toMatchObject({ source_type: 'fixed', weight_percent: 50, price_area: 'SE3', price_option_reference: chosen, fixed_price_sek_per_kwh: chosen === 'option_low' ? 1 : 1.4 })
  })

  it('tar priset för kundens elområde', async () => {
    expect((await quote('low-first', 'option_high', 'SE4')).estimate).toMatchObject({ monthly_ex_vat: 1150 })
  })
})
