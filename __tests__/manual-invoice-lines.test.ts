// Manual invoice lines: priced together with the contract's own lines, and handled on the customer card.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  manual: [] as Row[], underlay: {} as Row, components: [] as Row[], persisted: null as Row | null, calls: [] as Array<{ name: string; args: Row }>,
  error: null as null | { code?: string; message: string }, answer: {} as Row,
  viewer: { userId: '', companyId: '', permissions: [] as string[] }, customers: new Set<string>(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = []
    const found = () => {
      if (table === 'billing_underlays') return [io.underlay]
      if (table === 'customers') return [...io.customers].filter(key => filters.every(([k, v]) => key.split('/')[k === 'id' ? 1 : 0] === v)).map(id => ({ id }))
      if (table === 'customer_contracts') return [{ id: 'contract', company_id: 'company', status: 'active', actual_start_date: '2026-01-01', fixed_price_ore_per_kwh: 100 }]
      return []
    }
    const query: Row = {}
    for (const name of ['select', 'in', 'order', 'gt', 'is', 'lte', 'limit']) query[name] = () => query
    query.eq = (key: string, value: unknown) => { filters.push([key, value]); return query }
    query.single = query.maybeSingle = async () => ({ data: found()[0] ?? null, error: null })
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: found(), error: null }).then(resolve)
    return query
  }
  return { supabaseService: { from, rpc: async (name: string, args: Row) => {
    io.calls.push({ name, args })
    if (name === 'gridex_manual_invoice_lines_for_pricing_v1') return { data: io.manual, error: null }
    if (name === 'gridex_read_billing_underlay_source_basis_v1') return { data: [{ id: 'underlay', qualified: false, correctionRequired: false, sourceBasisHash: null }], error: null }
    if (name === 'gridex_persist_pricing_run') { io.persisted = args.p_result as Row; return { data: 'run', error: null } }
    if (io.error) return { data: null, error: io.error }
    return { data: io.answer, error: null }
  } } }
})
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined }))
vi.mock('@/lib/pricing/priceSourceResolver', () => ({
  resolvePricingConfiguration: async () => ({ baseComponents: [{ sourceType: 'fixed', weightPercent: 100 }], priceComponents: io.components, vatRate: 0.25, warnings: [] }),
  resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 1 }),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (permissions: string[]) => {
    if (!permissions.every(p => io.viewer.permissions.includes(p))) throw new Error('Forbidden')
    return io.viewer
  },
  requireCompanyOperationalActionAccess: async () => io.viewer,
  requireAdminAccess: async () => io.viewer,
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: false, companyId: io.viewer.companyId }) }))

import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { withManualInvoiceLines } from '@/lib/pricing/manualInvoiceLines'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { createManualInvoiceLineAction, decideManualInvoiceLineAction, withdrawManualInvoiceLineAction } from '@/app/admin/customers/[id]/manual-invoice-line-actions'
import { CustomerManualInvoiceLinesView } from '@/components/admin/customers/CustomerManualInvoiceLinesCard'
import { manualLineAmount, type ManualInvoiceLine } from '@/lib/billing/manualInvoiceLines'

const uuid = (n: number) => `96500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), other = uuid(2), customer = uuid(3), clerk = uuid(4), contract = uuid(5), line = uuid(6)
const deduction = (amount: number, vatRate = 0.25, id = 'm1') => ({ id, kind: 'deduction', description: 'Goodwill', amountExVat: -amount, vatRate })
const fee = (amount: number, vatRate = 0.25) => ({ id: 'm2', kind: 'fee', description: 'Påminnelseavgift', amountExVat: amount, vatRate })
const price = (persist = false) => calculatePricingPreviewForUnderlay({ companyId: 'company', billingUnderlayId: 'underlay', persist })

beforeEach(() => {
  Object.assign(io, { manual: [], components: [], persisted: null, calls: [], error: null, answer: {}, customers: new Set([`${company}/${customer}`]) })
  io.underlay = { id: 'underlay', company_id: 'company', customer_id: 'customer', metering_point_id: 'point', contract_id: 'contract', underlay_year: 2026, underlay_month: 9,
    total_kwh: 100, price_area: 'SE3', pricing_snapshot: { contract_type: 'fixed', vat_rate: 0.25 } }
  io.viewer = { userId: clerk, companyId: company, permissions: ['billing_underlay.write', 'billing_adjustment.full_credit_decide'] }
})

describe('priced with the invoice', () => {
  it('counts in the net, the VAT of its own rate and the total, and is stored with the calculation', async () => {
    io.manual = [deduction(20), fee(60, 0)]
    const result = await price(true)
    expect(result).toMatchObject({ status: 'success', totalExVat: 140, vatAmount: 20, totalIncVat: 160 })
    expect((io.persisted!.lines as Row[]).slice(1)).toMatchObject([
      { line_type: 'manual_deduction', description: 'Goodwill', quantity: 1, unit: 'st', amount_ex_vat: -20, vat_rate: 0.25, vat_amount: -5, amount_inc_vat: -25, metadata: { manual_invoice_line_id: 'm1' } },
      { line_type: 'manual_fee', description: 'Påminnelseavgift', amount_ex_vat: 60, vat_rate: 0, vat_amount: 0, metadata: { manual_invoice_line_id: 'm2' } }])
    expect(io.persisted).toMatchObject({ rounding_policy: 'invoice_decimal_v1', total_ex_vat: 140, vat_amount: 20, total_inc_vat: 160 })
  })

  it('leaves the calculation unchanged without lines', async () => {
    const before = await price()
    expect(before).toMatchObject({ totalExVat: 100, totalIncVat: 125 })
    expect(before.lines).toHaveLength(1)
  })

  it('leaves out a deduction larger than the invoice, says so, and still takes the smaller one', async () => {
    io.manual = [deduction(101), deduction(100, 0.25, 'm3')]
    const result = await price()
    expect(result).toMatchObject({ status: 'success', totalExVat: 0, totalIncVat: 0 })
    expect(result.lines.map(row => row.metadata?.manual_invoice_line_id).filter(Boolean)).toEqual(['m3'])
    expect(result.warnings.join(' ')).toContain('större än fakturan och togs inte med. Den väntar på nästa faktura')
  })

  it.each([['a preliminary invoice', { payload: { estimate: { method: 'previous_year' } } }], ['a credit', { settlement_type: 'credit_invoice', energy_direction: 'consumption_correction', total_kwh: -5 }]])('waits on %s', async (_label, change) => {
    io.manual = [fee(60)]
    Object.assign(io.underlay, change)
    expect((await price()).lines.some(row => row.lineType.startsWith('manual_'))).toBe(false)
    expect(io.calls.filter(call => call.name.startsWith('gridex_manual'))).toEqual([])
  })

  it('never lets an invoice without energy become an invoice because of a manual line', async () => {
    io.manual = [fee(60)]
    io.underlay.total_kwh = 0
    expect(await price()).toMatchObject({ status: 'failed' })
  })

  it('never reduces the contract discount, keeps a 0 % line at 0 %, and adds no fee where fees are not allowed', async () => {
    const row = (amountExVat: number, vatRate: number, metadata: Row = {}) => ({ lineType: 'x', description: 'x', quantity: 1, unit: 'st', unitPriceExVat: amountExVat, amountExVat, vatRate, vatAmount: 0, amountIncVat: 0, sortOrder: 1, metadata })
    const result = finalizePricingPreview({ lines: [row(100, 0), row(-90, 0, { discount_line: true })], vatRate: 0 })
    io.manual = [deduction(20, 0), fee(5)]
    const call = (allowFees: boolean) => withManualInvoiceLines({ companyId: 'company', billingUnderlayId: 'underlay', result, allowFees })
    expect(await call(false)).toMatchObject({ totalExVat: 10, totalIncVat: 10, vatAmount: 0, lines: result.lines })
    expect((await call(true)).lines.map(item => [item.amountExVat, item.vatAmount])).toEqual([[100, 0], [-90, 0], [5, 1.25]])
  })

  it('explains in Swedish when a line changed between calculation and lock', async () => {
    io.error = { code: '40001', message: 'manual_invoice_line_changed_recalculate' }
    await expect(lockPricingPreview({ companyId: 'company', pricingRunId: 'run' })).rejects.toThrow('En manuell fakturarad ändrades medan fakturan bereddes')
  })
})

describe('on the customer card', () => {
  const idle = { status: 'idle' as const, message: '' }
  function form(values: Row = {}) {
    const data = new FormData()
    for (const [key, value] of Object.entries({ company_id: company, customer_id: customer, contract_id: contract, line_id: line, request_key: uuid(9), kind: 'fee', description: 'Påminnelseavgift',
      amount_ex_vat: '1 060,50', vat_rate: '0', reason: 'Sen betalning', fee_type: 'payment_reminder', support_reference: 'Punkt 7', ...values })) data.set(key, String(value))
    return data
  }
  const receipt = { lineId: line, status: 'pending', existing: false }

  it('sends the exact amount, the support and the signed-in person', async () => {
    io.answer = receipt
    expect(await createManualInvoiceLineAction(idle, form())).toEqual({ status: 'success', message: 'Raden är sparad och väntar på att en annan person attesterar den.' })
    expect(io.calls).toEqual([{ name: 'gridex_create_manual_invoice_line_v2', args: { p_company_id: company, p_customer_id: customer, p_contract_id: contract, p_actor_user_id: clerk, p_request_key: uuid(9), p_kind: 'fee',
      p_description: 'Påminnelseavgift', p_amount_ex_vat: '1060.50', p_vat_rate: '0', p_reason: 'Sen betalning', p_fee_type: 'payment_reminder', p_support_reference: 'Punkt 7' } }])
    io.calls = []
    await createManualInvoiceLineAction(idle, form({ kind: 'deduction' }))
    expect(io.calls[0].args.p_fee_type).toBeNull()
    expect(['0', '-5', '1,005', 'abc', ''].map(manualLineAmount)).toEqual([null, null, null, null, null])
  })

  it.each([['manual_invoice_line_support_required', 'kräver stöd i det signerade avtalet'], ['manual_invoice_line_invoice_fee_forbidden', 'Avgift för faktura, avi, porto eller betalsätt får aldrig tas ut'],
    ['manual_invoice_line_four_eyes_required', 'En annan person måste attestera'], ['unknown', 'Raden kunde inte sparas']])('says what is needed: %s', async (message, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.error = { message }
    const state = await createManualInvoiceLineAction(idle, form())
    expect(state).toMatchObject({ status: 'error', message: expect.stringContaining(text) })
    expect(state.message).not.toContain('manual_invoice')
  })

  it('stops another company, a foreign customer and a person without the right before the database', async () => {
    expect((await createManualInvoiceLineAction(idle, form({ company_id: other }))).status).toBe('error')
    expect((await withdrawManualInvoiceLineAction(idle, form({ customer_id: uuid(33) }))).message).toBe('Kunden hittades inte.')
    io.viewer.permissions = ['billing_underlay.write']
    expect((await decideManualInvoiceLineAction(idle, form({ decision: 'approved' }))).message).toContain('Du saknar behörighet')
    expect(io.calls).toEqual([])
  })

  it('says that the draft must be prepared again after a withdrawal', async () => {
    io.answer = { ...receipt, status: 'withdrawn', draftReopened: true }
    expect((await withdrawManualInvoiceLineAction(idle, form())).message).toBe('Raden är ångrad. Fakturautkastet är återkallat. Förbered fakturan igen under Fakturering.')
  })

  const stored: ManualInvoiceLine = { lineId: line, contractNumber: 'AV-1', kind: 'fee', feeType: 'payment_reminder', description: 'Påminnelseavgift', amountExVat: 60, vatRate: 0, reason: 'Sen betalning', supportKind: 'law',
    supportReference: '4 § lagen (1981:739)', status: 'pending', createdBy: clerk, createdByLabel: 'Anna', createdAt: '2026-12-20T10:00:00Z', decidedByLabel: null, decidedAt: null, decisionReason: null,
    withdrawalReason: null, invoiceNumber: null, draftAvailable: false, withdrawable: true }
  const view = (change: Partial<ManualInvoiceLine>, viewer: Row = {}) => renderToStaticMarkup(CustomerManualInvoiceLinesView({ target: { companyId: company, customerId: customer }, lines: [{ ...stored, ...change }],
    contracts: [{ id: contract, label: 'AV-1' }], requestKey: uuid(9), viewer: { userId: clerk, mayWrite: true, mayAttest: true, ...viewer } }))

  it('shows the attest buttons to another person only, and what a fee requires', () => {
    expect(view({})).toContain('En annan person måste attestera den.')
    expect(view({})).not.toContain('manual-line-decide')
    expect(view({}, { userId: uuid(8) })).toContain('manual-line-decide')
    expect(view({})).toMatch(/name="fee_type"[\s\S]*Inkassokrav \(högst 180 kr, enligt lag\)/)
    const reader = view({}, { mayWrite: false, mayAttest: false })
    expect(reader).toContain('Väntar på attest')
    expect(reader).not.toContain('<form')
  })

  it('offers withdrawal until the invoice is approved', () => {
    expect(view({ status: 'applied' })).toContain('Utkastet återkallas och fakturan måste förberedas igen.')
    const sent = view({ status: 'applied', withdrawable: false, invoiceNumber: 'F-1' })
    expect(sent).toContain('Med på faktura F-1')
    expect(sent).not.toContain('manual-line-withdraw')
    expect(view({ status: 'approved', draftAvailable: true })).toContain('manual-line-include')
  })
})
