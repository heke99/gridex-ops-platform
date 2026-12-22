// OPS-1711-57 (PR #1170): "Att betala" only when an issued, unpaid invoice has a positive total.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  status: 'issued', amount: 950 as number | null, paidAt: null as string | null, providerStatus: null as string | null,
  credited: 0 as number | null, remaining: 950 as number | null,
  deducted: undefined as number | undefined, toPay: undefined as number | undefined,
  registered: null as null | { paid: number; toPay: number } | 'unavailable',
  notes: [] as Array<{ creditNumber: string; originalInvoiceNumber: string; amountIncVat: number; released: boolean }>,
}))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href }, children),
}))
vi.mock('@/lib/billing/invoicePayments', () => ({ readInvoicePayments: async () => {
  if (fixture.registered === 'unavailable') throw new Error('synthetic failure')
  return new Map(fixture.registered ? [['test-invoice', fixture.registered]] : [])
} }))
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
      credit_deducted_amount: fixture.deducted, amount_to_pay: fixture.toPay, deducted_credit_notes: fixture.notes,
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
  it('asks only for what is left when staff have registered part of the payment', async () => {
    const page = async (registered: typeof fixture.registered) => {
      fixture.registered = registered
      try { return (await render('sent')).replace(/[\u00a0\u202f]/g, ' ') } finally { fixture.registered = null }
    }
    const html = await page({ paid: 300, toPay: 950 })
    expect(html).toMatch(/>Att betala<[\s\S]*650,00 kr/)
    expect(html).toMatch(/Betalt hittills[\s\S]*300,00 kr/)
    expect(await page({ paid: 0, toPay: 950 })).not.toContain('Betalt hittills')
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect(await page('unavailable')).toMatch(/>Att betala<[\s\S]*950,00 kr/)
  })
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

// finding: BILLNEG01.04 — one line with credited and remaining amount on a credited invoice.
describe('portal invoice credit line', () => {
  async function renderCredited(credited: number | null, remaining: number | null, status = 'sent',
    deduction: { deducted?: number; toPay?: number } = {}) {
    Object.assign(fixture, { status, amount: 950, paidAt: null, providerStatus: null, credited, remaining,
      deducted: deduction.deducted, toPay: deduction.toPay })
    return renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: 'test-invoice' }) }))
  }
  // QB8-1 (owner decision 2026-12-19): a credit note never reduces, nor is shown on, the invoice it was issued
  // against; the read model keeps remaining_amount at the invoice's own amount to pay.
  it('shows no credit line and the full amount to pay on a partly credited original', async () => {
    const html = await renderCredited(200, 950)
    expect(html).not.toContain('invoice-deduction-summary')
    expect(html).not.toMatch(/Krediterat|Kvar att betala/)
    expect(html).toContain('>Att betala<')
    expect(html).toMatch(/text-3xl font-bold text-slate-950">950,00\u00a0kr</)
  })
  it('shows the deducted credit notes and amount to pay on the invoice where they were deducted', async () => {
    fixture.notes = [{ creditNumber: 'KR-000001', originalInvoiceNumber: 'F-1001', amountIncVat: 200, released: false }]
    const html = await renderCredited(0, 750, 'sent', { deducted: 200, toPay: 750 })
    fixture.notes = []
    expect(html).toMatch(/data-testid="invoice-deduction-summary"/)
    expect(html).toMatch(/Avdrag kreditnota KR-000001 \(faktura F-1001\): −200,00\s*kr/)
    expect(html).toMatch(/<div>Avdragna kreditnotor: 200,00\s*kr · Att betala: 750,00\s*kr<\/div>/)
    // The headline is the amount to pay; the summary keeps the invoice's own total.
    expect(html).toContain('>Att betala<')
    expect(html).toMatch(/text-3xl font-bold text-slate-950">750,00\u00a0kr</)
    expect(html).toMatch(/Totalt<\/span><strong>950,00\u00a0kr</)
  })
  it('keeps the neutral label and the total when deductions leave nothing to pay', async () => {
    const html = await renderCredited(0, 0, 'sent', { deducted: 950, toPay: 0 })
    expect(html).not.toContain('>Att betala<')
    expect(html).toContain('>Fakturabelopp<')
    expect(html).toMatch(/text-3xl font-bold text-slate-950">950,00\u00a0kr</)
    expect(html).toMatch(/Avdragna kreditnotor: 950,00\s*kr · Att betala: 0,00\s*kr/)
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
