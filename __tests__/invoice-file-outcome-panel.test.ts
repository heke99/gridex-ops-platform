import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/app/admin/billing/invoice-files/outcome-actions', () => ({ invoiceFileOutcomeAction: vi.fn() }))
import InvoiceFileOutcomePanel from '@/app/admin/billing/invoice-files/InvoiceFileOutcome'

const base = { fileId: '89100000-0000-4000-8000-000000000001', provider: 'nordfin', outcome: null, canDecide: true, createdOn: '2027-03-01', today: '2027-03-03' }
const show = (over: Partial<Parameters<typeof InvoiceFileOutcomePanel>[0]> = {}) => renderToStaticMarkup(React.createElement(InvoiceFileOutcomePanel, { ...base, ...over }))
const answered = { occurredOn: '2027-03-02', reason: null, issued: 0, released: 0, shortNotice: 0 }

it('asks staff to confirm that the file was sent, or that it was refused', () => {
  const html = show()
  expect(html).toContain('Filen är skickad till Nordfin')
  expect(html).toContain('Nordfin avvisade filen')
  expect(html).toMatch(/type="date"[^>]*min="2027-03-01"[^>]*max="2027-03-03"/)
  expect(show({ provider: 'file_export' })).toContain('Filen är skickad till fakturaleverantören')
})

it('gives no button without the permission, or when the file already has its answer', () => {
  for (const html of [show({ canDecide: false }), show({ outcome: { ...answered, outcome: 'delivered', issued: 2 } }), show({ outcome: { ...answered, outcome: 'rejected', released: 1, reason: 'Fel format' } })]) expect(html).not.toContain('<button')
  expect(show({ outcome: { ...answered, outcome: 'delivered', issued: 2 } })).toContain('Skickad till Nordfin 2027-03-02. 2 fakturor utfärdades.')
  expect(show({ outcome: { ...answered, outcome: 'rejected', released: 1, reason: 'Fel format' } })).toContain('1 faktura kan läggas i en ny fil')
})
