// OPS-1711-57 (PR #1170): "Att betala" only when an issued, unpaid invoice has a positive total.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  status: 'issued', amount: 950 as number | null, paidAt: null as string | null, providerStatus: null as string | null,
  credited: 0 as number | null, remaining: 950 as number | null,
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
      credited_amount: fixture.credited, remaining_amount: fixture.remaining,
    },
    lines: [], documents: [], invoiceFileAvailability: null, providerStatus: fixture.providerStatus,
  }),
}))

import InvoicePage from '@/app/(portal-detail)/portal/fakturor/[id]/page'

async function render(status: string, amount: number | null = 950, paidAt: string | null = null, providerStatus: string | null = null) {
  Object.assign(fixture, { status, amount, paidAt, providerStatus, credited: 0, remaining: amount })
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
  it('shows a disputed invoice as disputed, not as overdue or due for payment (PROD-121)', async () => {
    const html = await render('overdue', 950, null, 'disputed')
    expect(html).toContain('Bestridd')
    expect(html).not.toContain('Förfallen')
    expect(html).not.toContain('>Att betala<')
    // En avslutad faktura visas som avslutad.
    expect(await render('credited', 950, null, 'disputed')).not.toContain('Bestridd')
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

// finding: BILLNEG01.04 — one line with credited and remaining amount on a credited invoice.
describe('portal invoice credit line', () => {
  async function renderCredited(credited: number | null, remaining: number | null, status = 'sent') {
    Object.assign(fixture, { status, amount: 950, paidAt: null, providerStatus: null, credited, remaining })
    return renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: 'test-invoice' }) }))
  }
  it('shows credited and remaining amount after a partial credit', async () => {
    const html = await renderCredited(200, 750)
    expect(html).toMatch(/data-testid="invoice-credit-line"[^>]*>Krediterat: 200,00\s*kr · Kvar att betala: 750,00\s*kr</)
  })
  it('shows remaining 0 after a full credit', async () => {
    expect(await renderCredited(950, 0, 'credited')).toMatch(/Krediterat: 950,00\s*kr · Kvar att betala: 0,00\s*kr/)
  })
  it.each([[0, 950], [null, null]])('shows no credit line when credited_amount is %s', async (credited, remaining) => {
    expect(await renderCredited(credited, remaining)).not.toContain('Krediterat:')
  })

  it('shows the remaining amount as amount due after a partial credit (BILLNEG01.04)', async () => {
    Object.assign(fixture, { status: 'sent', amount: 1250, paidAt: null, providerStatus: null, credited: 500, remaining: 750 })
    const html = renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: 'test-invoice' }) }))
    expect(html).toContain('>Att betala<')
    expect(html).toMatch(/text-3xl font-bold text-slate-950">750,00\u00a0kr</)
  })
  it('keeps the neutral label when a credit leaves nothing to pay', async () => {
    Object.assign(fixture, { status: 'sent', amount: 1250, paidAt: null, providerStatus: null, credited: 1250, remaining: 0 })
    const html = renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: 'test-invoice' }) }))
    expect(html).not.toContain('>Att betala<')
    expect(html).toContain('>Fakturabelopp<')
  })
})
