// Uppföljning av avtalspriser: äldre påslagsregel i mixavtal (AVT-013),
// flera anläggningar i offerten (rad 16), märkning av pris per kWh (AVT-019)
// och webbansökans stopp.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ offer: null as unknown, rows: [] as unknown[], onboarded: 0 }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/supabase/service', () => {
  const from = () => {
    const query: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'in', 'order', 'range', 'not', 'is', 'limit']) query[name] = () => query
    query.maybeSingle = async () => ({ data: io.rows[0] ?? null, error: null })
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: io.rows, error: null }).then(resolve)
    return query
  }
  return { supabaseService: { from, rpc: vi.fn() }, createSupabaseServiceRequestClient: () => ({ rpc: async () => { throw new Error('publicerades') } }) }
})
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'personal' } } }) } }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'personal' }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async () => ({ companyId: 'bolag-a' }), assertContractTenant: vi.fn(),
  assertCustomerSiteTenant: vi.fn(), assertMeteringPointTenant: vi.fn(),
}))
vi.mock('@/lib/customers/canonicalOnboarding', async (original) => ({
  ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(),
  onboardCustomerGraph: async () => { io.onboarded += 1; throw new Error('kunden_skapades') },
}))
vi.mock('@/lib/website/publicContracts', async (original) => ({
  ...await original<typeof import('@/lib/website/publicContracts')>(),
  resolvePublicContractOffer: async () => io.offer,
}))
vi.mock('@/lib/pricing/websiteQuotes', async (original) => ({
  ...await original<typeof import('@/lib/pricing/websiteQuotes')>(),
  persistWebsiteQuote: async () => ({ quoteReference: 'offert-1', validUntil: '2027-01-01T00:00:00Z' }),
}))
vi.mock('@/lib/pricing/priceSourceResolver', async (original) => ({
  ...await original<typeof import('@/lib/pricing/priceSourceResolver')>(),
  resolveBasePriceSourceValues: async (input: { fixedSekPerKwh?: number | null }) => ({
    spotSekPerKwh: 0.8, portfolioSekPerKwh: 0.6, spotSource: { is_stale: false }, portfolioSource: {}, fixedSekPerKwh: input.fixedSekPerKwh ?? null,
  }),
}))

import { createContractFromOfferAction } from '@/components/admin/customers/contracts/actions'
import { publishContractChannel } from '@/lib/contracts/channelPublication'
import { listContractOffers, mapCanonicalContractOfferRow } from '@/lib/customer-contracts/db'
import { commercialModelSchema } from '@/lib/pricing/commercialModel'
import { discountPeriodText, normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'
import { toSafeContractError } from '@/lib/errors/safeActionErrors'
import { hasOutdatedMarkupRule } from '@/lib/pricing/markupBasis'
import { calculateOfferQuote } from '@/lib/pricing/offerQuote'
import { projectPublicWebsiteQuoteData } from '@/lib/pricing/publicWebsiteQuote'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'
import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { diagnosePublicContractOffers } from '@/lib/website/publicContracts.part-3'

type Row = Record<string, unknown>
type Shares = [number, number, number] | null
const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${n}`
const client = { id: 'klient', company_id: 'bolag-a', scopes: [] } as never

function publish(type: string, shares: Shares, extra: Row = {}): Row {
  const fixed = type === 'fixed' || Boolean(shares?.[2])
  const pricing = normalizeContractPricing({
    name: 'avtal', contractType: type, monthlyFeeSek: 40, spotMarkupOrePerKwh: 5, startFeeSek: 100,
    discountValue: 10, discountUnit: 'sek_month', discountMonths: 6, fixedPriceOrePerKwh: fixed ? 100 : null, priceAreas: ['SE3'], portfolioId: UUID(12),
    ...(shares ? { spotWeightPercent: shares[0], portfolioWeightPercent: shares[1], fixedWeightPercent: shares[2] } : {}), ...extra,
  } as Parameters<typeof normalizeContractPricing>[0]) as unknown as Row
  const snapshot = (pricing.pricingSnapshot ?? pricing.snapshot ?? pricing) as Row
  const model = commercialModelSchema.parse({
    schema_version: 'gridex_contract_pricing_v6_selection', components: [], invoice_delivery_methods: ['email'],
    price_options: [{
      price_option_reference: 'std', option_code: 'std', customer_name: 'Standard', customer_type: 'both', default: true, selection_required: false,
      internal_description: null, contract_type: type, binding_months: 12, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
      valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 1, version_number: 1, metadata: {},
      area_prices: type === 'fixed' ? [{ price_row_reference: 'se3', price_area: 'SE3', amount: 100, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }] : [],
    }],
  })
  return JSON.parse(JSON.stringify({
    id: UUID(11), company_id: 'bolag-a', price_plan_id: UUID(13), price_plan_version_id: UUID(14), campaign_version_id: null, product_code: 'avtal',
    public_name: 'Avtal', public_description: null, contract_type: type, energy_direction: 'consumption', billing_model: type, customer_type: 'both',
    monthly_fee_sek: 40, invoice_fee_sek: 0, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: 5, variable_fee_ore_per_kwh: null,
    fixed_price_ore_per_kwh: fixed ? 100 : null, green_fee_mode: null, green_fee_value: null,
    spot_weight_percent: shares?.[0] ?? null, portfolio_weight_percent: shares?.[1] ?? null, fixed_weight_percent: shares?.[2] ?? null,
    terms_version: 'v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {}, price_areas: ['SE3'], canonical_offer_reference: 'erbjudande',
    pricing_snapshot: { ...snapshot, schema_version: model.schema_version, snapshot_schema: model.schema_version, contract_type: type, vat_rate: 0.25,
      price_options: model.price_options, commercial_components: model.components, invoice_delivery_methods: model.invoice_delivery_methods },
  }))
}

/** The same offer as it was published before the markup basis was frozen. */
function older(offer: Row): Row {
  const copy = JSON.parse(JSON.stringify(offer)) as Row
  for (const row of (copy.pricing_snapshot as { price_components: Row[] }).price_components) {
    const metadata = (row.metadata ?? {}) as Row
    delete metadata.markup_basis
    delete metadata.markup_share_percent
  }
  return copy
}

const quote = (siteCount = 1) => calculateOfferQuote({
  client, offerReference: 'erbjudande', priceArea: 'SE3', annualConsumptionKwh: 12000, startDate: '2027-01-01',
  customerType: 'private', priceOptionReference: 'std', siteCount,
} as Parameters<typeof calculateOfferQuote>[0]) as unknown as Promise<Row>

function catalogueRow(offer: Row): Row {
  const ready = { ready: true, blockers: [] }
  return {
    id: UUID(11), contract_offer_id: UUID(11), company_id: 'bolag-a', assignment_id: 'tilldelning', name: 'Mix', slug: 'mix', status: 'active',
    is_active: true, offer_status: 'active', lifecycle_status: 'published', assignment_status: 'active', internal_sales_allowed: true,
    website_publication_allowed: true, api_publication_allowed: true, internal_channel_status: 'active', website_channel_status: 'active', api_channel_status: 'active',
    internal_channel_valid_from: null, internal_channel_valid_to: null, website_channel_valid_from: null, website_channel_valid_to: null,
    api_channel_valid_from: null, api_channel_valid_to: null, active_publication_version_count: 1, internally_sellable_now: true,
    website_available_now: true, api_available_now: true, currently_sellable: true, internal_readiness: ready, website_readiness: ready, api_readiness: ready,
    contract_type: offer.contract_type, commercial_snapshot: offer.pricing_snapshot, default_notice_months: 1,
  }
}

beforeEach(() => { io.offer = null; io.rows = []; io.onboarded = 0 })

const application = (extra: Row = {}) => ({
  customer: { customer_type: 'private', first_name: 'Test', last_name: 'Kund', email: 'kund@example.test', personal_number: '811218-9876' },
  metering_point: { site_facility_id: '735999225000000005', metering_point_id: 'mp-0001' },
  grid_area_code: 'ABC', price_area_code: 'SE3', grid_owner_id: UUID(15), grid_owner_verification_status: 'verified',
  resolution_status: 'grid_area_master_validated', consents: { terms: true, power_of_attorney: true },
  requested_start_mode: 'earliest_possible', calculated_earliest_start_date: '2027-01-15',
  settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false,
    uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' },
  ...extra,
})

async function onboard(offer: Row) {
  const body = ApplicationSchema.parse(normalizeRawApplication(application({ price_plan_id: UUID(13) })))
  return onboardCanonicalWebsiteCustomerGraph({
    client, body, rawBody: {}, externalCustomerId: 'extern', applicationRowId: 'ansokan', applicationNumber: 'A-1',
    publicOffer: offer as never, offerReference: 'erbjudande', websiteQuote: null, readiness: assessWebsiteApplicationReadiness(body),
    legalVersions: [], structuredPoa: null, agreementAcceptedAt: '2026-12-22T10:00:00.000Z', idempotencyKey: 'nyckel',
  })
}

describe('AVT-013: mixavtal publicerade med den äldre påslagsregeln', () => {
  const fastMix: Shares = [40, 0, 60]

  it('känner igen bara mix av rörligt och fast pris vars påslag saknar grund', () => {
    const outdated = (offer: Row) => hasOutdatedMarkupRule({ contractType: offer.contract_type, snapshot: offer.pricing_snapshot })
    expect(outdated(older(publish('mixed', fastMix)))).toBe(true)
    expect(outdated(publish('mixed', fastMix))).toBe(false)
    expect(outdated(older(publish('mixed', [40, 60, 0])))).toBe(false)
    expect(outdated(older(publish('variable_monthly', null)))).toBe(false)
    expect(outdated(older(publish('mixed', fastMix, { spotMarkupOrePerKwh: 0 })))).toBe(false)
  })

  it('ger inget pris förrän erbjudandet publicerats om', async () => {
    io.offer = older(publish('mixed', fastMix))
    await expect(quote()).rejects.toMatchObject({ code: 'offer_republish_required', status: 409 })
    io.offer = publish('mixed', fastMix)
    await expect(quote()).resolves.toMatchObject({ quote_reference: 'offert-1' })
  })

  it('visas som blockerat för personalen och finns inte bland säljbara avtal', async () => {
    const old = catalogueRow(older(publish('mixed', fastMix)))
    const mapped = mapCanonicalContractOfferRow(old)
    expect(mapped).toMatchObject({ currently_sellable: false, internally_sellable_now: false, website_available_now: false, api_available_now: false })
    expect(mapped.website_readiness.blockers.map((blocker) => blocker.message).join()).toMatch(/ny version av avtalet krävs: skapa och publicera/)
    io.rows = [old, { ...catalogueRow(publish('mixed', fastMix)), id: 'nytt' }]
    expect((await listContractOffers({ activeOnly: true, companyId: 'bolag-a' })).map((offer) => offer.id)).toEqual(['nytt'])
    expect(await listContractOffers({ companyId: 'bolag-a' })).toHaveLength(2)
  })

  it('kan inte säljas av personalen eller publiceras i en kanal', async () => {
    io.rows = [catalogueRow(older(publish('mixed', fastMix)))]
    const form = new FormData()
    form.set('customer_id', 'kund')
    form.set('contract_offer_id', UUID(11))
    await expect(createContractFromOfferAction(form)).resolves.toMatchObject({ status: 'invalid', field: 'contract_offer_id' })
    const refused = await publishContractChannel({ companyId: 'bolag-a', offerId: UUID(11), channel: 'website', actorUserId: 'personal' }).catch((error) => error)
    expect(refused).toMatchObject({ code: 'offer_republish_required' })
    // The admin sees what to do, not a generic internal error.
    expect(toSafeContractError(refused, { action: 'publish' })).toMatch(/ny version av avtalet krävs/)
  })

  it('namnges som hinder i webbkatalogens diagnos', async () => {
    const row = { offer_reference: 'erbjudande', visible: true, blockers: [], contract_type: 'mixed', customer_type: 'both' }
    io.rows = [{ ...row, pricing_snapshot: older(publish('mixed', fastMix)).pricing_snapshot }]
    await expect(diagnosePublicContractOffers({ client })).resolves.toMatchObject({ visible: 0, offers: [{ blockers: ['MARKUP_RULE_OUTDATED'] }] })
    io.rows = [{ ...row, pricing_snapshot: publish('mixed', fastMix).pricing_snapshot }]
    await expect(diagnosePublicContractOffers({ client })).resolves.toMatchObject({ visible: 1 })
  })
})

describe('mix som ingen avtalsmall stödjer', () => {
  const threeParts: Shares = [40, 30, 30]
  it('kan inte prissättas, säljas av personalen, publiceras eller tecknas på webben', async () => {
    io.offer = publish('mixed', threeParts)
    await expect(quote()).rejects.toMatchObject({ code: 'offer_republish_required', status: 409 })
    await expect(onboard(publish('mixed', threeParts))).rejects.toMatchObject({ code: 'offer_republish_required', status: 409 })
    expect(io.onboarded).toBe(0)
    const row = catalogueRow(publish('mixed', threeParts))
    const mapped = mapCanonicalContractOfferRow(row)
    expect(mapped).toMatchObject({ currently_sellable: false, internally_sellable_now: false, website_available_now: false, api_available_now: false })
    expect(mapped.internal_readiness.blockers.map((blocker) => blocker.message).join()).toMatch(/rörligt, förvaltat och fast pris.*ingen avtalsmall/)
    io.rows = [row]
    const form = new FormData()
    form.set('customer_id', 'kund')
    form.set('contract_offer_id', UUID(11))
    await expect(createContractFromOfferAction(form)).resolves.toMatchObject({ status: 'invalid', field: 'contract_offer_id' })
    const refused = await publishContractChannel({ companyId: 'bolag-a', offerId: UUID(11), channel: 'website', actorUserId: 'personal' }).catch((error) => error)
    expect(toSafeContractError(refused, { action: 'publish' })).toMatch(/ingen avtalsmall/)
  })

  it('gäller också förvaltat och fast pris utan rörlig del, men inte de två mixar som har mall', () => {
    const sellable = (shares: Shares) => mapCanonicalContractOfferRow(catalogueRow(publish('mixed', shares))).currently_sellable
    expect(sellable([0, 50, 50])).toBe(false)
    expect(sellable([40, 60, 0])).toBe(true)
    expect(sellable([40, 0, 60])).toBe(true)
  })

  it('syns som hinder i webbkatalogens diagnos', async () => {
    io.rows = [{ offer_reference: 'erbjudande', visible: true, blockers: [], contract_type: 'mixed', customer_type: 'both', pricing_snapshot: publish('mixed', threeParts).pricing_snapshot }]
    await expect(diagnosePublicContractOffers({ client })).resolves.toMatchObject({ visible: 0, offers: [{ blockers: ['CONTRACT_TEMPLATE_UNSUPPORTED_MIX'] }] })
  })
})

describe('rad 16: flera anläggningar', () => {
  it('räknar månadsavgift, startavgift och kronrabatt en gång per anläggning', async () => {
    io.offer = publish('variable_monthly', null)
    const [one, three] = [await quote(1), await quote(3)] as Array<{ estimate: Record<string, number>; assumptions: string[] }>
    // 1000 kWh a month in total: 800 + 50 kr energy, 40 + 100 - 10 kr per site.
    expect(one.estimate.monthly_ex_vat).toBeCloseTo(850 + 130, 2)
    expect(three.estimate.monthly_ex_vat).toBeCloseTo(850 + 3 * 130, 2)
    expect(three.estimate.annual_ex_vat).toBeCloseTo(850 * 12 + 3 * (40 * 12 + 100 - 60), 2)
    expect(three.assumptions.join(' ')).toMatch(/3 anläggningar med ett avtal var/)
    expect(one.assumptions.join(' ')).not.toMatch(/anläggningar med ett avtal var/)
  })
})

describe('webbansökans stopp', () => {
  it('tar inte emot en ansökan för flera anläggningar, som bara skulle ge ett avtal', async () => {
    const result = await processWebsiteCustomerApplication({
      client, idempotencyKey: 'ansokan-nyckel-0001',
      rawBody: application({ price_option_reference: 'std', invoice_delivery_method: 'email', selected_component_references: [], site_count: 2 }),
    })
    expect(JSON.stringify(result)).toContain('one_application_per_site_required')
    expect(JSON.stringify(result)).toMatch(/varje anläggning behöver ett eget avtal/)
    expect(io.onboarded).toBe(0)
  })

  it('skapar ingen kund och inget avtal när priset saknar en avgift', async () => {
    const offer = publish('variable_monthly', null)
    const snapshot = offer.pricing_snapshot as { price_components: Row[] }
    snapshot.price_components = snapshot.price_components.filter((row) => row.component_code !== 'monthly_fee' && row.component_code !== 'spot_markup')
    const error = await onboard(offer).catch((caught) => caught)
    expect(error).toMatchObject({ code: 'quote_fees_incomplete', status: 409, stage: 'contract_create' })
    expect(error.message).toMatch(/Månadsavgift, Påslag saknas/)
    expect(io.onboarded).toBe(0)
  })

  it('skapar inget avtal med den äldre påslagsregeln', async () => {
    await expect(onboard(older(publish('mixed', [40, 0, 60])))).rejects.toMatchObject({ code: 'offer_republish_required', status: 409 })
    expect(io.onboarded).toBe(0)
  })

  it('släpper igenom ett komplett pris', async () => {
    await expect(onboard(publish('variable_monthly', null))).rejects.toThrow('kunden_skapades')
    await expect(onboard(publish('mixed', [40, 0, 60]))).rejects.toThrow('kunden_skapades')
  })
})

describe('AVT-019: pris per kWh i webbens API', () => {
  async function pricing(offer: Row) {
    io.offer = offer
    const raw = await quote()
    return (projectPublicWebsiteQuoteData({ ...raw, input: { ...(raw.input as Row), resolution_id: 'uppslag' } }).pricing) as Row
  }

  it('säger att priset är exklusive moms och vad som ingår', async () => {
    const spot = await pricing(publish('variable_monthly', null))
    expect(spot).toMatchObject({ price_per_kwh_ore: 85, price_per_kwh_includes_vat: false, price_per_kwh_scope: 'energy_and_per_kwh_fees' })
    expect(spot.price_per_kwh_description).toMatch(/påslag.*exklusive moms\. Månadsavgift.*ingår inte/)
    const fixed = await pricing(publish('fixed', null))
    expect(fixed).toMatchObject({ price_per_kwh_ore: 100, price_per_kwh_includes_vat: false, price_per_kwh_scope: 'fixed_energy_price' })
    expect(fixed.price_per_kwh_description).toMatch(/exklusive moms\. Påslag.*ingår inte/)
  })
})

describe('7 a § prisinformationslagen: kampanjrabatt', () => {
  it('beskrivs som ett rabattvillkor, inte som en sänkning från ett ordinarie pris', () => {
    const texts = [{}, { startsOnMode: 'calendar_month' }, { deliveryStart: '2027-01-01' }]
      .map((input) => discountPeriodText({ durationMonths: 6, ...input }))
    for (const text of texts) {
      expect(text).not.toMatch(/ordinarie/)
      expect(text).toMatch(/därefter gäller avtalets pris utan rabatt$/)
    }
  })
})
