import { beforeEach, expect, it, vi } from 'vitest'
import { searchMailPoints } from '@/app/admin/mail-reply/[id]/actions'

const io = vi.hoisted(() => ({ admin: false, allowed: true, companies: vi.fn(), lookup: vi.fn(), rights: true }))
vi.mock('next/cache', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'owner', permissions: [] }),
  isPlatformAdminContext: () => io.admin,
}))
vi.mock('@/lib/admin/accessModel', () => ({ canOpenCustomerDetail: () => io.rights }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_user: string, company: string) => company }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  from: io.companies, rpc: async () => ({ data: { stop: io.allowed ? 'reply_text_missing' : 'reply_forbidden' } }),
}) }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerIds: async (id: string) => new Set([id]) }))
vi.mock('@/lib/customers/pointSearch', () => ({ searchCustomersAndPoints: io.lookup }))
const company = '00000000-0000-4000-8000-000000000001'
const mail = '00000000-0000-4000-8000-000000000002'
function search(query = '12345') {
  const form = new FormData()
  form.set('query', query)
  return searchMailPoints(company, mail, { labels: [], message: '' }, form)
}
beforeEach(() => {
  io.admin = false
  io.allowed = io.rights = true
  vi.resetAllMocks()
  io.lookup.mockImplementation(async (_db, { companyId, protectedIds }) => {
    expect(protectedIds.has(companyId)).toBe(true)
    return { options: companyId === company ? [] : [{ label: 'Anläggning 12345', customerId: 'internt' }], more: false }
  })
})
it('söker bara i eget bolag utan andra bolags antal, även utan kundläsning', async () => {
  io.rights = false
  expect(await search()).toEqual({ labels: [], message: 'Ingen träff hos er. Kontrollera numret och sök igen.' })
  expect(io.lookup).toHaveBeenCalledOnce()
  expect(io.lookup.mock.calls[0][1]).toMatchObject({ companyId: company, canReadCustomer: false })
  expect(io.companies).not.toHaveBeenCalled()
})
it('superadmin får träff med bolagsnamn men inga interna nycklar eller åtgärder', async () => {
  io.admin = true
  const chain = { select: () => chain, order: () => chain, range: () => ({ data: [{ id: company, name: 'Eget' }, { id: 'B', name: 'Annat' }] }) }
  io.companies.mockReturnValue(chain)
  expect((await search()).labels).toEqual(['Annat · Anläggning 12345'])
})
it('kontrollerar svarsrätten igen och söker inte vid nekad åtkomst eller för kort fråga', async () => {
  expect((await search('1')).message).toContain('minst två')
  io.allowed = false
  expect(await search()).toMatchObject({ labels: [], message: expect.stringContaining('Kontrollera att du har valt rätt bolag') })
  expect(io.lookup).not.toHaveBeenCalled()
})
