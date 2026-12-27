// r4456: 25.18c
// Ett pris räknas om innan det låses, och ett pris som redan är låst med en fakturaavgift blir ett ärende i stället för en faktura. Alla uppgifter är påhittade.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, calls: [] as Array<[string, Row]>, writes: 0, result: {} as Row, refusal: null as Error | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    let rows = io.tables[table] ?? []
    const query: Record<string, unknown> = {
      select: () => query, order: () => query, limit: () => query, not: () => query,
      eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[key])); return query },
      gt: (key: string, value: number) => { rows = rows.filter(row => Number(row[key]) > value); return query },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      insert: () => { io.writes += 1; return query }, update: () => { io.writes += 1; return query },
    }
    return query
  },
} }))
vi.mock('@/lib/pricing/engine', () => ({
  calculatePricingPreviewForUnderlay: async (input: Row) => { io.calls.push(['calculate', input]); return io.result },
  lockPricingPreview: async (input: Row) => { io.calls.push(['lock', input]); if (io.refusal) throw io.refusal },
}))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: async () => undefined }))

import { LOCKED_INVOICE_FEE_MESSAGE } from '@/lib/customer-contracts/invoiceFeeRule'
import { ONCE_FEE_ALREADY_CHARGED_MESSAGE, PricingLockRefusedError } from '@/lib/pricing/lockRefusal'
import { lockFreshPricingPreview } from '@/lib/pricing/lockFreshPreview'
import { withTemplateConditions } from '@/lib/pricing/templateConditions'

const run = (id: string, company: string, status: string) => ({ id, company_id: company, billing_underlay_id: `underlag-${id}`, status })
const line = (runId: string, company: string, more: Row = {}) => ({ company_id: company, pricing_run_id: runId, line_type: 'fixed_monthly_fee', description: 'Månadsavgift', amount_ex_vat: 49, metadata: {}, ...more })
beforeEach(() => {
  io.calls = []; io.writes = 0; io.refusal = null; io.result = { status: 'success', pricingRunId: 'ny', errors: [] }
  io.tables = { pricing_runs: [run('r1', 'A', 'success'), run('r2', 'A', 'locked'), run('r3', 'A', 'locked'), run('r4', 'B', 'success')],
    pricing_preview_lines: [line('r1', 'A'), line('r1', 'A', { line_type: 'invoice_fee', description: 'Fakturaavgift', amount_ex_vat: 19 }), line('r2', 'A'), line('r2', 'A', { line_type: 'invoice_fee', description: 'Fakturaavgift', amount_ex_vat: 19 }), line('r3', 'A')] }
})
const lock = (pricingRunId: string, companyId = 'A') => lockFreshPricingPreview({ companyId, pricingRunId, actorUserId: 'handläggare' })

describe('priset låses först när det har räknats om', () => {
  it('räknar om underlaget och låser den nya beräkningen, inte den sparade', async () => {
    expect(await lock('r1')).toEqual({ ok: true, pricingRunId: 'ny' })
    expect(io.calls).toEqual([
      ['calculate', { companyId: 'A', billingUnderlayId: 'underlag-r1', persist: true }], ['lock', { companyId: 'A', pricingRunId: 'ny', actorUserId: 'handläggare' }],
    ])
  })
  it('låser inget när beräkningen inte blir klar', async () => {
    io.result = { status: 'failed', pricingRunId: 'ny', errors: ['Spotpris saknas.'] }
    expect(await lock('r1')).toEqual({ ok: false, message: expect.stringContaining('Spotpris saknas.') })
    expect(io.calls.map(([name]) => name)).toEqual(['calculate'])
  })
  it('visar texten om att räkna om när engångsavgiften redan är låst på en annan beräkning', async () => {
    io.refusal = new PricingLockRefusedError(ONCE_FEE_ALREADY_CHARGED_MESSAGE)
    expect(await lock('r1')).toEqual({ ok: false, message: expect.stringMatching(/engångsavgift.*Räkna om priset/) })
    io.refusal = new Error('databasen svarar inte')
    await expect(lock('r1')).rejects.toThrow('databasen svarar inte')
  })
  it('säger till när priset redan är låst med en fakturaavgift, och ändrar inget', async () => {
    expect(await lock('r2')).toEqual({ ok: false, message: LOCKED_INVOICE_FEE_MESSAGE })
    expect([io.calls, io.writes]).toEqual([[], 0])
  })
  it('ett låst pris utan avgift står kvar', async () => {
    expect(await lock('r3')).toEqual({ ok: true, pricingRunId: 'r3' })
    expect(io.calls).toEqual([])
  })
  it('varnar för ett låst tillägg när mallen saknas, stoppar det när mallen säger papper, och är tyst när mallen säger annat', async () => {
    const addition = { line_type: 'custom_addon', description: 'Utskick', amount_ex_vat: 39, metadata: { component_reference: 'extra_ref_1' } }
    io.tables.pricing_preview_lines = [line('r3', 'A', addition)]
    io.tables.billing_underlays = [{ id: 'underlag-r3', company_id: 'A', customer_contract_id: 'c1', price_plan_version_id: 'v1', energy_direction: 'consumption' }]
    const template = (company: string, methods: string[]) => ({ company_id: company, price_plan_version_id: 'v1', component_reference: 'extra_ref_1', conditions: { invoice_delivery_methods: methods }, customer_name: 'Utskick' })
    io.tables.price_components = [template('B', ['paper'])]
    expect(await lock('r3')).toEqual({ ok: true, pricingRunId: 'r3', warnings: [expect.stringMatching(/^Kontrollera om tillägget är en avgift för faktura på papper.*Utskick/)] })
    io.tables.price_components = [template('A', ['paper'])]
    expect(await lock('r3')).toEqual({ ok: false, message: LOCKED_INVOICE_FEE_MESSAGE })
    io.tables.price_components = [template('A', ['email', 'paper'])]
    expect(await lock('r3')).toEqual({ ok: true, pricingRunId: 'r3' })
    expect([io.calls, io.writes]).toEqual([[], 0])
  })
  it('exporten och granskningen får varningen också för ett pris som låstes innan kontrollen fanns', async () => {
    const { checkLockedAdditions } = await import('@/lib/pricing/templateConditions')
    const lines = [{ componentType: 'custom_addon', componentLabel: 'Utskick', amountSekExVat: 39, metadata: { component_reference: 'extra_ref_1' } }]
    const check = (more: Row = {}) => checkLockedAdditions({ companyId: 'A', underlay: { customer_contract_id: 'c1', price_plan_version_id: 'v1', ...more }, lines })
    expect(await check()).toEqual({ lines, warnings: [expect.stringContaining('Utskick')] })
    expect(await check({ energy_direction: 'production' })).toEqual({ lines, warnings: [] })
    io.tables.customer_contracts = [{ id: 'c1', company_id: 'A', price_snapshot: { commercial_components: [{ component_reference: 'extra_ref_1', conditions: { invoice_delivery_methods: ['email'] } }] } }]
    expect(await check()).toEqual({ lines, warnings: [] })
  })
  it('hittar inte ett annat bolags beräkning', async () => {
    expect(await lock('r4')).toEqual({ ok: false, message: 'Prisberäkningen hittades inte.' })
    expect(io.calls).toEqual([])
  })
})

describe('äldre frysta rader utan villkor', () => {
  const component = (more: Row = {}) => ({ componentType: 'custom_addon', componentReference: 'extra_ref_1', name: 'Utskick', calculationType: 'fixed_once', amount: 39, metadata: { component_reference: 'extra_ref_1' }, ...more })
  const template = (company: string, methods: string[]) => ({ company_id: company, price_plan_version_id: 'v1', component_reference: 'extra_ref_1', conditions: { invoice_delivery_methods: methods }, customer_name: 'Utskick' })
  const read = async (row: Row, snapshot: Row = {}) => {
    const { components, unknown } = await withTemplateConditions({ companyId: 'A', pricePlanVersionId: 'v1', snapshot, components: [row as never] })
    return [(components[0].metadata?.conditions as { invoice_delivery_methods?: string[] } | undefined)?.invoice_delivery_methods ?? null, unknown]
  }
  it('får villkoren från mallen i samma bolag', async () => {
    io.tables.price_components = [template('B', ['email']), template('A', ['paper'])]
    expect(await read(component())).toEqual([['paper'], []])
  })
  it('får villkoren från det sparade avtalets egna tillägg först', async () => {
    io.tables.price_components = [template('A', ['email'])]
    expect(await read(component(), { commercial_components: [{ component_reference: 'extra_ref_1', conditions: { invoice_delivery_methods: ['paper'] } }] })).toEqual([['paper'], []])
  })
  it('lämnas till kontroll när mallen inte finns', async () => {
    io.tables.price_components = [template('B', ['paper'])]
    expect(await read(component())).toEqual([null, ['Utskick']])
  })
  it('en rabatt, en rad med villkor och en vanlig månadsavgift slås inte upp', async () => {
    expect(await read(component({ amount: -10 }))).toEqual([null, []])
    expect(await read(component({ metadata: { conditions: { invoice_delivery_methods: ['email'] } } }))).toEqual([['email'], []])
    expect(await read({ ...component(), componentReference: null, componentType: 'fixed_monthly_fee', metadata: {} })).toEqual([null, []])
  })
})

describe('utkast och utskick', () => {
  it('en faktura som inte är skickad stoppas när priset har en fakturaavgift', async () => {
    const { assertItemStillReady } = await import('@/lib/billing/invoiceApprovedDispatch')
    const amounts = { amount_ex_vat: 68, vat_amount: 17, amount_inc_vat: 85, total_kwh: 100 }
    const context = (lines: Row[]) => ({
      item: { id: 'i1', company_id: 'A', customer_id: 'k', customer_contract_id: 'c', ...amounts }, run: {}, customer: {}, company: null, lines,
      underlay: { id: 'u', customer_id: 'k', customer_contract_id: 'c', status: 'validated', readiness_status: 'ready', total_kwh: 100, price_area: 'SE3' },
      pricingRun: { status: 'locked', locked_at: '2026-12-01', billing_underlay_id: 'u', total_ex_vat: 68, vat_amount: 17, total_inc_vat: 85 },
      invoice: { id: 'f1', calculation_snapshot_sha256: 'a'.repeat(64), ...amounts },
    }) as unknown as Parameters<typeof assertItemStillReady>[0]
    await expect(assertItemStillReady(context([line('r', 'A')]))).resolves.toBeUndefined()
    await expect(assertItemStillReady(context([line('r', 'A'), line('r', 'A', { line_type: 'invoice_fee', amount_ex_vat: 19 })]))).rejects.toThrow(LOCKED_INVOICE_FEE_MESSAGE)
    const production = context([line('r', 'A', { line_type: 'invoice_fee', amount_ex_vat: 19 })])
    await expect(assertItemStillReady({ ...production, underlay: { ...production.underlay, energy_direction: 'production' } })).resolves.toBeUndefined()
  })
})
