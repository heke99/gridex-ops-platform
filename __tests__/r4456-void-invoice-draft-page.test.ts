// r4456: 25.28c (makulera ett enskilt utkast i gränssnittet)
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ rpc: vi.fn(), scope: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (target: string) => { throw new Error(target) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/billing/consolidatedInvoiceAdmin', () => ({ requireInvoiceActionScope: port.scope }))

import { voidInvoiceDraftAction } from '@/app/admin/billing/invoices/[id]/actions'
import VoidInvoiceDraftPanel from '@/app/admin/billing/invoices/[id]/VoidInvoiceDraftPanel'
import { INVOICE_DRAFT_VOID_MESSAGES } from '@/lib/billing/invoiceDraftVoidMessages'

const [company, user, invoice, item] = [1, 2, 3, 4].map(n => `74000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const form = () => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ invoice_id: invoice, item_id: item, billing_month: '2026-11', reason: ' Fel uppgift ', company_id: 'annat' })) data.set(key, value)
  return data
}
beforeEach(() => { vi.resetAllMocks(); port.scope.mockResolvedValue({ user: { id: user }, companyId: company }) })

it('makulerar i det valda bolaget och går till månadens fakturor', async () => {
  port.rpc.mockResolvedValue({ data: { remainingHold: null } })
  await expect(voidInvoiceDraftAction(form())).rejects.toThrow('/admin/billing?draft_void=voided&month=2026-11')
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('gridex_void_invoice_draft_v1', { p_company_id: company, p_invoice_id: invoice, p_actor_user_id: user, p_reason: 'Fel uppgift' })
})
it('stannar på fakturan med ett besked när makuleringen nekas, och döljer inte okända fel', async () => {
  port.rpc.mockResolvedValue({ error: { code: '55000', message: 'corrected_draft_already_sent' } })
  await expect(voidInvoiceDraftAction(form())).rejects.toThrow(`/admin/billing/invoices/${item}?draft_void=corrected_draft_already_sent`)
  expect(INVOICE_DRAFT_VOID_MESSAGES.corrected_draft_already_sent).toMatch(/kan inte makuleras/)
  port.rpc.mockResolvedValue({ error: { code: 'XX000', message: 'okänt' } })
  await expect(voidInvoiceDraftAction(form())).rejects.toMatchObject({ message: 'okänt' })
})
it('kräver en motivering i formuläret', () => {
  const html = renderToStaticMarkup(VoidInvoiceDraftPanel({ invoiceId: invoice, itemId: item, billingMonth: '2026-11' }))
  expect(html).toContain('Makulera utkastet'); expect(html).toMatch(/<textarea[^>]*required/)
})

it('kräver avstämning med partnern och skickar endast den valda exportposten i det egna bolaget', async () => {
  const html = renderToStaticMarkup(VoidInvoiceDraftPanel({ invoiceId: invoice, itemId: item, billingMonth: '2026-11', rejected: true }))
  expect(html).toContain('Makulera avvisat utkast')
  expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*required/)
  const data = form()
  data.set('decision', 'void_rejected')
  await expect(voidInvoiceDraftAction(data)).rejects.toThrow('draft_void=invoice_rejection_confirmation_required')
  expect(port.rpc).not.toHaveBeenCalled()
  data.set('partner_checked', 'yes')
  port.rpc.mockResolvedValue({ data: { remainingHold: null } })
  await expect(voidInvoiceDraftAction(data)).rejects.toThrow('/admin/billing?draft_void=voided&month=2026-11')
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('gridex_void_rejected_invoice_v1', { p_company_id: company,
    p_actor_user_id: user, p_invoice_id: invoice, p_item_id: item, p_reason: 'Fel uppgift', p_partner_checked: true })
})
