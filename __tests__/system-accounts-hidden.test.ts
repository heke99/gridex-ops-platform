// Systemkonton (t.ex. gallringscronens utförare) ska aldrig listas, räknas eller nås som vanliga användare.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SYS = '7e5e0000-0000-4000-8000-00000000d0a1'
const io = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; ops: Array<[string, unknown[]]> }>,
  tables: {} as Record<string, unknown[]>,
  authUsers: [] as Array<Record<string, unknown>>,
}))

function chain(table: string) {
  const entry = { table, ops: [] as Array<[string, unknown[]]> }
  io.calls.push(entry)
  const excluded = () => entry.ops.some(([op, args]) => op === 'not' && args[1] === 'in' && String(args[2]).includes(SYS))
  const result = () => {
    let rows = (io.tables[table] ?? []) as Array<Record<string, unknown>>
    if (excluded()) rows = rows.filter((row) => row.user_id !== SYS)
    return { data: rows, error: null, count: rows.length }
  }
  const proxy: Record<string, unknown> = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') return (resolve: (v: unknown) => unknown) => resolve(result())
      if (prop === 'maybeSingle' || prop === 'single') return async () => ({ data: result().data[0] ?? null, error: null })
      return (...args: unknown[]) => { entry.ops.push([prop, args]); return proxy }
    },
  })
  return proxy
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => chain(table),
    auth: { admin: {
      listUsers: async () => ({ data: { users: io.authUsers }, error: null }),
      getUserById: async (id: string) => ({ data: { user: io.authUsers.find((u) => u.id === id) ?? null }, error: null }),
    } },
  },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (_c: string, table: string) => chain(table) }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ unscoped: () => ({ from: (table: string) => chain(table) }) }) }))

import { isSystemAccount, isSystemAccountId, withoutSystemAccountRecipients, withoutSystemAccounts } from '@/lib/auth/systemAccounts'
import { listStaff, disableStaff } from '@/lib/tenant/staffCommands'
import { getTenantCompanyPageData } from '@/lib/tenant/companies'
import { listCompanyUsersForGovernance } from '@/lib/tenant/governance'
import { getAdminUsers } from '@/lib/rbac/getAdminUsers'
import { getAdminUserById } from '@/lib/rbac/getAdminUserById'

const HUMAN = '11111111-1111-4111-8111-111111111111'
const members = [
  { id: 'm1', company_id: 'co-1', user_id: HUMAN, membership_role: 'owner', status: 'active' },
  { id: 'm2', company_id: 'co-1', user_id: SYS, membership_role: 'viewer', status: 'active' },
]

beforeEach(() => {
  io.calls = []
  io.tables = { company_memberships: members, companies: [{ id: 'co-1', name: 'Bolaget' }], user_profiles: [{ id: HUMAN, email: 'a@example.invalid' }, { id: SYS, email: 'sys@example.invalid' }] }
  io.authUsers = [
    { id: HUMAN, email: 'a@example.invalid' },
    { id: SYS, email: 'sys@example.invalid', app_metadata: { system_account: true } },
    { id: '22222222-2222-4222-8222-222222222222', email: 'robot@example.invalid', app_metadata: { system_account: true } },
  ]
})

describe('systemkontohjälpare', () => {
  it('känner igen fasta ID och app_metadata.system_account', () => {
    expect(isSystemAccountId(SYS)).toBe(true)
    expect(isSystemAccountId(SYS.toUpperCase())).toBe(true)
    expect(isSystemAccountId(HUMAN)).toBe(false)
    expect(isSystemAccount({ id: HUMAN, app_metadata: { system_account: true } })).toBe(true)
    expect(isSystemAccount({ id: HUMAN, app_metadata: { system_account: 'true' } })).toBe(false)
    expect(withoutSystemAccounts(members).map((m) => m.user_id)).toEqual([HUMAN])
  })

  it('utesluter systemkonton ur mejlmottagare', () => {
    expect(withoutSystemAccountRecipients(io.authUsers as Array<{ id: string; email: string }>)).toEqual(['a@example.invalid'])
  })
})

describe('listning och räkning', () => {
  it('räknar inte systemkontot bland aktiva medlemmar', async () => {
    const data = await getTenantCompanyPageData({ userId: HUMAN, roles: ['super_admin'], permissions: [] })
    expect(data.companies[0].active_memberships).toBe(1)
  })

  it('listar inte systemkontot i personal-API:t och räknar det inte i total', async () => {
    const result = await listStaff({ companyId: 'co-1', actorUserId: HUMAN, apiClientId: 'c', permissions: ['users.read'], channel: 'staff_api' })
    expect(result.data.map((u: { user_id: string }) => u.user_id)).toEqual([HUMAN])
  })

  it('listar inte systemkontot i bolagets användarlista', async () => {
    const rows = await listCompanyUsersForGovernance('co-1')
    expect(rows.map((r) => r.userId)).toEqual([HUMAN])
  })

  it('listar inte systemkonton i plattformens användarlista', async () => {
    const users = await getAdminUsers()
    expect(users.map((u) => u.id)).toEqual([HUMAN])
  })
})

describe('ändringsförsök', () => {
  it('döljer systemkontot vid läsning och skyddar det i personalkommandot', async () => {
    await expect(getAdminUserById(SYS)).resolves.toBeNull()
    await expect(disableStaff({ companyId: 'co-1', actorUserId: HUMAN, apiClientId: 'c', permissions: ['users.write'], channel: 'staff_api' }, { userId: SYS }))
      .rejects.toMatchObject({ code: 'staff_system_account_protected', status: 409 })
  })
})
