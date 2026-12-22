import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Staging k6 (run 47767779069) showed the full website contract feed missing
// its p95 budget; the logged phase timings put ~70 % of server time in the
// offer load, which is a chain of dependent PostgREST round trips. These tests
// drive the real loaders against a synthetic, latency-simulating Data API and
// assert the round-trip structure plus the unchanged tenant-scoped output.

type Call = {
  table: string
  select: string
  eq: Array<[string, unknown]>
  in: Array<[string, unknown[]]>
  order: Array<[string, Record<string, unknown> | undefined]>
  startedAt: number
}

const io = vi.hoisted(() => ({
  calls: [] as Call[],
  delays: {} as Record<string, number>,
  rows: {} as Record<string, (call: Call) => { data: unknown; error: unknown }>,
}))

vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const call: Call = { table, select: '', eq: [], in: [], order: [], startedAt: -1 }
    const builder: Record<string, unknown> = {
      select: (columns: string) => { call.select = columns; return builder },
      eq: (column: string, value: unknown) => { call.eq.push([column, value]); return builder },
      in: (column: string, values: unknown[]) => { call.in.push([column, values]); return builder },
      order: (column: string, options?: Record<string, unknown>) => { call.order.push([column, options]); return builder },
      limit: () => builder,
      or: () => builder,
      gt: () => builder,
      maybeSingle: () => builder,
      // supabase-js sends the HTTP request when the builder is awaited.
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        call.startedAt = Date.now()
        io.calls.push(call)
        const respond = io.rows[table]
        if (!respond) return Promise.reject(new Error(`unexpected table ${table}`)).then(resolve, reject)
        return new Promise((done) => setTimeout(done, io.delays[table] ?? 50))
          .then(() => respond(call))
          .then(resolve, reject)
      },
    }
    return builder
  }
  return { supabaseService: { from } }
})

import { listPublicContractOffers, loadPublishedPriceOptions } from '@/lib/website/publicContracts.part-3'
import { PublicContractFeedConsistencyError } from '@/lib/website/publicContracts'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { PublicContractOffer } from '@/lib/website/publicContracts.part-1'

const companyId = '00000000-0000-4000-8000-0000000000c1'
const foreignCompanyId = '00000000-0000-4000-8000-0000000000f2'
const offerId = '00000000-0000-4000-8000-000000000101'
const publicationId = '00000000-0000-4000-8000-000000000201'
const productVersionId = '00000000-0000-4000-8000-000000000301'
const planVersionId = '00000000-0000-4000-8000-000000000401'
const bundleId = '00000000-0000-4000-8000-000000000501'
const optionId = '00000000-0000-4000-8000-000000000601'
const AREA_EMBED = 'contract_price_option_area_prices'
const client = { id: 'client-1', company_id: companyId } as unknown as IntegrationApiClient

const offerRow = () => ({
  id: offerId,
  company_id: companyId,
  offer_code: 'fast-12',
  public_name: 'Fast 12',
  contract_type: 'fixed',
  customer_type: 'business',
  publication_status: 'published',
  website_enabled: true,
  is_archived: false,
  sort_order: 1,
  invoice_fee_sek: 0,
  price_areas: ['SE1', 'SE2', 'SE3', 'SE4'],
  canonical_offer_reference: 'offer_fast_12',
  contract_product_version_id: productVersionId,
  contract_publication_version_id: publicationId,
  price_plan_version_id: planVersionId,
  legal_bundle_version_id: bundleId,
  canonical_pricing_snapshot: {
    price_components: [
      { component_code: 'invoice_fee', status: 'active', amount: 0, unit: 'sek_invoice', calculation_type: 'per_invoice' },
    ],
  },
})

const readinessRow = (overrides: Record<string, unknown> = {}) => ({
  public_offer_id: offerId,
  offer_reference: 'offer_fast_12',
  publication_version_id: publicationId,
  customer_type: 'business',
  visible: true,
  blockers: [],
  canonical_graph_consistent: true,
  forward_publication_link_valid: true,
  reverse_legacy_link_valid: true,
  company_chain_valid: true,
  tenant_assignment_valid: true,
  channel_graph_valid: true,
  product_version_valid: true,
  source_offer_consistent: true,
  snapshot_hash_valid: true,
  energy_direction_valid: true,
  contract_type_valid: true,
  successor_chain_valid: true,
  ...overrides,
})

const areaRow = (area: string, overrides: Record<string, unknown> = {}) => ({
  company_id: companyId,
  contract_price_option_id: optionId,
  price_row_reference: `fast-12-${area.toLowerCase()}`,
  price_area: area,
  amount: area === 'SE4' ? 1.25 : 99.5,
  unit: area === 'SE4' ? 'sek_per_kwh' : 'ore_per_kwh',
  valid_from: null,
  valid_to: null,
  status: 'active',
  ...overrides,
})

const optionRow = (areas: Array<Record<string, unknown>>) => ({
  id: optionId,
  company_id: companyId,
  contract_product_version_id: productVersionId,
  price_plan_version_id: planVersionId,
  contract_publication_version_id: publicationId,
  option_reference: 'fast-12-standard',
  option_code: 'standard',
  customer_name: 'Standard',
  contract_type: 'fixed',
  customer_type: 'business',
  binding_months: 12,
  notice_months: 1,
  auto_renew_enabled: false,
  renewal_term_months: null,
  is_default: true,
  selection_required: false,
  valid_from: null,
  valid_to: null,
  earliest_start_date: null,
  latest_start_date: null,
  status: 'active',
  sort_order: 1,
  metadata: {},
  [AREA_EMBED]: areas,
})

const fullAreas = () => [areaRow('SE1'), areaRow('SE2'), areaRow('SE3'), areaRow('SE4')]

function installDataApi(areas: Array<Record<string, unknown>> = fullAreas()) {
  io.rows = {
    companies: () => ({ data: { slug: 'tenant-c1', company_slug: null }, error: null }),
    canonical_public_contract_delivery_readiness_v: () => ({ data: [readinessRow()], error: null }),
    canonical_visible_public_contracts_v: () => ({ data: [offerRow()], error: null }),
    contract_publication_readiness_v: () => ({
      data: [{ contract_publication_version_id: publicationId, company_id: companyId, status: 'published', locked_at: '2026-12-01T00:00:00Z', blockers: [] }],
      error: null,
    }),
    legal_bundle_versions: () => ({ data: [{ id: bundleId, status: 'published', published_at: '2026-12-01T00:00:00Z', locked_at: '2026-12-01T00:00:00Z' }], error: null }),
    legal_bundle_version_documents: () => ({
      data: [{ id: 'doc-1', legal_bundle_version_id: bundleId, module_key: 'terms', title: 'Villkor', template_version: 'v1', content_sha256: 'a'.repeat(64), origin: 'canonical_bundle_document', created_at: '2026-12-01T00:00:00Z', sort_order: 1, unresolved_variables: [] }],
      error: null,
    }),
    // The option row carries its tenant-joined area prices in the same response.
    contract_price_options: () => ({ data: [optionRow(areas)], error: null }),
    // Legacy second read: same rows, served flat by option id.
    [AREA_EMBED]: () => ({ data: areas.map((area) => Object.fromEntries(Object.entries(area).filter(([key]) => key !== "company_id"))), error: null }),
  }
}

async function settle<T>(work: Promise<T>): Promise<{ value?: T; error?: unknown; finishedAt: number }> {
  let outcome: { value?: T; error?: unknown; finishedAt: number } | null = null
  work.then(
    (value) => { outcome = { value, finishedAt: Date.now() } },
    (error) => { outcome = { error, finishedAt: Date.now() } },
  )
  for (let step = 0; step < 100 && !outcome; step += 1) await vi.advanceTimersByTimeAsync(10)
  if (!outcome) throw new Error('loader did not settle')
  return outcome
}

const started = (table: string) => io.calls.find((call) => call.table === table)?.startedAt

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
  vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'))
  io.calls = []
  io.delays = {}
  installDataApi()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('published price options read', () => {
  const offer = () => ({
    id: offerId,
    contract_type: 'fixed',
    customer_type: 'business',
    price_areas: ['SE1', 'SE2', 'SE3', 'SE4'],
    canonical_offer_reference: 'offer_fast_12',
    contract_product_version_id: productVersionId,
    contract_publication_version_id: publicationId,
    price_plan_version_id: planVersionId,
  }) as unknown as PublicContractOffer

  it('loads options and their area prices in one tenant-joined Data API round trip', async () => {
    const outcome = await settle(loadPublishedPriceOptions(companyId, [offer()]))

    expect(io.calls.map((call) => call.table)).toEqual(['contract_price_options'])
    const [call] = io.calls
    // The embed is pinned to the composite (company_id, option id) foreign key,
    // and both the parent and embedded rows are filtered to the caller tenant.
    expect(call.select).toContain(`${AREA_EMBED}!contract_area_prices_company_option_fk(`)
    expect(call.eq).toEqual(expect.arrayContaining([
      ['company_id', companyId],
      [`${AREA_EMBED}.company_id`, companyId],
    ]))
    expect(call.in).toEqual([['contract_publication_version_id', [publicationId]]])
    expect(call.order).toEqual(expect.arrayContaining([
      ['price_area', expect.objectContaining({ referencedTable: AREA_EMBED, ascending: true })],
    ]))
    expect(outcome.finishedAt - Date.parse('2026-12-07T10:00:00.000Z')).toBe(50)

    const published = (outcome.value as Map<string, { options: Array<Record<string, unknown>>; diagnostics: unknown[] }>).get(publicationId)
    expect(published?.diagnostics).toEqual([])
    expect(published?.options).toHaveLength(1)
    const [option] = published!.options
    expect(option).not.toHaveProperty(AREA_EMBED)
    expect(option.area_prices).toEqual([
      { area_price_reference: 'fast-12-se1', price_area: 'SE1', energy_price_ore_per_kwh: 99.5, unit: 'ore_per_kwh', valid_from: null, valid_to: null },
      { area_price_reference: 'fast-12-se2', price_area: 'SE2', energy_price_ore_per_kwh: 99.5, unit: 'ore_per_kwh', valid_from: null, valid_to: null },
      { area_price_reference: 'fast-12-se3', price_area: 'SE3', energy_price_ore_per_kwh: 99.5, unit: 'ore_per_kwh', valid_from: null, valid_to: null },
      { area_price_reference: 'fast-12-se4', price_area: 'SE4', energy_price_ore_per_kwh: 125, unit: 'ore_per_kwh', valid_from: null, valid_to: null },
    ])
  })

  it('never publishes an embedded area price that belongs to another tenant or option', async () => {
    installDataApi([
      areaRow('SE1'),
      areaRow('SE2'),
      areaRow('SE3', { company_id: foreignCompanyId }),
      areaRow('SE4', { contract_price_option_id: '00000000-0000-4000-8000-000000000699' }),
    ])
    const outcome = await settle(loadPublishedPriceOptions(companyId, [offer()]))
    const published = (outcome.value as Map<string, { options: unknown[]; diagnostics: Array<{ code: string; price_area: string | null }> }>).get(publicationId)

    // A fixed offer without its own-tenant SE3/SE4 rows is not sellable.
    expect(published?.options).toEqual([])
    expect(published?.diagnostics.map((item) => [item.code, item.price_area])).toEqual([
      ['price_area_price_missing', 'SE3'],
      ['price_area_price_missing', 'SE4'],
    ])
  })
})

describe('website contract feed offer load', () => {
  it('starts the dependent reads as soon as the feed rows arrive, not after the slowest sibling read', async () => {
    io.delays = { canonical_public_contract_delivery_readiness_v: 300 }
    const t0 = Date.now()
    const outcome = await settle(listPublicContractOffers({ client, customerType: 'business' }))

    expect(outcome.error).toBeUndefined()
    const offers = outcome.value as PublicContractOffer[]
    expect(offers.map((offer) => offer.id)).toEqual([offerId])
    expect(offers[0].tenant_slug).toBe('tenant-c1')
    expect(offers[0].price_options?.[0]?.area_prices).toHaveLength(4)
    expect(offers[0].legal_versions?.map((version) => version.id)).toEqual(['doc-1'])

    for (const table of ['contract_publication_readiness_v', 'legal_bundle_versions', 'legal_bundle_version_documents', 'contract_price_options']) {
      expect(started(table), table).toBe(t0 + 50)
    }
    expect(io.calls.some((call) => call.table === AREA_EMBED)).toBe(false)
    // Critical path: max(readiness 300, feed 50 + dependent 50) instead of
    // readiness 300 + dependent 50 + area prices 50.
    expect(outcome.finishedAt - t0).toBe(300)
    for (const call of io.calls) {
      const tenantFilter = call.table === 'companies' ? ['id', companyId] : call.table === 'legal_bundle_version_documents' ? null : ['company_id', companyId]
      if (tenantFilter) expect(call.eq, call.table).toContainEqual(tenantFilter)
    }
  })

  it('still rejects a canonically inconsistent feed even when a speculative dependent read fails', async () => {
    io.delays = { canonical_public_contract_delivery_readiness_v: 200 }
    io.rows.canonical_public_contract_delivery_readiness_v = () => ({
      data: [readinessRow(), readinessRow({ public_offer_id: '00000000-0000-4000-8000-000000000109', offer_reference: 'offer_missing' })],
      error: null,
    })
    io.rows.legal_bundle_version_documents = () => ({ data: null, error: { code: '57014', message: 'canceling statement' } })

    const outcome = await settle(listPublicContractOffers({ client, customerType: 'business' }))

    expect(outcome.error).toBeInstanceOf(PublicContractFeedConsistencyError)
    expect((outcome.error as PublicContractFeedConsistencyError).issues).toEqual([
      { canonical_offer_reference: 'offer_missing', publication_version_id: publicationId, diagnostic_code: 'CANONICAL_VISIBLE_ROW_MISSING_FROM_FEED_SOURCE' },
    ])
  })

  it('leaves out a mix with the older markup rule instead of failing the whole feed', async () => {
    const mix = offerRow()
    Object.assign(mix, { contract_type: 'mixed' })
    Object.assign(mix.canonical_pricing_snapshot, {
      base_components: [{ source_type: 'spot', weight_percent: 40 }, { source_type: 'fixed', weight_percent: 60 }],
      price_components: [...mix.canonical_pricing_snapshot.price_components, { component_code: 'spot_markup', amount: 5, unit: 'ore_per_kwh', calculation_type: 'per_kwh', metadata: {} }],
    })
    io.rows.canonical_visible_public_contracts_v = () => ({ data: [mix], error: null })
    const outcome = await settle(listPublicContractOffers({ client }))
    expect(outcome.error).toBeUndefined()
    expect(outcome.value).toEqual([])
  })

  it('surfaces a dependent read failure once the feed is canonically consistent', async () => {
    const failure = { code: '57014', message: 'canceling statement' }
    io.rows.contract_publication_readiness_v = () => ({ data: null, error: failure })
    const outcome = await settle(listPublicContractOffers({ client, customerType: 'business' }))
    expect(outcome.error).toBe(failure)
  })

  it('throws the feed read error and issues no dependent reads when the feed rows fail', async () => {
    const failure = { code: 'PGRST000', message: 'unavailable' }
    io.rows.canonical_visible_public_contracts_v = () => ({ data: null, error: failure })
    const outcome = await settle(listPublicContractOffers({ client, customerType: 'business' }))
    expect(outcome.error).toBe(failure)
    expect(io.calls.map((call) => call.table).sort()).toEqual([
      'canonical_public_contract_delivery_readiness_v',
      'canonical_visible_public_contracts_v',
      'companies',
    ])
  })
})
