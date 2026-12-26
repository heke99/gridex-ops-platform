import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import ConsolidatedInvoiceReview from '@/app/admin/billing/ConsolidatedInvoiceReview'

const port = vi.hoisted(() => ({ rpc: vi.fn(), scope: vi.fn() }))
const id = (suffix: number) => `46010526-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const companyId = id(1)
const otherCompanyId = id(2)
const customerId = id(3)
const invoiceId = id(4)
const billingMonth = '2026-10'
const reviewHash = '9'.repeat(64)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => ({ userId: id(20), companyId }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: port.scope }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/app/admin/billing/actions', () => ({
  approveConsolidatedInvoiceDraftAction: vi.fn(), issueConsolidatedInvoiceAction: vi.fn(), voidInvoiceFeeGroupDraftAction: vi.fn(),
}))
vi.mock('@/app/admin/billing/group-invoice-files/actions', () => ({ createConsolidatedInvoiceNeutralFileAction: vi.fn() }))

function issuedGroup() {
  return {
    companyId, customerId, invoiceId, billingMonth, reviewHash, invoiceNumber: 'SYNTH-G41', status: 'issued',
    currency: 'SEK', totalAmount: 800, canIssue: false, customerName: null,
    sources: [5, 6].map(n => ({
      underlayId: id(n), siteId: id(n + 2), facilityReference: `Anläggning ${n}`,
      priceArea: 'SE3', periodStart: '2026-10-01', periodEnd: '2026-10-31', quantityKwh: 31, totalAmount: 400,
    })),
  }
}

async function render(overrides: Partial<Parameters<typeof ConsolidatedInvoiceReview>[0]> = {}) {
  return renderToStaticMarkup(await ConsolidatedInvoiceReview({
    companyId, customerId, billingMonth, canApprove: true, canPrepareCorrection: true, ...overrides,
  }))
}

beforeEach(() => {
  vi.resetAllMocks()
  port.scope.mockResolvedValue({ companyId })
  port.rpc.mockResolvedValue({ data: [issuedGroup()], error: null })
})

it('serves only the listed issued group members in the Staff correction selector and performs no preparation call on render', async () => {
  const html = await render()
  expect(html).toContain('Anläggning för rättelseunderlag')
  expect(html).toMatch(new RegExp(`<option value="${id(5)}">Anläggning 5`))
  expect(html).toMatch(new RegExp(`<option value="${id(6)}">Anläggning 6`))
  expect(html).not.toContain(`option value="${id(7)}"`)
  expect(html).not.toContain('Läs rättelseunderlag')
  expect(html).toContain('Skapa neutral fakturafil')
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('gridex_list_consolidated_invoice_reviews_v1', {
    p_company_id: companyId, p_billing_month: billingMonth, p_customer_id: customerId, p_after_invoice_id: null,
  })
})

it.each(['sent', 'paid', 'overdue'])('supports the same stored %s original status as the preparation owner', async status => {
  port.rpc.mockResolvedValueOnce({ data: [{ ...issuedGroup(), status }], error: null })
  expect(await render()).toContain('Anläggning för rättelseunderlag')
})

it.each(['pending_review', 'approved', 'cancelled', 'credited', 'failed'])('does not prepare the %s group', async status => {
  port.rpc.mockResolvedValueOnce({ data: [{ ...issuedGroup(), status, invoiceNumber: null }], error: null })
  expect(await render()).not.toContain('Anläggning för rättelseunderlag')
})

it('leaves presentation available with no picker for an issued price-series or absent explicit action capability', async () => {
  port.rpc.mockResolvedValueOnce({ data: [{ ...issuedGroup(), reviewType: 'test_price_series' }], error: null })
  expect(await render()).not.toContain('Anläggning för rättelseunderlag')
  const readonly = await render({ canPrepareCorrection: false })
  expect(readonly).toContain('Fakturanummer SYNTH-G41')
  expect(readonly).not.toContain('Anläggning för rättelseunderlag')
})

it('preserves canonical selected company and rejects a foreign group rather than presenting members', async () => {
  port.scope.mockResolvedValueOnce({ companyId: otherCompanyId })
  expect(await render()).toContain('Samlingsfakturorna kunde inte läsas')
  expect(port.rpc).not.toHaveBeenCalled()
  port.rpc.mockResolvedValueOnce({ data: [{ ...issuedGroup(), companyId: otherCompanyId }], error: null })
  expect(await render()).not.toContain('Anläggning för rättelseunderlag')
})
