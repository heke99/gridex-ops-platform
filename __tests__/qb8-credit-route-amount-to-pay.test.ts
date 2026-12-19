// finding: QB8-3, owner decision 2026-12-19 (crediting instead of cancelling)
// The route that creates single-invoice credit notes reads the invoice's stored amount to pay within the
// admin's operational company and refuses, before the database call, a credit that certainly exceeds
// what the customer was charged. The database cap's own refusal is mapped to the same 409.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  access: vi.fn(), company: vi.fn(), rpc: vi.fn(),
  invoices: [] as Row[], reads: [] as Array<{ table: string; columns: string; filters: Array<[string, string]> }>,
}))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access, requireAdminOperationalCompany: io.company }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: (table: string) => ({
      select: (columns: string) => {
        const read = { table, columns, filters: [] as Array<[string, string]> }
        io.reads.push(read)
        const chain = {
          eq: (column: string, value: string) => { read.filters.push([column, value]); return chain },
          maybeSingle: async () => ({
            data: io.invoices.find(row => read.filters.every(([column, value]) => row[column] === value)) ?? null, error: null,
          }),
        }
        return chain
      },
    }),
  },
}))

import { POST } from '@/app/api/internal/invoices/[id]/credit/route'
import { singleCreditExceedsAmountToPay, singleCreditMaxCreditable } from '@/lib/billing/invoiceCreditDeduction'

const companyA = '38100000-0000-4000-8000-00000000000a'
const companyB = '38100000-0000-4000-8000-00000000000b'
const invoiceId = '38100000-0000-4000-8000-000000000001'
const actorId = '38100000-0000-4000-8000-000000000003'
const lineId = '38100000-0000-4000-8000-000000000004'

beforeEach(() => {
  vi.resetAllMocks()
  io.reads = []
  io.access.mockResolvedValue({ guard: { userId: actorId } })
  io.company.mockResolvedValue(companyA)
  // 50 kr is already credited on company A's invoice: at most 250 kr more may be credited.
  io.rpc.mockImplementation(async (name: string, args: Row) => name === 'gridex_invoice_credit_totals_v2'
    ? { data: (args.p_invoice_ids as string[]).map(invoice => ({ invoice_id: invoice, credited_amount_inc_vat: '50.00',
      remaining_amount_inc_vat: '450.00', credit_deducted_inc_vat: '200.00', amount_to_pay_inc_vat: '300.00', deducted_credit_notes: [] })),
    error: null }
    : { data: null, error: { code: '23514', message: 'single_invoice_credit_exceeds_amount_to_pay', details: '250.00' } })
  // The same invoice id exists in both companies: only company A's row has a deduction (300 of 500 to pay).
  io.invoices = [
    { id: invoiceId, company_id: companyA, amount_inc_vat: '500.00', amount_to_pay_inc_vat: '300.00' },
    { id: invoiceId, company_id: companyB, amount_inc_vat: '500.00', amount_to_pay_inc_vat: null },
  ]
})

const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/\u00a0|\u202f/g, ' '))
function submit(json: Row) {
  return POST(new NextRequest(`http://localhost/api/internal/invoices/${invoiceId}/credit?mode=single_invoice_credit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json),
  }), { params: Promise.resolve({ id: invoiceId }) })
}

describe('QB8-3 kredit i rutten: aldrig mer än kunden debiterades', () => {
  it('nekar en beloppskredit över det som högst kan krediteras, med beloppet i meddelandet, utan att utfärda', async () => {
    const response = await submit({ idempotency_key: 'qb8-route-0001', reason: 'Fel pris',
      lines: [{ line_id: lineId, amount_ex_vat: '250.01' }] })
    expect(response.status).toBe(409)
    expect(plain(await response.json())).toEqual({ code: 'single_credit_exceeds_amount_to_pay', max_creditable_inc_vat: '250.00',
      error: 'Krediten överstiger beloppet kunden debiterades på fakturan efter avdragna kreditnotor. Högst 250,00 kr kan krediteras.' })
    expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['gridex_invoice_credit_totals_v2'])
    expect(io.rpc.mock.calls[0][1]).toEqual({ p_company_id: companyA, p_invoice_ids: [invoiceId] })
    // Läsningen är bunden till den operativa tenantens bolag.
    expect(io.reads).toEqual([{ table: 'customer_invoices', columns: 'id,amount_inc_vat,amount_to_pay_inc_vat',
      filters: [['company_id', companyA], ['id', invoiceId]] }])
  })

  it('låter databasen avgöra en helkredit och använder databasens högsta belopp i meddelandet', async () => {
    const response = await submit({ idempotency_key: 'qb8-route-0002', reason: 'Fel kund' })
    expect(response.status).toBe(409)
    expect(plain(await response.json())).toMatchObject({ code: 'single_credit_exceeds_amount_to_pay', max_creditable_inc_vat: '250.00',
      error: expect.stringContaining('Högst 250,00 kr kan krediteras.') })
    expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['gridex_invoice_credit_totals_v2', 'gridex_issue_single_invoice_credit_v1'])
    expect(io.rpc.mock.calls[1][1]).toMatchObject({ p_company_id: companyA, p_lines: [] })
  })

  it('säger att inget mer kan krediteras när beloppet att betala redan är krediterat', async () => {
    io.invoices[0] = { ...io.invoices[0], amount_to_pay_inc_vat: '50.00' }
    const response = await submit({ idempotency_key: 'qb8-route-0004', reason: 'Fel kund' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ max_creditable_inc_vat: '0.00',
      error: 'Krediten överstiger beloppet kunden debiterades på fakturan efter avdragna kreditnotor. Inget mer kan krediteras på fakturan.' })
    expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['gridex_invoice_credit_totals_v2'])
  })

  it('bolag B:s faktura utan avdrag prövas mot sitt eget belopp och når databasen', async () => {
    io.company.mockResolvedValue(companyB)
    const response = await submit({ idempotency_key: 'qb8-route-0003', reason: 'Fel pris',
      lines: [{ line_id: lineId, amount_ex_vat: '400' }] })
    expect(response.status).toBe(409)
    expect(io.reads[0].filters).toEqual([['company_id', companyB], ['id', invoiceId]])
    // Ingen avdragen kredit: ingen kreditläsning, databasen avgör.
    expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['gridex_issue_single_invoice_credit_v1'])
    expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: companyB })
  })

  it('beslutar bara de fall som säkert överstiger beloppet att betala', () => {
    const deducted = { amount_inc_vat: 500, amount_to_pay_inc_vat: '300.00' }
    expect(singleCreditExceedsAmountToPay(deducted, [{ amount_ex_vat: '300.01' }])).toBe(true)
    expect(singleCreditExceedsAmountToPay(deducted, [{ amount_ex_vat: '150' }, { amount_ex_vat: '150.01' }])).toBe(true)
    expect(singleCreditExceedsAmountToPay(deducted, [{ amount_ex_vat: '300' }])).toBe(false)
    // Hela rader och helkredit avgörs av databasen.
    expect(singleCreditExceedsAmountToPay(deducted, [{}])).toBe(false)
    expect(singleCreditExceedsAmountToPay(deducted, undefined)).toBe(false)
    // Inget att betala: inget att kreditera.
    expect(singleCreditExceedsAmountToPay({ amount_inc_vat: 500, amount_to_pay_inc_vat: '0.00' }, undefined)).toBe(true)
    // Utan avdrag eller utan faktura i bolaget: databasen avgör (och svarar 404 för en okänd faktura).
    expect(singleCreditExceedsAmountToPay({ amount_inc_vat: 500, amount_to_pay_inc_vat: null }, [{ amount_ex_vat: '9999' }])).toBe(false)
    expect(singleCreditExceedsAmountToPay(null, [{ amount_ex_vat: '9999' }])).toBe(false)
    // Redan krediterat räknas av när det är känt.
    expect(singleCreditExceedsAmountToPay({ ...deducted, credited_amount_inc_vat: 100 }, [{ amount_ex_vat: '200.01' }])).toBe(true)
    expect(singleCreditMaxCreditable({ ...deducted, credited_amount_inc_vat: 100 })).toBe(200)
    expect(singleCreditMaxCreditable({ ...deducted, credited_amount_inc_vat: 400 })).toBe(0)
    expect(singleCreditMaxCreditable(deducted)).toBeNull()
    expect(singleCreditMaxCreditable({ amount_inc_vat: 500, amount_to_pay_inc_vat: null })).toBeNull()
  })
})
