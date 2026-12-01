// OPS-1811B-27: the Nordfin renderer must never emit characters that XML 1.0 forbids.
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import type { InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'

// XML 1.0 Char production: #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF]
function forbiddenCodePoints(text: string): number[] {
  const bad: number[] = []
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number
    const ok = cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff)
    if (!ok) bad.push(cp)
  }
  return bad
}

function row(overrides: Partial<InvoiceFileRow>): InvoiceFileRow {
  return {
    invoice_export_item_id: '11111111-1111-1111-1111-111111111111', invoice_number: '1', customer_number: '2', customer_name: 'Kund',
    customer_type: 'private', identity_number: null, recipient: null, email: null, reference: null, street: 'Gatan 1', postal_code: '111 11',
    city: 'Stad', country: 'SE', billing_month: '2026-10', period_start: '2026-10-01', period_end: '2026-10-31', price_area: 'SE3', kwh: 1,
    amount_ex_vat: 1, vat_amount: 0.25, amount_inc_vat: 1.25, currency: 'SEK', invoice_date: '2026-11-01', due_date: '2026-11-21',
    lines: [{ description: 'Rad', quantity: 1, unit: 'st', unit_price_ex_vat: 1, amount_ex_vat: 1, amount_inc_vat: 1.25 }],
    ...overrides,
  } as InvoiceFileRow
}

describe('Nordfin XML 1.0 character filter', () => {
  it('drops U+FFFE, U+FFFF and lone surrogates but keeps valid astral characters', () => {
    const out = renderNordfinInvoiceXml([row({
      customer_name: 'A￾B￿C\uD800D\uDC00E\u0001F',
      city: 'Stad \u{1F600}',
      lines: [{ description: 'Rad\uDBFF', quantity: 1, unit: 'st', unit_price_ex_vat: 1, amount_ex_vat: 1, amount_inc_vat: 1.25 }],
    })])
    expect(forbiddenCodePoints(out)).toEqual([])
    expect(out).toContain('<Customername>ABCDEF</Customername>')
    expect(out).toContain('<City>Stad \u{1F600}</City>')
    expect(out).toContain('<Description>Rad</Description>')
  })

  it('keeps tab, newline and carriage return', () => {
    const out = renderNordfinInvoiceXml([row({ customer_name: 'A\tB\nC\rD' })])
    expect(out).toContain('<Customername>A\tB\nC\rD</Customername>')
  })
})
