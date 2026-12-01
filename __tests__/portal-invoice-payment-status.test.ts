// OPS-1711-57 (PR #1170): "Att betala" only when an issued, unpaid invoice has a positive total.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  status: 'issued', amount: 950 as number | null, paidAt: null as string | null, providerStatus: null as string | null,
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href }, children),
}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound') } }))
vi.mock('@/lib/customer-portal/portalInvoicePdf', () => ({ resolvePortalInvoicePdfSource: async () => null }))
vi.mock('@/lib/customer-portal/consolidatedInvoiceDocument', () => ({
  readConsolidatedInvoiceDocument: async () => null,
  readPriceSeriesInvoiceDocument: async () => ({ kind: 'unavailable' }),
}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'test-company' }),
  getPortalInvoiceDetail: async () => ({
    invoice: {
      id: 'test-invoice', invoice_number: 'F-123', status: fixture.status, currency: 'SEK',
      source_system: 'file_export', amount_inc_vat: fixture.amount, amount_ex_vat: 760,
      vat_amount: 190, issued_at: '2026-11-01', paid_at: fixture.paidAt,
    },
    lines: [], documents: [], invoiceFileAvailability: null, providerStatus: fixture.providerStatus,
  }),
}))

import InvoicePage from '@/app/(invoice-detail)/portal/fakturor/[id]/page'

async function render(status: string, amount: number | null = 950, paidAt: string | null = null, providerStatus: string | null = null) {
  Object.assign(fixture, { status, amount, paidAt, providerStatus })
  return renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: 'test-invoice' }) }))
}

describe('OPS-1711-57 portal invoice payment label', () => {
  it.each(['issued', 'sent', 'overdue'])('shows amount due for an unpaid %s invoice', async (status) => {
    expect(await render(status)).toContain('>Att betala<')
  })
  it.each(['sent', 'overdue', 'issued'])('keeps the neutral label for %s when the provider reports partial payment', async (status) => {
    const html = await render(status, 950, null, 'partially_paid')
    expect(html).not.toContain('>Att betala<')
    expect(html).toContain('>Fakturabelopp<')
  })
  it.each(['paid', 'credited', 'cancelled'])('keeps the neutral label for provider status %s', async (providerStatus) => {
    expect(await render('overdue', 950, null, providerStatus)).not.toContain('>Att betala<')
  })
  it.each(['paid', 'credited', 'cancelled'])('shows neutral label for %s', async (status) => {
    const html = await render(status)
    expect(html).not.toContain('>Att betala<')
    expect(html).toContain('>Fakturabelopp<')
  })
  it.each([null, 0, -950, NaN])('neutral for issued with amount %s', async (amount) => {
    const html = await render('issued', amount)
    expect(html).not.toContain('>Att betala<')
  })
  it('neutral for issued with recorded payment', async () => {
    expect(await render('issued', 950, '2026-11-08')).not.toContain('>Att betala<')
  })
})
