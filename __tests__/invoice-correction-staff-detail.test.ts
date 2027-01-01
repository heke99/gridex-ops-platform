import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import InvoiceReviewDetail from '@/app/admin/billing/invoices/[id]/page'

const data = vi.hoisted(() => ({
  guard: vi.fn(),
  scope: vi.fn(),
  detail: vi.fn(),
  user: vi.fn(),
  access: vi.fn(),
  totals: vi.fn(),
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ isPlatformAdminContext: () => false }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: data.access }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: data.guard }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: data.scope }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: data.user } }) }))
vi.mock('@/lib/billing/invoiceReviewData', () => ({ getInvoiceReviewDetail: data.detail }))
vi.mock('@/lib/customer-portal/invoiceCreditTotals', () => ({ readInvoiceCreditTotals: data.totals }))
vi.mock('@/lib/billing/providers/registry', () => ({ isFileProvider: (provider: string) => ['file_export', 'nordfin'].includes(provider) }))

const id = (suffix: string) => '46e00105-0000-4000-8000-0000000000' + suffix
const company = id('01')
const actor = id('11')
const item = id('22')
const invoice = id('33')
const original = id('44')
const file = id('55')
const guard = { userId: actor, companyId: company, permissions: ['billing_underlay.read', 'billing_underlay.export'] }
function detail() {
  return {
    invoice: { id: invoice, company_id: company, billing_underlay_id: original, invoice_export_item_id: item,
      status: 'issued', issued_at: '2026-11-03T12:00:00Z', invoice_number: 'SYNTH-512',
      source_system: 'canonical_invoice_export', amount_inc_vat: 120 },
    item: { id: item, company_id: company, status: 'sent', billing_underlay_id: original, provider: 'file_export',
      period_start: '2026-10-01' },
    underlay: { id: original, company_id: company, total_kwh: 123 },
    lifecycleStage: 'file_created', exportStatus: { label: 'Fil skapad', needsAction: false },
    fileExport: { id: file, label: 'Fil skapad', needsAction: false },
    pricingLines: [], priceWarnings: [], pricingRun: {}, approval: { status: 'approved' }, contract: {}, customer: {},
  }
}
async function render() {
  return renderToStaticMarkup(await InvoiceReviewDetail({ params: Promise.resolve({ id: item }) }))
}
beforeEach(() => {
  vi.resetAllMocks()
  data.guard.mockResolvedValue(guard)
  data.scope.mockResolvedValue({ companyId: company })
  data.user.mockResolvedValue({ data: { user: { id: actor, email: 'synthetic@example.invalid' } } })
  data.access.mockResolvedValue(true)
  data.detail.mockResolvedValue(detail())
  data.totals.mockResolvedValue(null)
})

// r4456: PB.07, PF.17
it.each([[30, 'Delvis krediterad'], [0, 'Krediterad']])('shows a credited invoice with %s left as %s', async (remaining, label) => {
  const view = detail()
  data.detail.mockResolvedValue({ ...view, invoice: { ...view.invoice, status: 'credited', due_date: '2026-11-30' } })
  data.totals.mockResolvedValue(new Map([[invoice, { credited_amount: 120, remaining_amount: remaining }]]))
  const html = await render()
  expect(html).toContain('>' + label + '<')
  expect(html.includes('Kvar att betala')).toBe(remaining > 0)
  if (remaining > 0) { expect(html).toMatch(/30,00/); expect(html).toContain('Förfallodag 2026-11-30') }
  expect(data.totals).toHaveBeenCalledExactlyOnceWith(company, [invoice])
})

it('says that the credit could not be read', async () => {
  const view = detail()
  data.detail.mockResolvedValue({ ...view, invoice: { ...view.invoice, status: 'credited' } })
  const html = await render()
  expect(html).toContain('Krediterat belopp kunde inte läsas'); expect(html).not.toContain('>Krediterad<'); expect(html).not.toContain('Kvar att betala')
})

it('renders an on-demand read in the ordinary invoice detail for the exact stored invoice and original', async () => {
  const html = await render()
  expect(html).toContain('Rättelseunderlag')
  expect(html).toContain('Läs rättelseunderlag')
  expect(html).toContain('Granska den utfärdade fakturan')
  expect(data.guard).toHaveBeenCalledExactlyOnceWith('billing_underlay.read')
  expect(data.detail).toHaveBeenCalledExactlyOnceWith({ companyId: company, invoiceExportItemId: item })
  expect(data.access).toHaveBeenCalledExactlyOnceWith(['billing_underlay.export'], company)
  expect(html).not.toContain('<form')
})

it.each(['draft', 'credited', 'cancelled'])('keeps %s history visible without the preparation control', async status => {
  const view = detail()
  view.invoice.status = status
  data.detail.mockResolvedValue(view)
  const html = await render()
  expect(html).toContain('Prisberäkning')
  expect(html).not.toContain('Läs rättelseunderlag')
  expect(data.access).not.toHaveBeenCalled()
})

it('keeps read-only or stale authority away from preparation', async () => {
  data.guard.mockResolvedValueOnce({ ...guard, permissions: ['billing_underlay.read'] })
  expect(await render()).not.toContain('Läs rättelseunderlag')
  data.user.mockResolvedValueOnce({ data: { user: { id: id('77') } } })
  expect(await render()).not.toContain('Läs rättelseunderlag')
  expect(data.access).not.toHaveBeenCalled()
})

it('keeps the detail available when the export action is not operational', async () => {
  data.access.mockResolvedValueOnce(false)
  const html = await render()
  expect(html).toContain('Prisberäkning')
  expect(html).not.toContain('Läs rättelseunderlag')
})

it.each(['tenant', 'underlay', 'provider'])('withholds a %s-mismatched origin before preparing', async changed => {
  const view = detail()
  if (changed === 'tenant') view.invoice.company_id = id('99')
  if (changed === 'underlay') view.invoice.billing_underlay_id = id('88')
  if (changed === 'provider') view.item.provider = 'capway_aptic'
  data.detail.mockResolvedValue(view)
  expect(await render()).not.toContain('Läs rättelseunderlag')
  expect(data.access).not.toHaveBeenCalled()
})

it('preserves the ordinary price review if the new operational authority lookup fails', async () => {
  data.access.mockRejectedValueOnce(new Error('private fixture operator lookup error'))
  const html = await render()
  expect(html).toContain('Prisberäkning')
  expect(html).toContain('Behörigheten för rättelseunderlaget kunde inte kontrolleras.')
  expect(html).not.toContain('private fixture operator lookup error')
  expect(html).not.toContain('Läs rättelseunderlag')
})

// r4456: 15.4, NY.29
it.each([true, false])('shows a draft’s measured peaks and whether a comparison was possible (%s)', async noReference => {
  const view = detail()
  data.detail.mockResolvedValue({
    ...view, invoice: { ...view.invoice, status: 'draft' },
    underlay: { ...view.underlay, payload: { consumption_review: { maxHourKwh: '12.25', maxDayKwh: '90', noReference } } },
  })
  const html = await render()
  expect(html).toContain('Största timme')
  expect(html).toContain('12,25 kWh')
  expect(html).toContain('Största dygn')
  expect(html).toContain('90 kWh')
  expect(html.includes('Ingen uppgift att pröva rimlighet mot')).toBe(noReference)
})

// r4456: 25.23
it('visar varningen om manuell kontroll bara när en låst rad behöver den', async () => {
  expect(await render()).not.toContain('id="price-warning"')
  data.detail.mockResolvedValue({ ...detail(), priceWarnings: ['Kontrollera raden manuellt.'] })
  const html = await render()
  expect(html).toContain('id="price-warning"')
  expect(html).toContain('Kontrollera raden manuellt.')
})

const review = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/capwayReviewRetry', async original => ({
  ...await original<typeof import('@/lib/billing/capwayReviewRetry')>(), readCapwayReview: review,
}))
it.each(['capway_vat_review','capway_codes_review'])('erbjuder nytt försök för %s bara på ett behörigt, oskickat utkast', async task_type => {
  const view = detail()
  const draft = { ...view, fileExport: null, lifecycleStage:'approved',
    invoice:{ ...view.invoice, customer_id:original, status:'draft', issued_at:null, invoice_number:null },
    item:{ ...view.item, customer_id:original, status:'needs_review', provider:'capway_aptic', updated_at:'version', attempt_count:0, error_code:task_type },
  }
  data.detail.mockResolvedValue(draft)
  review.mockResolvedValue({ id:file, task_type })
  const html = await render()
  expect(html).toContain('>Försök igen<')
  expect(html).toContain('name="task" value="' + file + '"')
  expect(html).toContain('/admin/billing/integrations/capway')
  expect(review).toHaveBeenCalledExactlyOnceWith(company,draft.item,draft.invoice)
  data.access.mockResolvedValue(false)
  expect(await render()).not.toContain('>Försök igen<')
  data.access.mockResolvedValue(true)
  for (const change of [{company_id:id('02')},{provider_delivery_uncertain:true},{provider_invoice_id:'receipt'},{error_code:'other'}]) {
    data.detail.mockResolvedValue({...draft,item:{...draft.item,...change}})
    expect(await render()).not.toContain('>Försök igen<')
  }
  expect(review).toHaveBeenCalledTimes(1)
})
