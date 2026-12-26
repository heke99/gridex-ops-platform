// r4456: 25.28 (stoppad fakturaavgift och makulerat utkast i gränssnittet)
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ rpc: vi.fn(), revalidate: vi.fn(), redirect: vi.fn(), actor: vi.fn() }))
const [companyId, userId, invoiceId, customerId, siteA, siteB] = [1, 2, 3, 4, 5, 6].map(n => `74000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const month = '2026-11', reviewHash = 'a'.repeat(64)

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: port.revalidate }))
vi.mock('next/navigation', () => ({ redirect: port.redirect }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }) }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: port.actor }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => ({ userId, companyId }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => companyId }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => {} }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: vi.fn() }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approveAndSendReadyInvoicesForMonth: vi.fn() }))
vi.mock('@/app/admin/billing/group-invoice-files/actions', () => ({ createConsolidatedInvoiceNeutralFileAction: vi.fn() }))

import { approveConsolidatedInvoiceDraftAction, issueConsolidatedInvoiceAction, voidInvoiceFeeGroupDraftAction } from '@/app/admin/billing/actions'
import ConsolidatedInvoiceReview from '@/app/admin/billing/ConsolidatedInvoiceReview'
import { invoiceGroupPreparationMessages } from '@/lib/billing/invoiceGroupPreparationFeedback'

const form = (extra: Record<string, string> = {}) => {
  const data = new FormData()
  for (const [key, text] of Object.entries({ invoice_id: invoiceId, review_hash: reviewHash, billing_month: month, ...extra })) data.set(key, text)
  return data
}
const source = (siteId: string) => ({ underlayId: siteId, siteId, facilityReference: null, priceArea: 'SE3', periodStart: '2026-11-01', periodEnd: '2026-11-30', quantityKwh: 1, totalAmount: 1 })
const show = async (feeLockedInvoiceId: string | null, canApprove = true, row: Record<string, unknown> = {}) => {
  port.rpc.mockResolvedValue({ data: [{ companyId, customerId, customerName: 'Kund', invoiceId, invoiceNumber: null, canIssue: false, billingMonth: month, reviewHash, status: 'pending_review', currency: 'SEK', totalAmount: 2, sources: [source(siteA), source(siteB)], ...row }] })
  return renderToStaticMarkup(await ConsolidatedInvoiceReview({ companyId, billingMonth: month, customerId: null, canApprove, feeLockedInvoiceId }))
}

beforeEach(() => {
  vi.resetAllMocks()
  port.actor.mockResolvedValue({ userId, companyId, isPlatformAdmin: false })
  port.redirect.mockImplementation((target: string) => { throw new Error(target) })
})

it.each([approveConsolidatedInvoiceDraftAction, issueConsolidatedInvoiceAction])('visar varför fakturan stoppas och vilket utkast det gäller', async action => {
  port.rpc.mockResolvedValue({ error: { code: '23514', message: 'invoice_fee_locked' } })
  await expect(action(form())).rejects.toThrow(`/admin/billing?group_error=invoice_fee_locked&fee_invoice=${invoiceId}&month=${month}`)
  expect(invoiceGroupPreparationMessages.invoice_fee_locked).toContain('Makulera utkastet')
})
it('erbjuder makulering bara för det stoppade utkastet och den som får attestera', async () => {
  const text = 'Makulera utkastet och släpp priset'
  expect(await show(invoiceId)).toContain(text)
  expect(await show(null)).not.toContain(text)
  expect(await show(invoiceId, false)).not.toContain(text)
  expect(await show(null, true, { invoiceFeeLocked: true })).toContain(text)
  const cancelled = await show(null, true, { status: 'cancelled', invoiceFeeLocked: true })
  expect(cancelled).toContain(text); expect(cancelled).toContain('Utkastet är avbrutet'); expect(cancelled).not.toContain('Attestera samlingsfaktura')
  expect(await show(null, true, { status: 'cancelled' })).not.toContain(text)
  expect(await show(null, true, { status: 'issued', invoiceNumber: 'F1-0001', invoiceFeeLocked: true })).not.toContain(text)
})
it('erbjuder makulering av ett utkast utan låst avgift, även när det är avbrutet, men inte av en utfärdad faktura', async () => {
  const text = 'Makulera utkastet</summary>'
  const pending = await show(null)
  expect(pending).toContain(text); expect(pending).toContain('Attestera samlingsfaktura')
  const cancelled = await show(null, true, { status: 'cancelled' })
  expect(cancelled).toContain(text); expect(cancelled).toContain('håller fortfarande månaden')
  expect(await show(null, false)).not.toContain(text)
  expect(await show(invoiceId)).not.toContain(text)
  expect(await show(null, true, { status: 'issued', invoiceNumber: 'F1-0001' })).not.toContain(text)
})
it('makulerar i det egna bolaget med personens motivering', async () => {
  port.rpc.mockResolvedValue({ data: { invoiceId } })
  await expect(voidInvoiceFeeGroupDraftAction(form({ reason: 'Avgiften ska bort' }))).rejects.toThrow(`/admin/billing?fee_draft_voided=1&month=${month}`)
  expect(port.actor).toHaveBeenCalledWith(companyId, ['billing_underlay.export'])
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('gridex_void_invoice_fee_group_draft_v1',
    { p_company_id: companyId, p_invoice_id: invoiceId, p_actor_user_id: userId, p_review_hash: reviewHash, p_reason: 'Avgiften ska bort' })
})
it('säger på svenska varför makuleringen nekas', async () => {
  port.rpc.mockResolvedValue({ error: { code: '23514', message: 'invoice_group_not_reviewable' } })
  await expect(voidInvoiceFeeGroupDraftAction(form({ reason: 'Avgiften ska bort' }))).rejects.toThrow('redan utfärdad')
})
