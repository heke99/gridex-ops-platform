// scenario: DELIVERY01.03, DELIVERY01.05
// DELIVERY01.03: an approved paper choice is exported as PRINT without the
// stored e-mail, even when an e-mail is confirmed. DELIVERY01.05: a late change
// of the live customer name or number does not alter the approved snapshot in
// the created file row or Nordfin XML.
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { buildInvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'

const customerId = '5c3e0d01-0000-4000-8000-000000000002'
const identity = { version: 1, customer_id: customerId, name: 'Anna Godkänd', number: 'K-1001' }
const approvalMetadata = { approval: { status: 'approved', customer_identity: identity } }

function row(method: 'paper' | 'email', live: { name: string; customer_number: string }) {
  return buildInvoiceFileRow({
    item: { id: '5c3e0d01-0000-4000-8000-000000000010', customer_id: customerId, total_kwh: 100, amount_ex_vat: 80, vat_amount: 20, amount_inc_vat: 100, metadata: approvalMetadata },
    invoice: { customer_id: customerId, invoice_number: 'F-1', calculation_snapshot: { invoice_delivery_method: method }, metadata: approvalMetadata },
    customer: { id: customerId, customer_type: 'private', personal_number: '19900101-0000', ...live },
    underlay: { price_area: 'SE3' },
    lines: [],
    legacyItem: { invoice_address_snapshot: { recipient: 'Anna Godkänd', email: 'anna@example.invalid', street: 'Synttorget 1', postal_code: '11122', city: 'Stockholm', country: 'SE' } },
    billingMonth: '2026-11',
    now: new Date('2026-12-01T10:00:00Z'),
  })
}

it('DELIVERY01.03: paper with a confirmed e-mail is PRINT and carries no e-mail', () => {
  const paper = row('paper', { name: 'Anna Godkänd', customer_number: 'K-1001' })
  expect(paper).toMatchObject({ delivery_method: 'paper', email: null, street: 'Synttorget 1', country: 'SE' })
  const xml = renderNordfinInvoiceXml([paper])
  expect(xml).toContain('<Delivery>PRINT</Delivery>')
  expect(xml).not.toContain('anna@example.invalid')
  const email = renderNordfinInvoiceXml([row('email', { name: 'Anna Godkänd', customer_number: 'K-1001' })])
  expect(email).toContain('<Delivery>EMAIL</Delivery>')
})

it('DELIVERY01.05: a late live name and number change does not reach the approved file row', () => {
  const late = row('email', { name: 'Anna Ändrad', customer_number: 'K-9999' })
  expect(late).toMatchObject({ customer_name: 'Anna Godkänd', customer_number: 'K-1001' })
  const xml = renderNordfinInvoiceXml([late])
  expect(xml).toContain('Anna Godkänd')
  expect(xml).not.toContain('Anna Ändrad')
  expect(xml).not.toContain('K-9999')
})
