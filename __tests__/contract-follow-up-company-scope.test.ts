// N30: the three contract follow-up pages show the company the user works in; another ?company=
// is refused before anything is read, except for a platform admin. N14: the page about changed
// terms says that the system sends nothing. N11: a summary that cannot be read is never replaced.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ platformAdmin: false, scoped: vi.fn(), read: vi.fn(), summary: vi.fn() }))
const OWN = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b1'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'u', companyId: OWN, isPlatformAdmin: io.platformAdmin }),
  requireCompanyScopedAdminAccess: io.scoped,
  requireCompanyScopedActionAccess: vi.fn(),
  requireCompanyOperationalActionAccess: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.read, from: io.read } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: io.read }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.read, tenantUpdate: io.read, tenantInsert: io.read }))
vi.mock('@/lib/customer-contracts/agreementSummaryData', () => ({ loadAgreementSummary: io.summary }))

import RenewalsPage from '@/app/admin/contracts/forlangningar/page'
import PricesPage from '@/app/admin/contracts/forlangningar/priser/page'
import TermsChangePage from '@/app/admin/contracts/villkorsandring/page'
import { loadNoticeAgreement } from '@/lib/contract-renewals/agreement'

beforeEach(() => {
  io.platformAdmin = false
  io.scoped.mockReset().mockResolvedValue({ userId: 'u' })
  io.read.mockReset().mockImplementation(() => { throw new Error('READ') })
})

describe('N30: ?company=', () => {
  it.each([['forlangningar', RenewalsPage], ['priser', PricesPage], ['villkorsandring', TermsChangePage]] as const)(
    '%s refuses another company and lets only a platform admin open it', async (_name, page) => {
      const open = (company: string) => (page as (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>)({ searchParams: Promise.resolve({ company }) })
      await expect(open(OTHER)).rejects.toThrow('REDIRECT:/no-access')
      expect(io.scoped).not.toHaveBeenCalled()
      expect(io.read).not.toHaveBeenCalled()
      await open(OWN).catch(() => undefined)
      expect(io.scoped.mock.calls[0][0]).toBe(OWN)
      io.platformAdmin = true
      io.scoped.mockClear()
      await open(OTHER).catch(() => undefined)
      expect(io.scoped.mock.calls[0][0]).toBe(OTHER)
    })
})

it('N14: the page says that staff send the notice and requires the confirmation', async () => {
  const chain: unknown = new Proxy(() => undefined, { get: (_t, key) => key === 'then' ? (done: (value: unknown) => void) => done({ data: [], error: null }) : () => chain, apply: () => chain })
  io.read.mockImplementation(() => chain)
  const html = renderToStaticMarkup(await TermsChangePage({ searchParams: Promise.resolve({}) }) as React.ReactElement)
  expect(html).toContain('Systemet skickar inget meddelande härifrån.')
  expect(html).toMatch(/<input[^>]*name="notice_was_sent"/)
  expect(html).toContain('senast två månader före ändringen')
})

it('N11: the shared summary is read for the contract and customer; a failed read gives none', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const row = { company_id: OWN, contract_id: 'contract-1', customer_id: 'customer-1' }
  io.summary.mockResolvedValueOnce({ summary: { items: [] } })
  expect(await loadNoticeAgreement(row)).toEqual({ items: [] })
  expect(io.summary).toHaveBeenCalledWith({ companyId: OWN, contractId: 'contract-1', customerIds: ['customer-1'] })
  io.summary.mockRejectedValueOnce(new Error('agreement_summary_price_snapshot_missing'))
  expect(await loadNoticeAgreement(row)).toBeNull()
  log.mockRestore()
})
