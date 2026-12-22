// Omfakturering: "Fakturera om" for staff, and the link between the credited and the new invoice on every read surface.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ admin: vi.fn(), company: vi.fn(), scope: vi.fn(), invoice: vi.fn(), underlay: vi.fn(), rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: m.admin, requireCompanyOperationalActionAccess: m.company }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: vi.fn() }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: m.scope }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: m.rpc } }))
vi.mock('@/lib/billing/invoiceRebill', () => ({ INVOICE_REBILL_PERMISSION: 'billing_adjustment.full_credit_decide', InvoiceRebillError: class extends Error {}, rebillCreditedInvoice: m.invoice, recalculateUninvoicedUnderlay: m.underlay }))
import { rebillAction } from '@/app/admin/billing/rebill-actions'
import InvoiceCreditFlowPanel from '@/app/admin/billing/invoices/[id]/InvoiceCreditFlowPanel'
import { CustomerInvoicesView } from '@/components/admin/customers/CustomerInvoicesCard'
import { InvoiceRebillError } from '@/lib/billing/invoiceRebill'
import type { InvoiceCreditFlow } from '@/lib/billing/invoiceCreditFlow'
import type { CustomerInvoiceListRow } from '@/lib/billing/customerInvoiceList'
import { withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { publicPortalInvoice } from '@/lib/customer-portal/publicDto'

const id = (n: number) => `99910000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, staff, old, next, basis, key] = [1, 2, 3, 4, 5, 6].map(id)
const RIGHT = ['billing_adjustment.full_credit_decide']
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries({ request_key: key, reason: 'Fel pris.', ...values })) data.set(name, value); return data }
const act = (values: Record<string, string>) => rebillAction({ status: 'idle', message: '', underlays: [] }, form(values))
const replacedBy = [{ underlayId: basis, month: '2026-12', invoiceId: next, invoiceNumber: 'F-2', status: 'sent' }]
const link = { replaces: null, replacedBy, rebilled: { at: '2026-12-22T10:00:00Z', reason: 'Fel pris.' } }

beforeEach(() => {
  vi.resetAllMocks()
  m.scope.mockResolvedValue({ companyId: A })
  m.company.mockResolvedValue({ userId: staff })
  m.invoice.mockResolvedValue({ existing: false, underlays: [{ underlayId: basis, originalUnderlayId: id(9), month: '2026-12', totalKwh: 1 }] })
})

describe('the action', () => {
  it('needs the credit decision right in the selected company and passes the actor, reason and one key', async () => {
    expect(await act({ invoice_id: old })).toMatchObject({ status: 'success', underlays: [{ underlayId: basis, month: '2026-12' }] })
    expect(m.admin).toHaveBeenCalledWith(RIGHT)
    expect(m.company).toHaveBeenCalledWith(A, RIGHT)
    expect(m.invoice).toHaveBeenCalledWith({ companyId: A, actorUserId: staff, invoiceId: old, requestKey: `rebill-${key}`, reason: 'Fel pris.' })
    m.company.mockRejectedValue(new Error('Forbidden'))
    expect(await act({ invoice_id: old })).toMatchObject({ status: 'error', message: expect.stringContaining('saknar behörighet') })
    expect(m.invoice).toHaveBeenCalledTimes(1)
  })
  it('refuses a request without exactly one target, and shows a refusal but never a technical error', async () => {
    for (const values of [{}, { invoice_id: old, underlay_id: basis }, { invoice_id: 'x' }, { invoice_id: old, request_key: '' }]) expect((await act(values as Record<string, string>)).status).toBe('error')
    expect(m.admin).not.toHaveBeenCalled()
    m.underlay.mockRejectedValueOnce(new InvoiceRebillError('Underlaget är redan ersatt.'))
    expect(await act({ underlay_id: basis })).toMatchObject({ status: 'error', message: 'Underlaget är redan ersatt.' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.underlay.mockRejectedValueOnce(Object.assign(new Error('relation x'), { code: 'XX000' }))
    expect((await act({ underlay_id: basis })).message).not.toContain('relation')
  })
})

describe('what staff see', () => {
  const flow: InvoiceCreditFlow = { invoiceId: old, invoiceNumber: 'F-1', customerId: id(7), originalUnderlayId: id(9), provider: 'file', creditable: false, lines: [], notes: [], correction: { kind: 'none' }, openTaskId: null, fullyCredited: true, withdrawal: null, rebill: null }
  const panel = (over: Partial<InvoiceCreditFlow>, canRebill = true) => renderToStaticMarkup(createElement(InvoiceCreditFlowPanel, { flow: { ...flow, ...over }, canCredit: true, canCorrect: true, canRebill }))
  it('says what to credit when the customer withdrew and pays only for the days before', () => {
    const advice = { kind: 'partial', deliveredTo: '2027-01-24', creditIncVat: '85.13', keepIncVat: '10.40', lines: [] } as const
    const shown = (withdrawal: InvoiceCreditFlow['withdrawal']) => panel({ creditable: true, fullyCredited: false, withdrawal }).replace(/\u00a0/g, ' ')
    expect(shown({ ...advice, lines: [] })).toMatch(/betalar bara elen till och med 2027-01-24, utan andra avgifter\. Gör en delkredit på 85,13 (kr|SEK) inkl\. moms, så återstår 10,40 (kr|SEK) för den elen\. Krediterar du hela fakturan måste de dagarna faktureras om efteråt\./)
    expect(shown({ ...advice, lines: [] })).toContain('Fyll i delkrediten</button>')
    expect(shown({ ...advice, kind: 'full', lines: [] })).toContain('kreditera allt som återstår')
    expect(shown({ ...advice, kind: 'full', lines: [] })).not.toContain('Fyll i delkrediten')
    expect(shown(null)).not.toContain('ångrat avtalet')
  })

  it('offers the button only on a fully credited invoice that is not replaced, to staff with the right', () => {
    expect(panel({})).toContain('name="invoice_id"')
    expect(panel({ fullyCredited: false })).not.toContain('Fakturera om</button>')
    expect(panel({}, false)).not.toContain('Fakturera om</button>')
    expect(panel({ rebill: link })).not.toContain('Fakturera om</button>')
    expect(panel({ rebill: link })).toContain('Ersatt av faktura')
  })
  it('has it on the customer card too, where consolidated invoices are found', () => {
    const row: CustomerInvoiceListRow = { id: old, number: 'S-1', periodStart: null, periodEnd: null, dueDate: null, statusLabel: 'Krediterad', amountIncVat: 1, deductedIncVat: null, amountToPay: null, creditedIncVat: 1, payment: '–', hasPdf: false, fullyCredited: true, rebill: null, payments: null }
    const card = (over: Partial<CustomerInvoiceListRow>, canRebill = true) => renderToStaticMarkup(createElement(CustomerInvoicesView, { rows: [{ ...row, ...over }], canRebill }))
    expect(card({})).toContain('Fakturera om</button>')
    expect(card({}, false)).not.toContain('Fakturera om</button>')
    expect(card({ rebill: link })).toContain('F-2')
    expect(card({ rebill: link })).not.toContain('Fakturera om</button>')
  })
})

it('tells the customer which invoice replaces which, only with issued invoices', async () => {
  const links: Record<string, unknown> = { [old]: link, [next]: { replaces: { invoiceId: old, invoiceNumber: 'F-1' }, replacedBy: null, rebilled: null } }
  m.rpc.mockImplementation(async (name: string) => name === 'gridex_invoice_rebill_links_v1' ? { data: links, error: null } : { data: [], error: null })
  const read = async () => (await withInvoiceCreditTotals(A, [{ id: old, amount_inc_vat: 1 }, { id: next, amount_inc_vat: 1 }, { id: id(8), amount_inc_vat: 1 }])).map(row => publicPortalInvoice(A, row))
  const [first, second, other] = await read()
  expect(first).toMatchObject({ replaced_by_invoice_numbers: ['F-2'] })
  expect(second).toMatchObject({ replaces_invoice_number: 'F-1' })
  expect(Object.keys(other).filter(name => name.startsWith('replace'))).toEqual([])
  links[old] = { ...link, replacedBy: [{ ...replacedBy[0], status: 'draft' }] }
  expect((await read())[0]).not.toHaveProperty('replaced_by_invoice_numbers')
  // Before the migration runs the invoices are read as before.
  m.rpc.mockImplementation(async (name: string) => name === 'gridex_invoice_rebill_links_v1' ? { data: null, error: { code: 'PGRST202' } } : { data: [], error: null })
  expect(await read()).toHaveLength(3)
})
