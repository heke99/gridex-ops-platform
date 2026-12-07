import { beforeEach, expect, it, vi } from 'vitest'
import { recordInvoiceDueDateAtSend } from '@/lib/billing/invoiceDueDateRecord'
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'

const port = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))

const input = { companyId: 'c1', invoiceId: 'i1', sendDate: '2026-12-04', paymentDays: 30, consumer: true }
beforeEach(() => port.rpc.mockReset())

it('maps the consumer-status mismatch to a per-invoice error with Swedish guidance', async () => {
  port.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'invoice_due_date_consumer_mismatch' } })
  const failure = await recordInvoiceDueDateAtSend(input).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(InvoiceProviderConfigError)
  expect(failure).toMatchObject({ code: 'invoice_due_date_consumer_mismatch',
    message: 'Kundtypen har ändrats sedan fakturan godkändes – förbered fakturan på nytt innan den skickas.' })
})

it.each([
  { code: '22023', message: 'invoice_due_date_company_mismatch' },
  { code: 'P0001', message: 'invoice_due_date_consumer_mismatch' },
  { code: 'PGRST000', message: 'unavailable' },
])('propagates other database errors unchanged ($code $message)', async (error) => {
  port.rpc.mockResolvedValue({ data: null, error })
  const failure = await recordInvoiceDueDateAtSend(input).catch((caught: unknown) => caught)
  expect(failure).toBe(error)
  expect(failure).not.toBeInstanceOf(InvoiceProviderConfigError)
})
