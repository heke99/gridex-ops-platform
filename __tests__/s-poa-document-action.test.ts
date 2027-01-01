// AVT-068: PDF:en skapas bara genom en behörig åtgärd, i fullmaktens eget bolag.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, filters: [] as unknown[][], platform: false,
  archive: vi.fn(async () => ({ path: 'companies/bolag-a/poa.pdf' })), insert: vi.fn(async () => ({ error: null as unknown })) }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(href) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'person', companyId: 'bolag-a', isPlatformAdmin: io.platform }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (company: string, guard: { companyId: string; isPlatformAdmin: boolean }) => {
  if (!guard.isPlatformAdmin && company !== guard.companyId) throw new Error('nekad') } }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async () => undefined }))
vi.mock('@/lib/customers/mailAttachmentCustomer', () => ({ linkMailAttachmentCustomer: vi.fn() }))
vi.mock('@/lib/inbound-mail/manualReplyReview', () => ({ resolveManualReplyReview: vi.fn() }))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: io.archive }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: () => {
  const query = { select: () => query, eq: (...filter: unknown[]) => { io.filters.push(filter); return query }, maybeSingle: async () => ({ data: io.row, error: null }) }
  return query
} }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: io.insert }) } }))

import { createPoaDocumentAction } from '@/app/admin/powers-of-attorney/actions'

const poa = '11111111-1111-4111-8111-111111111111'
const form = () => { const data = new FormData(); data.set('poa_id', poa); return data }
beforeEach(() => { vi.clearAllMocks(); io.filters = []; io.platform = false; io.row = { company_id: 'bolag-a', customer_id: 'kund' } })

it('skapar PDF:en i fullmaktens bolag och loggar vem som gjorde det', async () => {
  await expect(createPoaDocumentAction(form())).rejects.toThrow('/admin/powers-of-attorney?pdf=created')
  expect(io.filters).toContainEqual(['company_id', 'bolag-a'])
  expect(io.archive).toHaveBeenCalledWith({ companyId: 'bolag-a', customerId: 'kund', powerOfAttorneyId: poa })
  expect(io.insert).toHaveBeenCalledWith(expect.objectContaining({ company_id: 'bolag-a', actor_user_id: 'person', action: 'POWER_OF_ATTORNEY_PDF_CREATED' }))
})

it('skapar inget för en fullmakt som inte får läsas eller hör till ett annat bolag', async () => {
  io.row = null
  await expect(createPoaDocumentAction(form())).rejects.toThrow('?pdf=missing')
  io.row = { company_id: 'bolag-b', customer_id: 'kund' }
  await expect(createPoaDocumentAction(form())).rejects.toThrow('?pdf=failed')
  expect(io.archive).not.toHaveBeenCalled()
})

it('säger till när åtgärden inte kunde loggas', async () => {
  io.insert.mockResolvedValueOnce({ error: { message: 'nej' } })
  await expect(createPoaDocumentAction(form())).rejects.toThrow('?pdf=not_logged')
})

it('visar ett besked på sidan när underlaget inte räcker', async () => {
  io.archive.mockRejectedValueOnce(new Error('poa_archive_incomplete'))
  await expect(createPoaDocumentAction(form())).rejects.toThrow('/admin/powers-of-attorney?pdf=failed')
  expect(io.insert).not.toHaveBeenCalled()
})
