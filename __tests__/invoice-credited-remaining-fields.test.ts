// finding: BILLNEG01.04 (credited_amount / remaining_amount i kundportal och kund-API)
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: { p_company_id: string; p_invoice_ids: string[] } }>,
  result: { data: [] as unknown[] | null, error: null as { code?: string; message?: string } | null },
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: { p_company_id: string; p_invoice_ids: string[] }) => {
      io.calls.push({ name, args })
      return io.result
    },
  },
}))

import { readInvoiceCreditTotals, withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { publicPortalInvoice } from '@/lib/customer-portal/publicDto'
import { portalInvoiceCreditLine } from '@/lib/customer-portal/format'

const company = '50000000-0000-4000-8000-000000000001'
const invoiceA = '50000000-0000-4000-8000-00000000000a'
const invoiceB = '50000000-0000-4000-8000-00000000000b'

beforeEach(() => {
  io.calls = []
  io.result = { data: [], error: null }
})

describe('withInvoiceCreditTotals', () => {
  it('reads all rows of a page in one call bound to the given company', async () => {
    io.result.data = [
      { invoice_id: invoiceA, credited_amount_inc_vat: '0.00', remaining_amount_inc_vat: '375.00' },
      { invoice_id: invoiceB, credited_amount_inc_vat: '125.00', remaining_amount_inc_vat: '250.00' },
    ]
    const rows = await withInvoiceCreditTotals(company, [
      { id: invoiceA, amount_inc_vat: 375 }, { id: invoiceB, amount_inc_vat: 375 }, { id: invoiceA, amount_inc_vat: 375 },
    ])
    // QB6-4: the v2 read function returns the same totals (plus deductions) in one call.
    // And one more for which invoice replaces which.
    expect(io.calls).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_invoice_rebill_links_v1'].map(name => ({ name, args: { p_company_id: company, p_invoice_ids: [invoiceA, invoiceB] } })))
    // QB8-1: the credit note against invoice B does not reduce what B asks the customer to pay.
    expect(rows.map(({ credited_amount, remaining_amount }) => ({ credited_amount, remaining_amount }))).toEqual([
      { credited_amount: 0, remaining_amount: 375 },
      { credited_amount: 125, remaining_amount: 375 },
      { credited_amount: 0, remaining_amount: 375 },
    ])
  })

  it('makes no call for an empty page', async () => {
    expect(await withInvoiceCreditTotals(company, [])).toEqual([])
    expect(io.calls).toEqual([])
  })

  it('gives null (not 0) for an invoice the function did not return, e.g. another company', async () => {
    io.result.data = [{ invoice_id: invoiceA, credited_amount_inc_vat: 0, remaining_amount_inc_vat: 10 }]
    const [, foreign] = await withInvoiceCreditTotals(company, [{ id: invoiceA }, { id: invoiceB }])
    expect(foreign).toMatchObject({ credited_amount: null, remaining_amount: null })
  })

  it('gives null while the function is not deployed and rethrows other errors', async () => {
    io.result = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
    expect(await readInvoiceCreditTotals(company, [invoiceA])).toBeNull()
    expect(await withInvoiceCreditTotals(company, [{ id: invoiceA }])).toEqual([{ id: invoiceA, credited_amount: null, remaining_amount: null }])
    io.result = { data: null, error: { code: '42501', message: 'permission denied' } }
    await expect(readInvoiceCreditTotals(company, [invoiceA])).rejects.toMatchObject({ code: '42501' })
  })
})

describe('publicPortalInvoice credit fields', () => {
  it('adds credited_amount and remaining_amount without changing existing fields', () => {
    const base = { id: invoiceA, invoice_reference: 'ref-a', amount_ex_vat: 300, vat_amount: 75, amount_inc_vat: 375, currency: 'SEK', status: 'sent' }
    const without = publicPortalInvoice(company, base)
    const credited = publicPortalInvoice(company, { ...base, credited_amount: 125, remaining_amount: 250 })
    expect(credited).toMatchObject({ amount_inc_vat: 375, status: 'sent', credited_amount: 125, remaining_amount: 250 })
    const { credited_amount, remaining_amount, ...rest } = credited
    expect({ credited_amount, remaining_amount }).toEqual({ credited_amount: 125, remaining_amount: 250 })
    expect(rest).toEqual(Object.fromEntries(Object.entries(without).filter(([key]) => !['credited_amount', 'remaining_amount'].includes(key))))
  })
})

describe('portalInvoiceCreditLine', () => {
  // QB8-1: the credit is never shown on the invoice it was issued against, only where it is deducted.
  it('is shown only where credit notes were deducted', () => {
    expect(portalInvoiceCreditLine({ currency: 'SEK' })).toBeNull()
    expect(portalInvoiceCreditLine({ credit_deducted_amount: null, amount_to_pay: null, currency: 'SEK' })).toBeNull()
    const line = portalInvoiceCreditLine({ credit_deducted_amount: 125, amount_to_pay: 250, currency: 'SEK' })
    expect(line?.replace(/\u00a0|\u202f/g, ' ')).toBe('Avdragna kreditnotor: 125,00 kr · Att betala: 250,00 kr')
    expect(line).not.toMatch(/Krediterat|Kvar att betala/)
  })
})
