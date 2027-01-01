// No Ediel masterplan ID: billing follow-up OPS-1811B-16: freeze payment terms and invoice profile before grouped preparation
// Proved through the real prepareInvoiceDraftsForReview against a PostgREST-shaped fixture:
// - a selected group with unfrozen billing configuration is frozen by the canonical readiness owner exactly once,
//   and the prepared sources carry the frozen configuration hash the native function compares;
// - an already frozen group (retry) never re-runs the freeze and keeps the stored hash;
// - a group the owner could not freeze (missing/conflicting terms or profile) reaches the native owner without a hash
//   and is refused with the stable invoice_group_issuer_terms_missing code, without any invoice mutation;
// - a freeze failure refuses the group without an invoice mutation;
// - another tenant's frozen row with the same id is never read as this tenant's configuration;
// - 25.28b: an unlocked member is priced and locked after the freeze; when a member cannot be frozen no price is
//   calculated or locked, and when a price cannot be locked no invoice is written.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  freeze: [] as { companyId: string; billingMonth: string }[],
  lockError: null as null | { code: string; message: string },
  freezeEffect: null as null | ((rows: Record<string, unknown>[]) => void),
}))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'fixture', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: fixtureFetch },
    }),
  }
})

// The canonical readiness owner: it freezes billing_configuration_v1 on billable unfrozen underlays.
vi.mock('@/lib/billing/invoiceReadiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceReadiness')>(),
  evaluateBillingMonthInvoiceReadiness: async (input: { companyId: string; billingMonth: string }) => {
    fixture.freeze.push({ companyId: input.companyId, billingMonth: input.billingMonth })
    fixture.freezeEffect?.(fixture.tables.billing_underlays.filter(row => row.company_id === input.companyId))
    return { billingMonth: input.billingMonth, status: 'ready', issues: [] }
  },
  captureTestPriceSeriesBillingConfiguration: () => { throw new Error('Unexpected test price series capture') },
}))

vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({
  requireInvoiceSourceCopiesAvailable: () => { throw new Error('Unexpected individual invoice preparation') },
}))

import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { lockPricingPreview } from '@/lib/pricing/engine'
import { calculateUnderlayPricingWithCore } from '@/lib/pricing/underlayPricingAdapter'

type Row = Record<string, unknown>
const companyId = '00000000-0000-4000-8000-000000000001'
const otherCompanyId = '00000000-0000-4000-8000-000000000009'
const customerId = '00000000-0000-4000-8000-000000000002'
const actorUserId = '00000000-0000-4000-8000-000000000003'
const referenceTime = '2026-10-31T12:00:00Z'
const billingMonth = '2026-11'
const frozenHash = (site: string) => (site === 'A' ? 'a' : 'b').repeat(64)

function json(data: unknown, total?: number) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (total !== undefined) headers.set('content-range', total ? `0-${total - 1}/${total}` : '*/0')
  return new Response(JSON.stringify(data), { headers })
}

function fixtureFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { origin, pathname, searchParams } = new URL(input instanceof Request ? input.url : String(input))
  expect(origin).toBe('http://127.0.0.1:1')
  const target = pathname.replace(/^\/rest\/v1\//, '')
  if (init?.method === 'POST' && target.startsWith('rpc/')) {
    const name = target.slice(4)
    const args: Row = JSON.parse(String(init.body))
    if (name === 'gridex_release_automation_lock') return Promise.resolve(json(true))
    if (name === 'gridex_acquire_automation_lock' || name === 'gridex_billing_month_ready_v1') {
      expect(args.p_company_id).toBe(companyId)
      if (name === 'gridex_acquire_automation_lock') {
        expect(args.p_lock_key).toBe(`billing-monthly-prepare:${companyId}:${billingMonth}`)
        return Promise.resolve(json(true))
      }
      expect(args.p_period_month).toBe(billingMonth)
      return Promise.resolve(json(true))
    }
    fixture.calls.push({ name, args })
    expect(args.p_company_id).toBe(companyId)
    switch (name) {
      case 'gridex_read_estimate_corrections_for_underlay_v1':
        expect(args.p_underlay_id).toMatch(/^underlay-[AB]$/)
        return Promise.resolve(json([]))
      case 'gridex_read_billing_underlay_source_basis_v1':
        return Promise.resolve(json((args.p_underlay_ids as string[]).map(id => ({
          id, qualified: true, correctionRequired: false, sourceBasisHash: 'f'.repeat(64),
        }))))
      case 'gridex_persist_pricing_run': {
        const id = `run-${String(args.p_billing_underlay_id)}`
        const { lines, ...run } = args.p_result as Row
        fixture.tables.pricing_runs.push({ ...run, id, billing_underlay_id: args.p_billing_underlay_id, company_id: companyId, status: 'calculated' })
        fixture.tables.pricing_preview_lines.push(...(lines as Row[]).map(line => ({ ...line, pricing_run_id: id, company_id: companyId })))
        return Promise.resolve(json(id))
      }
      case 'gridex_lock_pricing_run': {
        const run = fixture.tables.pricing_runs.find(row => row.id === args.p_pricing_run_id)
        if (!run || run.status !== 'calculated') throw new Error('Unexpected price lock')
        Object.assign(run, { status: 'locked', locked_at: referenceTime })
        return Promise.resolve(json(run.id))
      }
      case 'gridex_lock_invoice_group_pricing_v1': {
        expect(args).toMatchObject({ p_customer_id: customerId, p_billing_month: billingMonth, p_actor_user_id: actorUserId })
        const runs = (args.p_pricing_run_ids as string[]).map(id => fixture.tables.pricing_runs.find(row => row.id === id && row.status === 'calculated'))
        if (fixture.lockError) return Promise.resolve(new Response(JSON.stringify(fixture.lockError), { status: 400, headers: { 'content-type': 'application/json' } }))
        for (const run of runs) Object.assign(run!, { status: 'locked', locked_at: referenceTime })
        return Promise.resolve(json({ lockedPricingRuns: runs.length }))
      }
      case 'gridex_prepare_consolidated_invoice_v1': {
        const sources = args.p_sources as { underlayId: string; calculation: Row }[]
        // As the native function: every source needs the underlay's current frozen configuration hash.
        const current = (id: string) => fixture.tables.billing_underlays.find(row => row.company_id === companyId && row.id === id)?.billing_configuration_snapshot_sha256 ?? null
        if (sources.some(source => !current(source.underlayId))) {
          return Promise.resolve(new Response(JSON.stringify({ code: '23514', message: 'invoice_group_issuer_terms_missing' }), { status: 400, headers: { 'content-type': 'application/json' } }))
        }
        if (sources.some(source => source.calculation.billing_configuration_snapshot_sha256 !== current(source.underlayId))) {
          return Promise.resolve(new Response(JSON.stringify({ code: '23514', message: 'invoice_group_calculation_changed' }), { status: 400, headers: { 'content-type': 'application/json' } }))
        }
        fixture.tables.invoice_export_items.push(...sources.map(({ underlayId }) => ({ id: `item-${underlayId}`, company_id: companyId, billing_underlay_id: underlayId, status: 'draft' })))
        return Promise.resolve(json({ invoice_id: 'fixture-invoice', existing: false }))
      }
      case 'ediel_plan_production_offsets_v1':
        return Promise.resolve(json([]))
      default:
        throw new Error(`Unexpected fixture RPC ${name}`)
    }
  }
  if (init?.method !== 'GET' || !Object.hasOwn(fixture.tables, target)) {
    throw new Error(`Unexpected fixture operation ${init?.method} ${target}`)
  }
  let rows = fixture.tables[target]
  for (const [column, filter] of searchParams) {
    if (['select', 'order', 'offset', 'limit'].includes(column)) continue
    if (filter.startsWith('eq.')) rows = rows.filter(row => String(row[column]) === filter.slice(3))
    else if (filter.startsWith('neq.')) rows = rows.filter(row => String(row[column]) !== filter.slice(4))
    else if (filter.startsWith('gt.')) rows = rows.filter(row => String(row[column]) > filter.slice(3))
    else if (filter.startsWith('in.(')) rows = rows.filter(row => filter.slice(4, -1).split(',').includes(String(row[column])))
    else throw new Error(`Unexpected fixture filter ${column} ${filter}`)
  }
  // Every billing_underlays read is tenant scoped.
  if (target === 'billing_underlays') expect(searchParams.get('company_id')).toBe(`eq.${companyId}`)
  const total = rows.length
  const offset = Number(searchParams.get('offset') ?? 0)
  rows = rows.slice(offset, offset + Number(searchParams.get('limit') ?? total))
  const headers = new Headers(init?.headers)
  if (headers.get('accept') === 'application/vnd.pgrst.object+json') {
    expect(rows).toHaveLength(1)
    return Promise.resolve(json(rows[0]))
  }
  return Promise.resolve(json(rows, headers.get('prefer')?.includes('count=exact') ? total : undefined))
}

const freezeBillable = (rows: Row[]) => {
  for (const row of rows) {
    if (row.billing_configuration_snapshot_sha256) continue
    Object.assign(row, { billing_configuration_snapshot_sha256: frozenHash(String(row.id).slice(-1)), billing_configuration_snapshotted_at: referenceTime })
  }
}

beforeEach(() => {
  const sites = ['A', 'B'].map(site => ({
    company_id: companyId, customer_id: customerId, customer_site_id: `site-${site}`,
    metering_point_id: `meter-${site}`, contract_id: `contract-${site}`, contract_price_snapshot_id: `snapshot-${site}`,
  }))
  fixture.calls = []
  fixture.freeze = []
  fixture.lockError = null
  fixture.freezeEffect = freezeBillable
  fixture.tables = {
    companies: [{ id: companyId, status: 'active' }],
    customers: [{ id: customerId, company_id: companyId, billing_profile_revision: 1, full_name: 'Fixture customer', invoice_email: 'invoice@example.invalid' }],
    customer_sites: sites.map(site => ({ ...site, id: site.customer_site_id, updated_at: referenceTime })),
    customer_contracts: sites.map(site => ({
      ...site, id: site.contract_id, status: 'active', consolidated_invoice: true,
      contract_type: 'fixed', updated_at: referenceTime, price_area_used: 'SE4',
    })),
    contract_price_snapshots: sites.map(site => ({
      id: site.contract_price_snapshot_id, company_id: companyId, contract_id: site.contract_id,
      invoice_delivery_method: 'email', pricing_model: 'fixed', snapshot_json: { vat_rate: 0.25 },
      base_price_components_snapshot: [{ source_type: 'fixed', price_area: 'SE4', fixed_price_sek_per_kwh: 0.8, valid_from: '2026-10-01', valid_to: '2026-12-31' }],
      price_components_snapshot: [],
    })),
    billing_underlays: sites.map(site => ({
      ...site, id: `underlay-${site.customer_site_id.slice(-1)}`, price_area: 'SE4',
      underlay_year: 2026, underlay_month: 11, billing_period_start: '2026-11-01', billing_period_end: '2026-12-01',
      pricing_snapshot: { snapshot: site.contract_price_snapshot_id },
      status: 'validated', readiness_status: 'ready', total_kwh: 100,
      settlement_type: 'invoice', energy_direction: 'consumption', currency: 'SEK',
      billing_configuration_snapshot_sha256: null,
    })),
    billing_period_locks: [],
    price_period_locks: [],
    company_market_price_sources: [],
    invoice_export_items: [],
    pricing_runs: [],
    pricing_preview_lines: [],
    pricing_interval_evidence: [],
  }
})

async function lockPrice(underlayId: string) {
  const result = await calculateUnderlayPricingWithCore({ companyId, billingUnderlayId: underlayId })
  expect(result, JSON.stringify(result.errors)).toMatchObject({ status: 'success', pricingRunId: `run-${underlayId}` })
  await lockPricingPreview({ companyId, pricingRunId: `run-${underlayId}`, actorUserId })
}

const prepare = () => prepareInvoiceDraftsForReview({ companyId, billingMonth, actorUserId, customerId, environment: 'test', provider: 'file_export' })
const prepareCalls = () => fixture.calls.filter(call => call.name === 'gridex_prepare_consolidated_invoice_v1')
const sourceHashes = () => (prepareCalls()[0]?.args.p_sources as Array<{ underlayId: string; calculation: Row }>)
  .map(source => [source.underlayId, source.calculation.billing_configuration_snapshot_sha256])

describe('grouped preparation freezes payment terms and invoice profile first', () => {
  it('freezes an unfrozen group once through the readiness owner and sends the frozen hashes', async () => {
    await lockPrice('underlay-A')
    await lockPrice('underlay-B')
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(fixture.freeze).toEqual([{ companyId, billingMonth }])
    expect(sourceHashes()).toEqual([['underlay-A', frozenHash('A')], ['underlay-B', frozenHash('B')]])
  })

  it('a retry over an already frozen group never re-freezes and keeps the stored configuration', async () => {
    freezeBillable(fixture.tables.billing_underlays)
    // Settings changing after the freeze cannot reach this group: the owner would not rewrite a frozen row.
    fixture.freezeEffect = () => { throw new Error('Unexpected re-freeze') }
    await lockPrice('underlay-A')
    await lockPrice('underlay-B')
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(fixture.freeze).toEqual([])
    expect(sourceHashes()).toEqual([['underlay-A', frozenHash('A')], ['underlay-B', frozenHash('B')]])
  })

  it('refuses with invoice_group_issuer_terms_missing and no invoice mutation when the owner cannot freeze a member', async () => {
    // Missing or conflicting payment terms / invoice profile: readiness blocks the member and leaves it unfrozen.
    fixture.freezeEffect = rows => freezeBillable(rows.filter(row => row.id === 'underlay-A'))
    await lockPrice('underlay-A')
    await lockPrice('underlay-B')
    for (const prepared of [await prepare(), await prepare()]) {
      expect(prepared).toMatchObject({ created: 0, failed: 1, groupErrorCodes: ['invoice_group_issuer_terms_missing'],
        errors: [{ billingUnderlayId: 'underlay-A', error: 'Bekräftade betalvillkor saknas för samlingsfakturan.' }] })
    }
    // The frozen member keeps its hash; the unfrozen one is sent without one and the native owner refuses the group.
    expect(prepareCalls()).toHaveLength(2)
    expect(sourceHashes()).toEqual([['underlay-A', frozenHash('A')], ['underlay-B', null]])
    expect(fixture.tables.invoice_export_items).toEqual([])
  })

  it('a freeze failure refuses the group without an invoice mutation', async () => {
    fixture.freezeEffect = () => { throw new Error('readiness unavailable') }
    await lockPrice('underlay-A')
    await lockPrice('underlay-B')
    const prepared = await prepare()
    expect(prepared).toMatchObject({ created: 0, failed: 1, groupErrorCodes: ['invoice_group_prepare_failed'] })
    expect(prepareCalls()).toEqual([])
  })

  it('never reads another tenant\'s frozen configuration for the same underlay ids', async () => {
    fixture.freezeEffect = () => undefined
    fixture.tables.billing_underlays.push(...['A', 'B'].map(site => ({
      id: `underlay-${site}`, company_id: otherCompanyId, customer_id: customerId, underlay_year: 2026, underlay_month: 11,
      billing_configuration_snapshot_sha256: 'e'.repeat(64),
    })))
    await lockPrice('underlay-A')
    await lockPrice('underlay-B')
    const prepared = await prepare()
    expect(prepared).toMatchObject({ created: 0, failed: 1, groupErrorCodes: ['invoice_group_issuer_terms_missing'] })
    expect(fixture.freeze).toEqual([{ companyId, billingMonth }])
    expect(sourceHashes()).toEqual([['underlay-A', null], ['underlay-B', null]])
    expect(fixture.tables.invoice_export_items).toEqual([])
  })

  it('prices and locks only the unlocked member, after the freeze', async () => {
    await lockPrice('underlay-A')
    fixture.calls = []
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(fixture.freeze).toEqual([{ companyId, billingMonth }])
    expect(fixture.calls.map(call => call.name).slice(0, 5)).toEqual([
      'gridex_read_estimate_corrections_for_underlay_v1', 'gridex_read_billing_underlay_source_basis_v1',
      'gridex_persist_pricing_run', 'gridex_lock_invoice_group_pricing_v1', 'gridex_prepare_consolidated_invoice_v1',
    ])
    expect(fixture.calls[0].args.p_underlay_id).toBe('underlay-B')
    expect(fixture.calls[3].args.p_pricing_run_ids).toEqual(['run-underlay-B'])
  })

  it('calculates and locks no price when a member cannot be frozen', async () => {
    fixture.freezeEffect = rows => freezeBillable(rows.filter(row => row.id === 'underlay-A'))
    expect(await prepare()).toMatchObject({ created: 0, failed: 1, groupErrorCodes: ['invoice_group_issuer_terms_missing'] })
    expect(fixture.tables.pricing_runs).toEqual([])
    expect(prepareCalls()).toEqual([])
  })

  it.each([
    ['once_fee_already_charged', 'once_fee_already_charged'],
    ['once_fee_duplicate_key', 'once_fee_duplicate_key'],
    ['pricing_money_receipt_changed', 'invoice_group_price_not_locked'],
  ])('writes no invoice when the group lock is refused: %s', async (message, code) => {
    fixture.lockError = { code: '23514', message }
    expect(await prepare()).toMatchObject({ created: 0, failed: 1, groupErrorCodes: [code] })
    expect(prepareCalls()).toEqual([])
  })
})
