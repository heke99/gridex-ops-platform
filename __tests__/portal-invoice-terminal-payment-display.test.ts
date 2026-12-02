import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  status: 'issued',
  providerStatus: null as string | null,
  sourceSystem: 'file_export',
  reference: 'GRIDEX-SYNTHETIC-INVOICE',
  id: '00000000-0000-4000-8000-000000000082',
  total: 337.50,
  currency: 'SEK',
}))

// 'server-only' is a Next build alias, not an installed package: mock it like the other server-module tests.
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href }, children),
}))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('notFound') },
}))
vi.mock('@/lib/billing/readInvoiceEdielReview', () => ({
  readPortalInvoiceReviewMonths: async () => [],
}))
vi.mock('@/lib/customer-portal/portalInvoicePdf', () => ({
  resolvePortalInvoicePdfSource: async () => null,
}))
vi.mock('@/lib/customer-portal/consolidatedInvoiceDocument', () => ({
  readConsolidatedInvoiceDocument: async () => null,
  readPriceSeriesInvoiceDocument: async () => ({ kind: 'unavailable' }),
}))

function invoice() {
  return {
    id: fixture.id,
    status: fixture.status,
    metadata: { provider_status: fixture.providerStatus },
    invoice_number: '202611-82',
    invoice_reference: fixture.reference,
    partner_invoice_reference: fixture.reference,
    source_system: fixture.sourceSystem,
    currency: fixture.currency,
    period_start: '2026-10-01',
    period_end: '2026-10-31',
    due_date: '2026-11-30',
    issued_at: '2026-11-10',
    paid_at: fixture.status === 'paid' ? '2026-11-17' : null,
    total_kwh: 108,
    amount_ex_vat: 270,
    vat_amount: 67.5,
    amount_inc_vat: fixture.total,
  }
}

vi.mock('@/lib/customer-portal/invoiceHistory', () => ({
  listPortalInvoiceHistory: async () => ({ invoices: [invoice()], nextCursor: null, continued: false }),
}))

vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({
    companyId: '00000000-0000-4000-8000-000000000001',
    customerIds: ['00000000-0000-4000-8000-000000000002'],
    branding: { brandName: 'Syntetiskt elbolag' },
  }),
  getPortalOverviewData: async () => ({
    context: { customerIds: ['synthetic'], customers: [], branding: { brandName: 'Syntetiskt elbolag' } },
    invoices: [invoice()],
    sites: [],
    meteringPoints: [],
    consumptionMonths: [],
    customerStatus: { label: 'Aktiv', message: 'Syntetiskt kundkonto' },
    portalDisplayName: null,
  }),
  getPortalInvoiceDetail: async () => ({
    invoice: invoice(),
    lines: [{ id: 'synthetic-line', line_type: 'energy', description: 'Avläst förbrukning', amount_ex_vat: 270 }],
    documents: [],
    invoiceFileAvailability: null,
    providerStatus: fixture.providerStatus,
  }),
}))

vi.mock('@/app/portal/actions', () => ({ switchPortalAccountAction: async () => undefined }))

import CustomerPortalPage from '@/app/portal/page'
import PortalInvoicesPage from '@/app/portal/fakturor/page'
import PortalInvoiceDetailPage from '@/app/(portal-detail)/portal/fakturor/[id]/page'
import { formatDate, formatSek } from '@/lib/customer-portal/format'

async function renderInvoice(status: string, providerStatus: string | null = null) {
  fixture.status = status
  fixture.providerStatus = providerStatus
  const list = await PortalInvoicesPage()
  const detail = await PortalInvoiceDetailPage({ params: Promise.resolve({ id: fixture.id }) })
  return { list: renderToStaticMarkup(list), detail: renderToStaticMarkup(detail) }
}

afterEach(() => {
  fixture.currency = 'SEK'
  fixture.sourceSystem = 'file_export'
})

describe('customer portal payment display for historical invoices', () => {
  it.each([['credited', 'Krediterad'], ['cancelled', 'Makulerad']])(
    'shows historical amount for %s without a payment prompt on either page',
    async (status, label) => {
      const { list, detail } = await renderInvoice(status)
      for (const html of [list, detail]) {
        expect(html).toContain(label)
        expect(html).toContain(formatSek(fixture.total))
        expect(html).toContain(fixture.reference)
        expect.soft(html).not.toContain('Förfallodatum')
        expect.soft(html).not.toContain('Att betala')
      }
      expect(list).toContain(`/portal/fakturor/${fixture.id}`)
      expect(detail).toContain('Fakturabelopp')
      expect(detail).toContain('Avläst förbrukning')
    },
  )

  it('shows paid invoices as history and keeps both dates', async () => {
    const { list, detail } = await renderInvoice('paid')
    expect(list).toContain('Betald')
    expect(detail).toContain('Betald')
    expect(detail).toContain(formatSek(fixture.total))
    expect(detail).toContain(`Förfallodatum ${formatDate('2026-11-30')}`)
    expect(detail).toContain(formatDate('2026-11-17'))
    expect(detail).toContain('Fakturabelopp')
    expect(detail).not.toContain('Att betala')
  })

  it.each([
    { status: 'issued', providerStatus: null },
    { status: 'sent', providerStatus: null },
    { status: 'overdue', providerStatus: null },
    { status: 'issued', providerStatus: 'partially_credited' },
    { status: 'sent', providerStatus: 'pending' },
    { status: 'overdue', providerStatus: 'overdue' },
    { status: 'sent', providerStatus: 'unpaid' },
  ])('preserves payment display for $status with provider metadata $providerStatus', async ({ status, providerStatus }) => {
    const { list, detail } = await renderInvoice(status, providerStatus)
    expect(list).toContain('Förfallodatum')
    expect(detail).toContain('Förfallodatum')
    expect(detail).toContain('Att betala')
    expect(detail).toContain(formatSek(fixture.total))
  })
})

describe('OPS-1711-57 provider-settled invoices are not shown as amount due', () => {
  it.each([
    ['sent', 'partially_paid'], ['overdue', 'partially_paid'], ['overdue', 'paid'], ['sent', 'credited'], ['sent', 'cancelled'],
  ])('%s with provider status %s keeps the neutral label', async (status, providerStatus) => {
    const { detail } = await renderInvoice(status, providerStatus)
    expect(detail).not.toContain('Att betala')
    expect(detail).toContain('Fakturabelopp')
    expect(detail).toContain(formatSek(fixture.total))
  })
})

it('shows the stored currency in the dashboard, list, detail and ordinary line amounts', async () => {
  fixture.currency = 'EUR'
  const { list, detail } = await renderInvoice('credited')
  const dashboard = renderToStaticMarkup(await CustomerPortalPage({}))
  const euro = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'EUR' })
  expect.soft(dashboard.split(euro.format(fixture.total))).toHaveLength(3)
  for (const html of [list, detail]) {
    expect.soft(html).toContain(euro.format(fixture.total))
    expect.soft(html).not.toContain(formatSek(fixture.total))
  }
  expect.soft(detail).toContain(euro.format(270))
  expect(detail).not.toContain('Att betala')
})

it('identifies a TEST price-series invoice and its test due date on all customer invoice views', async () => {
  fixture.sourceSystem = 'invoice_price_series_test_v1'
  const { list, detail } = await renderInvoice('issued')
  const dashboard = renderToStaticMarkup(await CustomerPortalPage({}))
  const formattedDueDate = formatDate('2026-11-30')

  expect.soft(dashboard).toContain('Senaste testfaktura')
  for (const html of [dashboard, list, detail]) {
    expect.soft(html).toContain('Testfaktura 202611-82')
    expect.soft(html).toContain(`Förfallodatum (TEST) ${formattedDueDate}`)
    expect.soft(html).not.toContain(`Förfallodatum ${formattedDueDate}`)
    expect.soft(html).toContain(formatSek(fixture.total))
  }
  expect(dashboard).toContain(`/portal/fakturor/${fixture.id}`)
  expect(list).toContain(`/portal/fakturor/${fixture.id}`)
  expect(detail).toContain('Fakturabelopp (TEST)')
  expect(detail).not.toContain('Att betala')
})
