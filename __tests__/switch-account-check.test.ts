import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { checkSelectedSwitchAccount } from '@/lib/customer-operations/switchAccountCheck'
import { automationAccountPanel } from '@/app/admin/system-health/automationAccountPanel'

import SystemHealthPage from '@/app/admin/system-health/page'

const io = vi.hoisted(() => ({
  viewer: vi.fn(),
  service: { auth: { admin: { getUserById: vi.fn() } }, rpc: vi.fn(), from: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io.service }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: io.viewer, requirePlatformAdminAccess: io.viewer,
  isPlatformAdminContext: (context: { isPlatformAdmin: boolean }) => context.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: () => { throw Error('unexpected fallback') } }))

vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/launch/readiness', () => ({ safeCount: async () => 0, humanizeLaunchError: () => '' }))
vi.mock('@/lib/ops/reconciliation', () => ({ runProductionConsistencyChecks: async () => ({ checks: [], criticalCount: 0, warningCount: 0 }) }))
vi.mock('@/lib/ops/health', () => ({ getOpsHealth: async () => ({ rows: [] }) }))
vi.mock('@/lib/ops/contractHealth', () => ({ readContractHealth: async () => [0, 0] }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: vi.fn() }))
vi.mock('@/lib/ui/format', () => ({ formatStatusLabel: (value: string) => value }))
vi.mock('@/app/admin/system-health/actions', () => ({}))
vi.mock('@/app/admin/system-health/internalJobPanel', () => ({ internalJobPanel: async () => null }))

const actor = '10730000-0000-4000-8000-000000000001'
const tenant = '10730000-0000-4000-8000-000000000002'
const other = '10730000-0000-4000-8000-000000000003'
const viewer = {
  userId: '10730000-0000-4000-8000-000000000004', email: null, isAdmin: true,
  companyId: tenant, isPlatformAdmin: true, roles: [], permissions: [],
}
const when = '2025-01-01T00:00:00Z'
const ok = (data: unknown) => ({ data, error: null })
const seed = () => ({
  company_memberships: { company_id: tenant, user_id: actor, status: 'active', is_active: true, accepted_at: when as string | null },
  user_profiles: { id: actor, user_status: 'active' },
  companies: { id: tenant, is_active: true, status: 'active' },
})
let rows = seed()
let denied: string | null
let unavailable: string | null

beforeEach(() => {
  vi.resetAllMocks()
  io.viewer.mockResolvedValue(viewer)
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', actor)
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', actor)
  rows = seed()
  denied = unavailable = null
  io.service.auth.admin.getUserById.mockImplementation(async (id: string) =>
    ok({ user: { id, email_confirmed_at: when, email: 'account@unit.invalid' } }))
  io.service.from.mockImplementation((table: keyof typeof rows) => {
    if (!(table in rows)) {
      const empty = { select: () => empty, eq: () => empty, limit: () => empty, order: () => empty, data: [], error: null }
      return empty
    }
    const row: Record<string, unknown> = rows[table]
    let match = true
    const read = {
      select: () => read,
      eq(key: string, value: unknown) { match &&= row[key] === value; return read },
      not(key: string, op: string, value: unknown) { match &&= op === 'is' && row[key] !== value; return read },
      maybeSingle: async () => unavailable === table
        ? { error: new Error('hidden database details'), data: null } : ok(match ? row : null),
    }
    return read
  })
  io.service.rpc.mockImplementation(async (fn: string, args: Record<string, string>) => {
    if (fn === 'gridex_read_system_health_tenant_email_review_v1') return ok([])
    if (fn === 'canonical_actor_is_platform_admin') return ok(true)
    if (fn !== 'gridex_actor_has_company_permission' || args.p_actor_user_id !== actor ||
        args.p_company_id !== tenant) throw Error('unexpected RPC')
    return args.p_permission === unavailable
      ? { error: new Error('hidden database details'), data: null }
      : ok(args.p_permission !== denied)
  })
})
afterEach(() => vi.unstubAllEnvs())

it('refuses a non-platform viewer before any service access', async () => {
  await expect(checkSelectedSwitchAccount({ ...viewer, isPlatformAdmin: false })).rejects.toThrow('forbidden')
  expect(io.service.auth.admin.getUserById).not.toHaveBeenCalled()
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it('never selects a default company for a platform administrator', async () => {
  expect(await checkSelectedSwitchAccount({ ...viewer, companyId: null })).toBe('select_company')
  expect(io.service.auth.admin.getUserById).not.toHaveBeenCalled()
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it.each(['active', 'onboarding'])('checks both permissions in just the selected %s company', async status => {
  rows.companies.status = status
  expect(await checkSelectedSwitchAccount(viewer)).toBe('account_verified')
  expect(io.service.rpc.mock.calls).toEqual(['communication.write', 'switching.write'].map(p_permission =>
    ['gridex_actor_has_company_permission', { p_company_id: tenant, p_actor_user_id: actor, p_permission }]))
  expect(io.service.auth.admin.getUserById.mock.calls).toEqual([[actor]])
  expect(io.service.from.mock.calls).toEqual([['user_profiles'], ['company_memberships'], ['user_profiles'], ['companies']])
})
it.each([
  { company_id: other }, { user_id: other }, { accepted_at: null }, { status: 'inactive' }, { is_active: false },
])('requires current membership for this company and actor %o', async change => {
  Object.assign(rows.company_memberships, change)
  expect(await checkSelectedSwitchAccount(viewer)).toBe('membership_required')
})
it.each([['communication.write', 'communication_denied'], ['switching.write', 'operations_denied']])('stops without %s', async (permission, answer) => {
  denied = permission
  expect(await checkSelectedSwitchAccount(viewer)).toBe(answer)
})
it.each(['user_profiles', 'company_memberships', 'companies', 'communication.write', 'switching.write'])(
  'returns no details and never passes when %s cannot be read', async dependency => {
    unavailable = dependency
    expect(await checkSelectedSwitchAccount(viewer)).toBe('unverified')
  })
it.each([{ status: 'paused' }, { is_active: false }])('refuses a closed company %o', async change => {
  Object.assign(rows.companies, change)
  expect(await checkSelectedSwitchAccount(viewer)).toBe('company_inactive')
})
it('fails with a mismatched tenant even if the actor is a platform admin', async () => {
  rows.companies.id = other
  expect(await checkSelectedSwitchAccount(viewer)).toBe('unverified')
})
it('checks Auth status and active profile', async () => {
  io.service.auth.admin.getUserById.mockResolvedValueOnce(ok({ user: { id: actor, email_confirmed_at: null } }))
  expect(await checkSelectedSwitchAccount(viewer)).toBe('account_invalid')
  rows.user_profiles.user_status = 'inactive'
  expect(await checkSelectedSwitchAccount(viewer)).toBe('account_invalid')
})
it.each(['', 'invalid'])('never substitutes the Ediel account for missing or invalid configuration %s', async value => {
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', value)
  expect(await checkSelectedSwitchAccount(viewer)).toBe('account_invalid')
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it('separates a green monthly check from a switch denied even for a global admin and exposes no identifiers', async () => {
  rows.company_memberships.accepted_at = null
  const html = renderToStaticMarkup(await automationAccountPanel(viewer))
  expect(html).toContain('Kontot får köra för alla aktiva bolag.')
  expect(html).toContain('accepterat medlemskap')
  expect(html).not.toContain('har behörighet för drift och kommunikation')
  for (const hidden of [actor, tenant, 'account@unit.invalid', 'hidden database details']) expect(html).not.toContain(hidden)
})
it('displays the scoped success and sending limits without technical details', async () => {
  const html = renderToStaticMarkup(await automationAccountPanel(viewer))
  expect(html).toContain('har behörighet för drift och kommunikation i valt bolag')
  expect(html).toContain('ingen rätt att skicka meddelanden')
  for (const hidden of [actor, tenant, 'account@unit.invalid']) expect(html).not.toContain(hidden)
})
it('can display a company-selection hint without querying a tenant', async () => {
  const html = renderToStaticMarkup(await automationAccountPanel({ ...viewer, companyId: null }))
  expect(html).toContain('Välj ett bolag')
  expect(io.service.from.mock.calls).toEqual([['user_profiles'], ['user_profiles']])
  expect(html).not.toContain('har behörighet för drift och kommunikation')
})
it('does not expose raw failures or identifiers when permissions cannot be verified', async () => {
  unavailable = 'switching.write'
  const html = renderToStaticMarkup(await automationAccountPanel(viewer))
  expect(html).toContain('Behörigheten kunde inte verifieras')
  expect(html).not.toContain('har behörighet för drift och kommunikation')
  for (const hidden of [actor, tenant, 'account@unit.invalid', 'hidden database details']) expect(html).not.toContain(hidden)
})
it('does not reuse a positive result after a permission change', async () => {
  expect(await checkSelectedSwitchAccount(viewer)).toBe('account_verified')
  denied = 'switching.write'
  expect(await checkSelectedSwitchAccount(viewer)).toBe('operations_denied')
})
it('the actual system health page uses the server selection and ignores the other job filter', async () => {
  const page = async () => renderToStaticMarkup(await SystemHealthPage({ searchParams: Promise.resolve({ jobCompany: other }) }))
  expect(await page()).toContain('har behörighet för drift och kommunikation i valt bolag')
  expect(io.viewer).toHaveBeenCalledWith(['admin.dashboard.read'])
  denied = 'switching.write'
  expect(await page()).toContain('saknar skrivbehörighet för drift')
  io.viewer.mockResolvedValueOnce({ ...viewer, companyId: null })
  expect(await page()).toContain('Välj ett bolag')
  io.viewer.mockResolvedValueOnce({ ...viewer, isPlatformAdmin: false })
  io.service.auth.admin.getUserById.mockClear()
  expect(await page()).not.toContain('Leverantörsbyte i valt bolag')
  expect(io.service.auth.admin.getUserById).not.toHaveBeenCalled()
})
