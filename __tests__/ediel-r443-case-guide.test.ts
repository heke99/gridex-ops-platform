import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ReviewGuide } from '@/app/admin/ediel/operational-cases/ReviewGuide'
import { searchCaseGuide } from '@/lib/ediel/operations/r443CaseGuide'

const ids = ['Sak.S05', 'Sak.S07', 'B.Q3', 'B.Q22', 'B.Q14', 'B.Q20', 'B.Q28',
  'B.INM', 'B.A209', 'T.02', 'T.05', 'T.08', 'T.09']

it('shows all open R44.3 questions without proposing a match or granting an action', () => {
  const html = renderToStaticMarkup(createElement(ReviewGuide))
  expect(html).toContain('Allmän vägledning')
  expect(html).toContain('R44.3')
  expect(html).not.toMatch(/<form|type="submit"|href=|name="case_id"/)
  expect(searchCaseGuide(' ').map(row => row.id)).toEqual(ids)
  for (const id of ids) {
    expect(html).toContain(id)
    const [row] = searchCaseGuide(id.toLowerCase())
    expect(row.id).toBe(id)
    for (const value of Object.values(row)) expect(value.trim()).not.toBe('')
  }
})

it('searches by field, responsibility and issue, including Swedish text', () => {
  expect(searchCaseGuide('  F227   Skyddad ').map(r => r.id)).toEqual(['T.09'])
  expect(searchCaseGuide('mätvärdesansvarig E47').map(r => r.id)).toEqual(['T.08'])
  expect(searchCaseGuide('z14n aperak').map(r => r.id)).toContain('B.A209')
  expect(searchCaseGuide('Sak.S01')).toEqual([])
  expect(searchCaseGuide('KQ7').length).toBeGreaterThan(1)
})

const ports = vi.hoisted(() => ({ context: vi.fn(), scope: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: ports.context }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: ports.scope }))
vi.mock('@/lib/customer-cases/db', () => ({ listCustomerCases: ports.list }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/ediel/operational-cases/actions', () => ({ updateEdielOperationalCaseStatusAction: vi.fn() }))

it('keeps reference material behind the existing page and tenant checks, independent of case selection', async () => {
  const { default: Page } = await import('@/app/admin/ediel/operational-cases/page')
  const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ view: 'exceptions' }) }))
  ports.context.mockRejectedValueOnce(Error('access denied'))
  await expect(render()).rejects.toThrow('access denied')
  expect(ports.scope).not.toHaveBeenCalled()
  ports.context.mockResolvedValue({ permissions: ['cases.read'], companyId: 'company-a' })
  ports.scope.mockResolvedValueOnce({ companyId: null, isPlatformAdmin: false })
  expect(await render()).not.toContain('Allmän vägledning')
  expect(ports.list).not.toHaveBeenCalled()
  ports.scope.mockResolvedValueOnce({ companyId: 'company-a', isPlatformAdmin: false })
  ports.list.mockResolvedValueOnce([])
  const html = await render()
  expect(ports.context).toHaveBeenCalledWith('customer.cases')
  expect(ports.list).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'company-a' }))
  expect(html).toContain('Allmän vägledning')
  expect(html).not.toContain('name="status"')
})
