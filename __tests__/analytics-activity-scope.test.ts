import { beforeEach, expect, it, vi } from 'vitest'
import { resolveActivityScope } from '@/lib/analytics/activityScope'

const mock = vi.hoisted(() => ({
  company: vi.fn(),
  partner: vi.fn(),
  platform: vi.fn(),
  active: vi.fn(),
  page: vi.fn(),
  memberships: vi.fn(),
  overview: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: mock.company,
  requireAdminPageAccess: mock.partner,
  requirePlatformAdminAccess: mock.platform,
}))
vi.mock('@/lib/tenant/activeCompanies', () => ({ getActiveCompany: mock.active, platformCompanyPage: mock.page }))
vi.mock('@/lib/analytics/customerPortfolio', () => ({ getWhiteLabelPortfolioOverview: mock.overview }))
vi.mock('@/lib/analytics/utils', () => ({ monthStart: () => '2026-10-01' }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: mock.memberships }) }))

const id = (n: number) => 'aa000000-0000-4000-8000-00000000000' + n
const a = { id: id(1), name: 'Örn' }
const b = { id: id(2), name: 'Bok' }
const p = { id: id(3), name: 'Partner' }
const params = (s = '') => new URLSearchParams(s)

beforeEach(() => {
  vi.resetAllMocks()
  mock.company.mockResolvedValue({ companyId: a.id })
  mock.active.mockResolvedValue(a)
  mock.platform.mockResolvedValue({ isPlatformAdmin: true, roles: ['super_admin'] })
  mock.partner.mockResolvedValue({
    isPlatformAdmin: false,
    roles: ['white_label_platform_admin'],
    permissions: ['whitelabel.read'],
  })
  mock.memberships.mockResolvedValue({ data: [p], count: 1 })
  mock.overview.mockResolvedValue([a, b].map((c) => ({ companyId: c.id, companyName: c.name })))
})

it('binds the company to the canonical analytics selection', async () => {
  expect(await resolveActivityScope('company', params('expected_company_id=' + a.id))).toEqual({
    companies: [a],
    platforms: [],
  })
  expect(mock.company).toHaveBeenCalledWith('analytics.workspace')
  expect(mock.active).toHaveBeenCalledWith(a.id)
  expect(mock.page).not.toHaveBeenCalled()
})

it.each([
  'company=',
  'company=' + b.id,
  'platform=' + p.id,
  'expected_company_id=' + b.id,
  'expected_company_id=' + a.id + '&expected_company_id=' + a.id,
])('denies company override %s', async (s) => {
  await expect(resolveActivityScope('company', params(s))).rejects.toThrow()
  expect(mock.active).not.toHaveBeenCalled()
})

it('rejects stale and absent company scopes', async () => {
  mock.company.mockResolvedValueOnce({ companyId: null })
  await expect(resolveActivityScope('company', params())).rejects.toThrow()
  mock.active.mockResolvedValueOnce(b)
  await expect(resolveActivityScope('company', params())).rejects.toThrow()
})

it('enumerates verified children and restricts a selected partner company', async () => {
  expect(await resolveActivityScope('whitelabel', params('company='))).toEqual({
    companies: [b, a],
    platforms: [p],
    platformId: p.id,
  })
  expect(mock.overview).toHaveBeenCalledWith(p.id, '2026-10-01')
  expect(
    (await resolveActivityScope('whitelabel', params('platform=' + p.id + '&company=' + a.id))).companies,
  ).toEqual([a])
  expect(mock.page).not.toHaveBeenCalled()
})

it.each([
  'platform=' + id(4),
  'company=' + id(4),
  'company=' + a.id + '&company=' + b.id,
  'platform=',
  'company=garbage',
  'expected_company_id=' + a.id,
])('rejects invalid partner selection %s', async (s) => {
  await expect(resolveActivityScope('whitelabel', params(s))).rejects.toThrow()
})

it('refuses truncated, foreign and duplicate partner results', async () => {
  mock.memberships.mockResolvedValueOnce({ data: [p], count: 2 })
  await expect(resolveActivityScope('whitelabel', params())).rejects.toThrow()
  expect(mock.overview).not.toHaveBeenCalled()
  mock.overview.mockResolvedValueOnce(null)
  await expect(resolveActivityScope('whitelabel', params())).rejects.toThrow()
  mock.overview.mockResolvedValueOnce([{ companyId: a.id }, { companyId: a.id }])
  await expect(resolveActivityScope('whitelabel', params())).rejects.toThrow()
})

it('never accepts a platform-wide bypass in the partner view', async () => {
  mock.partner.mockResolvedValue({
    isPlatformAdmin: true,
    roles: ['white_label_platform_admin'],
    permissions: ['whitelabel.read'],
  })
  await expect(resolveActivityScope('whitelabel', params())).rejects.toThrow()
  expect(mock.memberships).not.toHaveBeenCalled()
})

it.each([
  [true, 'platform_admin'],
  [false, 'super_admin'],
] as const)('requires both platform status %s and super role %s', async (isPlatformAdmin, role) => {
  mock.platform.mockResolvedValue({ isPlatformAdmin, roles: [role] })
  await expect(resolveActivityScope('platform', params())).rejects.toThrow()
  expect(mock.page).not.toHaveBeenCalled()
})

it('reads every platform page in order before applying a filter', async () => {
  mock.page.mockResolvedValueOnce({ data: [a], count: 2 }).mockResolvedValueOnce({ data: [b], count: 1 })
  expect((await resolveActivityScope('platform', params())).companies).toEqual([b, a])
  expect(mock.page).toHaveBeenLastCalledWith(a.id)
  mock.page.mockResolvedValue({ data: [a, b], count: 2 })
  expect((await resolveActivityScope('platform', params('company=' + b.id))).companies).toEqual([b])
  await expect(resolveActivityScope('platform', params('company=' + p.id))).rejects.toThrow()
})

it.each([
  { data: [], count: 1 },
  { data: [a], count: 1 },
  { data: [b], count: 2 },
  { data: [b], count: 1, error: {} },
])('rejects incomplete or inconsistent platform pages', async (last) => {
  mock.page.mockResolvedValueOnce({ data: [a], count: 2 }).mockResolvedValueOnce(last)
  await expect(resolveActivityScope('platform', params())).rejects.toThrow()
})

it('distinguishes equal names and a company named like the total even after filtering', async () => {
  mock.overview.mockResolvedValue([
    { companyId: a.id, companyName: 'Elbolag' },
    { companyId: b.id, companyName: 'Elbolag' },
    { companyId: id(4), companyName: 'Samtliga valda bolag' },
    { companyId: id(5), companyName: 'Elbolag · ' + a.id },
  ])
  const { companies } = await resolveActivityScope('whitelabel', params())
  expect(new Set(companies.map((row) => row.name)).size).toBe(4)
  expect(companies.map((row) => row.name)).not.toContain('Samtliga valda bolag')
  const single = await resolveActivityScope('whitelabel', params('company=' + a.id))
  expect(single.companies).toEqual(companies.filter((row) => row.id === a.id))
})
