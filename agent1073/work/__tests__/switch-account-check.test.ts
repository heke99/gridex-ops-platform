import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { checkSelectedSwitchAccount } from '@/lib/customer-operations/switchAccountCheck'
import { automationAccountPanel } from '@/app/admin/system-health/automationAccountPanel'

const io = vi.hoisted(() => ({
  service: { auth: { admin: { getUserById: vi.fn() } }, rpc: vi.fn(), from: vi.fn() },
  guard: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io.service }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: io.guard,
  isPlatformAdminContext: (context: { isPlatformAdmin: boolean }) => context.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: () => { throw Error('unexpected fallback') } }))

const actor = '10730000-0000-4000-8000-000000000001'
const tenant = '10730000-0000-4000-8000-000000000002'
const other = '10730000-0000-4000-8000-000000000003'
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
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', actor)
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', actor)
  rows = seed()
  denied = unavailable = null
  io.guard.mockResolvedValue({ companyId: tenant, isPlatformAdmin: true })
  io.service.auth.admin.getUserById.mockImplementation(async (id: string) =>
    ok({ user: { id, email_confirmed_at: when, email: 'account@unit.invalid' } }))
  io.service.from.mockImplementation((table: keyof typeof rows) => {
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
  io.guard.mockRejectedValueOnce(new Error('forbidden'))
  await expect(checkSelectedSwitchAccount()).rejects.toThrow('forbidden')
  expect(io.service.auth.admin.getUserById).not.toHaveBeenCalled()
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it('never selects a default company for a platform administrator', async () => {
  io.guard.mockResolvedValueOnce({ companyId: null, isPlatformAdmin: true })
  expect(await checkSelectedSwitchAccount()).toBe('select_company')
  expect(io.service.auth.admin.getUserById).not.toHaveBeenCalled()
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it.each(['active', 'onboarding'])('checks both permissions in just the selected %s company', async status => {
  rows.companies.status = status
  expect(await checkSelectedSwitchAccount()).toBe('account_verified')
  expect(io.service.rpc.mock.calls).toEqual(['communication.write', 'operations.write'].map(p_permission =>
    ['gridex_actor_has_company_permission', { p_company_id: tenant, p_actor_user_id: actor, p_permission }]))
  expect(io.service.auth.admin.getUserById.mock.calls).toEqual([[actor]])
  expect(io.service.from.mock.calls).toEqual([['user_profiles'], ['company_memberships'], ['user_profiles'], ['companies']])
})
it.each([
  { company_id: other }, { user_id: other }, { accepted_at: null }, { status: 'inactive' }, { is_active: false },
])('requires current membership for this company and actor %o', async change => {
  Object.assign(rows.company_memberships, change)
  expect(await checkSelectedSwitchAccount()).toBe('membership_required')
})
it.each(['communication', 'operations'])('stops without %s.write', async permission => {
  denied = permission + '.write'
  expect(await checkSelectedSwitchAccount()).toBe(permission + '_denied')
})
it.each(['user_profiles', 'company_memberships', 'companies', 'communication.write', 'operations.write'])(
  'returns no details and never passes when %s cannot be read', async dependency => {
    unavailable = dependency
    expect(await checkSelectedSwitchAccount()).toBe('unverified')
  })
it.each([{ status: 'paused' }, { is_active: false }])('refuses a closed company %o', async change => {
  Object.assign(rows.companies, change)
  expect(await checkSelectedSwitchAccount()).toBe('company_inactive')
})
it('fails with a mismatched tenant even if the actor is a platform admin', async () => {
  rows.companies.id = other
  expect(await checkSelectedSwitchAccount()).toBe('unverified')
})
it('checks Auth status and active profile', async () => {
  io.service.auth.admin.getUserById.mockResolvedValueOnce(ok({ user: { id: actor, email_confirmed_at: null } }))
  expect(await checkSelectedSwitchAccount()).toBe('account_invalid')
  rows.user_profiles.user_status = 'inactive'
  expect(await checkSelectedSwitchAccount()).toBe('account_invalid')
})
it.each(['', 'invalid'])('never substitutes the Ediel account for missing or invalid configuration %s', async value => {
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', value)
  expect(await checkSelectedSwitchAccount()).toBe('account_invalid')
  expect(io.service.from).not.toHaveBeenCalled()
  expect(io.service.rpc).not.toHaveBeenCalled()
})
it('separates a green monthly check from a switch denied even for a global admin and exposes no identifiers', async () => {
  rows.company_memberships.accepted_at = null
  const html = renderToStaticMarkup(await automationAccountPanel({ checkSwitch: true }))
  expect(html).toContain('Kontot får köra för alla aktiva bolag.')
  expect(html).toContain('accepterat medlemskap')
  expect(html).not.toContain('har behörighet för drift och kommunikation')
  for (const hidden of [actor, tenant, 'account@unit.invalid', 'hidden database details']) expect(html).not.toContain(hidden)
})
it('displays the scoped success and sending limits without technical details', async () => {
  const html = renderToStaticMarkup(await automationAccountPanel({ checkSwitch: true }))
  expect(html).toContain('har behörighet för drift och kommunikation i valt bolag')
  expect(html).toContain('ingen rätt att skicka meddelanden')
  for (const hidden of [actor, tenant, 'account@unit.invalid']) expect(html).not.toContain(hidden)
})
it('can display a company-selection hint without querying a tenant', async () => {
  io.guard.mockResolvedValueOnce({ companyId: null, isPlatformAdmin: true })
  const html = renderToStaticMarkup(await automationAccountPanel({ checkSwitch: true }))
  expect(html).toContain('Välj ett bolag')
  expect(io.service.from.mock.calls).toEqual([['user_profiles'], ['user_profiles']])
  expect(html).not.toContain('har behörighet för drift och kommunikation')
})
it('does not expose raw failures or identifiers when permissions cannot be verified', async () => {
  unavailable = 'operations.write'
  const html = renderToStaticMarkup(await automationAccountPanel({ checkSwitch: true }))
  expect(html).toContain('Behörigheten kunde inte verifieras')
  expect(html).not.toContain('har behörighet för drift och kommunikation')
  for (const hidden of [actor, tenant, 'account@unit.invalid', 'hidden database details']) expect(html).not.toContain(hidden)
})
it('does not reuse a positive result after a permission change', async () => {
  expect(await checkSelectedSwitchAccount()).toBe('account_verified')
  denied = 'operations.write'
  expect(await checkSelectedSwitchAccount()).toBe('operations_denied')
})
