// No Ediel masterplan ID: owner decision 2026-12-03, option A: admin update of an unsent short-term grouped draft
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ rpc: vi.fn(), revalidate: vi.fn(), redirect: vi.fn(), actor: vi.fn(), legal: vi.fn() }))
const [companyId, userId, invoiceId, customerId] = [1, 2, 3, 4].map(n => `73000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const month = '2026-11'
const reviewHash = 'a'.repeat(64)
const nextHash = 'b'.repeat(64)

vi.mock('@/lib/billing/invoiceApprovalLegalInformation', () => ({
  consolidatedInvoiceLegalInformation: port.legal, InvoiceLegalInformationMissingError: class extends Error {},
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: port.revalidate }))
vi.mock('next/navigation', () => ({ redirect: port.redirect }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: port.rpc } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }),
}))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: port.actor }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => ({ userId, companyId }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => companyId }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => {} }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: vi.fn() }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approveAndSendReadyInvoicesForMonth: vi.fn() }))
vi.mock('@/app/admin/billing/group-invoice-files/actions', () => ({ createConsolidatedInvoiceNeutralFileAction: vi.fn() }))

import {
  applyRequiredPaymentPeriodAction, approveConsolidatedInvoiceDraftAction, issueConsolidatedInvoiceAction,
} from '@/app/admin/billing/actions'
import { InvoiceLegalInformationMissingError } from '@/lib/billing/invoiceApprovalLegalInformation'
import ConsolidatedInvoiceReview from '@/app/admin/billing/ConsolidatedInvoiceReview'

function form() {
  const data = new FormData()
  data.set('invoice_id', invoiceId)
  data.set('review_hash', reviewHash)
  data.set('billing_month', month)
  return data
}
const tooShort = { code: '23514', message: 'invoice_payment_period_too_short',
  details: JSON.stringify({ requiredDueDate: '2026-12-28', requiredPaymentDays: 20, draftPaymentDays: 10 }) }

beforeEach(() => {
  vi.resetAllMocks()
  port.actor.mockResolvedValue({ userId, companyId, isPlatformAdmin: false })
  port.redirect.mockImplementation((target: string) => { throw new Error(target) })
})

it('shows the required due date and the update for a draft refused at approval', async () => {
  port.rpc.mockResolvedValue({ error: tooShort })
  const url = `/admin/billing?payment_period_invoice=${invoiceId}&payment_period_due=2026-12-28&month=${month}`
  await expect(approveConsolidatedInvoiceDraftAction(form())).rejects.toThrow(url)
  expect(port.redirect).toHaveBeenCalledExactlyOnceWith(url)
  expect(port.revalidate).not.toHaveBeenCalled()
})

it.each([tooShort, { code: '23514', message: 'invoice_group_issuer_terms_missing' }])(
  'offers the update when issue is refused for the payment term: $message', async error => {
    port.rpc.mockResolvedValue({ error })
    await expect(issueConsolidatedInvoiceAction(form())).rejects.toThrow(`payment_period_invoice=${invoiceId}`)
    expect(port.revalidate).not.toHaveBeenCalled()
  })

it('updates the draft with the actor and company of the checked scope and asks for a new approval', async () => {
  port.rpc.mockResolvedValue({ data: { invoiceId, reviewHash: nextHash, requiredDueDate: '2026-12-28', existing: false }, error: null })
  const url = `/admin/billing?payment_period_updated=${invoiceId}&month=${month}`
  await expect(applyRequiredPaymentPeriodAction(form())).rejects.toThrow(url)
  expect(port.actor).toHaveBeenCalledExactlyOnceWith(companyId, ['billing_underlay.export'])
  expect(port.rpc).toHaveBeenCalledExactlyOnceWith('gridex_apply_required_payment_period_v1', {
    p_company_id: companyId, p_invoice_id: invoiceId, p_actor: userId, p_review_hash: reviewHash,
  })
  expect(port.revalidate).toHaveBeenCalledExactlyOnceWith('/admin/billing')
})

it('never calls the database without the export permission in the company', async () => {
  port.actor.mockRejectedValue(new Error('Forbidden'))
  await expect(applyRequiredPaymentPeriodAction(form())).rejects.toThrow('Forbidden')
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each([
  ['invoice_group_not_reviewable', 'Fakturan är redan skickad eller avbruten och ändras inte.'],
  ['invoice_group_review_changed', 'Läs om och granska fakturan igen.'],
  ['invoice_group_source_busy', 'Försök igen om en stund.'],
  ['invoice_payment_period_not_short', 'Attestera det igen.'],
  ['PRIVATE server text', 'Utkastet kunde inte uppdateras. Läs om samlingsfakturan.'],
])('explains a refused update: %s', async (message, shown) => {
  port.rpc.mockResolvedValue({ error: { code: '23514', message, details: 'PRIVATE DETAIL' } })
  await expect(applyRequiredPaymentPeriodAction(form())).rejects.toThrow(shown)
  expect(port.redirect).not.toHaveBeenCalled()
})

it('renders the update button only for the refused unsent draft', async () => {
  const row = {
    companyId, invoiceId, billingMonth: month, customerId, customerName: null, invoiceNumber: null, reviewHash,
    canIssue: false, status: 'pending_review', currency: 'SEK', totalAmount: 420,
    sources: [5, 6].map(n => ({
      underlayId: `73000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      siteId: `73000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
      facilityReference: null, priceArea: 'SE3', periodStart: '2026-11-01', periodEnd: '2026-11-30', quantityKwh: n, totalAmount: 210,
    })),
  }
  const props = { companyId, billingMonth: month, customerId: null, canApprove: true }
  const render = async (extra: object, data: object = row) => {
    port.rpc.mockResolvedValue({ data: [data], error: null })
    return renderToStaticMarkup(await ConsolidatedInvoiceReview({ ...props, ...extra })!)
  }
  const shown = await render({ paymentPeriod: { kind: 'too_short', invoiceId, requiredDueDate: '2026-12-28' } })
  expect(shown).toContain('Uppdatera till krävd förfallodag')
  expect(shown).toContain('tidigast 2026-12-28')
  expect(shown).toMatch(new RegExp(`<input[^>]*name="review_hash"[^>]*value="${reviewHash}"`))
  expect(await render({})).not.toContain('Uppdatera till krävd förfallodag')
  expect(await render({ paymentPeriod: { kind: 'too_short', invoiceId: customerId, requiredDueDate: null } })).not.toContain('Uppdatera till krävd förfallodag')
  expect(await render({ paymentPeriod: { kind: 'too_short', invoiceId, requiredDueDate: null }, canApprove: false })).not.toContain('Uppdatera till krävd förfallodag')
  expect(await render({ paymentPeriod: { kind: 'too_short', invoiceId, requiredDueDate: null } },
    { ...row, status: 'issued', invoiceNumber: 'F-1' })).not.toContain('Uppdatera till krävd förfallodag')
  expect(await render({ paymentPeriod: { kind: 'updated', invoiceId, requiredDueDate: null } })).toContain('attestera samlingsfakturan igen')
})

// FK-07: a consolidated invoice follows the same stop as a single invoice.
const Missing = InvoiceLegalInformationMissingError as unknown as new (message: string) => Error
it.each([['attest', approveConsolidatedInvoiceDraftAction], ['issue', issueConsolidatedInvoiceAction]] as const)(
  'stops the %s before any database command when a mandatory fact is missing', async (_name, action) => {
    port.legal.mockRejectedValue(new Missing('Telefonnummer saknas'))
    await expect(action(form())).rejects.toThrow(`/admin/billing?information_invoice=${invoiceId}&month=${month}`)
    expect(port.rpc).not.toHaveBeenCalled()
  })

it('records the frozen texts for the reviewed version before it issues, and does not issue if that fails', async () => {
  const content = { schema: 'gridex_invoice_legal_information_v1' }
  port.legal.mockResolvedValue(content)
  port.rpc.mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: { invoiceId, reviewHash, outcome: 'issued', invoiceNumber: 'F-1' }, error: null })
  await issueConsolidatedInvoiceAction(form())
  expect(port.rpc.mock.calls.map(call => call[0])).toEqual(['gridex_record_consolidated_invoice_legal_information_v1', 'gridex_finish_consolidated_invoice_v1'])
  expect(port.rpc.mock.calls[0][1]).toEqual({ p_company_id: companyId, p_invoice_id: invoiceId, p_actor_user_id: userId, p_review_hash: reviewHash, p_content: content })
  port.rpc.mockReset().mockResolvedValue({ data: null, error: { message: 'x' } })
  await expect(issueConsolidatedInvoiceAction(form())).rejects.toThrow('Fakturan är inte utfärdad')
  expect(port.rpc).toHaveBeenCalledOnce()
})

it('shows what is missing on the refused draft', async () => {
  port.legal.mockRejectedValue(new Missing('Telefonnummer saknas'))
  port.rpc.mockResolvedValue({ error: null, data: [{
    companyId, invoiceId, billingMonth: month, customerId, customerName: null, invoiceNumber: null, reviewHash,
    canIssue: false, status: 'pending_review', currency: 'SEK', totalAmount: 420,
    sources: [5, 6].map(n => ({ underlayId: `73000000-0000-4000-8000-${String(n).padStart(12, '0')}`, siteId: `73000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
      facilityReference: null, priceArea: 'SE3', periodStart: '2026-11-01', periodEnd: '2026-11-30', quantityKwh: n, totalAmount: 210 })),
  }] })
  const props = { companyId, billingMonth: month, customerId: null, canApprove: true }
  expect(renderToStaticMarkup(await ConsolidatedInvoiceReview({ ...props, informationInvoiceId: invoiceId })!)).toContain('Telefonnummer saknas')
  expect(renderToStaticMarkup(await ConsolidatedInvoiceReview(props)!)).not.toContain('Telefonnummer saknas')
})
