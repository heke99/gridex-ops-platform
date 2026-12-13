// Two-tenant step 2: /api/v1/staff/users/[id] (PATCH role), /disable, /enable and
// the users/roles lists. requireTenantStaffUser checks the target user's
// membership in the authenticated API client's company before any command.
// A company B client naming a user who is only a member of company A gets 404
// and no staff command runs; lists are built from the client's company.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiInputError } from '@/lib/api/strictRequest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ companyId: '', memberships: [] as Row[], commands: [] as Array<{ name: string; ctx: Row; input: Row }> }))
const companyA = '1f000000-0000-4000-8000-00000000000a'
const companyB = '1f000000-0000-4000-8000-00000000000b'
const userA = '1f000000-0000-4000-8000-0000000000a1'
const userB = '1f000000-0000-4000-8000-0000000000b1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  const filters: Row = {}
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters[key] = value; return query },
    limit: () => query,
    maybeSingle: async () => ({ data: io.memberships.find(row => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null, error: null }),
  }
  return query
} } }))
vi.mock('@/lib/auth/systemAccountGuard', () => ({ isSystemAccountUserId: async () => false }))
vi.mock('@/lib/staff-api/http', () => ({
  staffApiJson: (body: unknown, init: ResponseInit = {}) => Response.json(body, init),
  withStaffApi: async (_request: NextRequest, _options: unknown, handler: (ctx: Row) => Promise<Response>) => {
    try { return await handler({ companyId: io.companyId, actorUserId: '1f000000-0000-4000-8000-0000000005a1', apiClientId: 'client', permissions: ['users.read', 'users.write'] }) }
    catch (error) { if (error instanceof ApiInputError) return Response.json({ error: { code: error.code } }, { status: error.status }); throw error }
  },
}))
vi.mock('@/lib/api/strictRequest', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { execute: () => Promise<Row> }) => ({ ...await input.execute(), replayed: false }),
}))
vi.mock('@/lib/tenant/staffCommands', () => {
  const command = (name: string) => async (ctx: Row, input: Row = {}) => { io.commands.push({ name, ctx, input }); return { ok: true } }
  return { changeStaffRole: command('changeStaffRole'), disableStaff: command('disableStaff'), reactivateStaff: command('reactivateStaff'),
    inviteStaff: command('inviteStaff'), listStaff: command('listStaff'), listStaffRoles: (ctx: Row) => { io.commands.push({ name: 'listStaffRoles', ctx, input: {} }); return { roles: [] } } }
})

type Handler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
const routes: Record<string, { method: string; load: () => Promise<Record<string, unknown>>; body: Row; command: string }> = {
  'PATCH users/[id]': { method: 'PATCH', load: () => import('@/app/api/v1/staff/users/[id]/route'), body: { role_key: 'company_admin' }, command: 'changeStaffRole' },
  'POST users/[id]/disable': { method: 'POST', load: () => import('@/app/api/v1/staff/users/[id]/disable/route'), body: { reason: 'x' }, command: 'disableStaff' },
  'POST users/[id]/enable': { method: 'POST', load: () => import('@/app/api/v1/staff/users/[id]/enable/route'), body: {}, command: 'reactivateStaff' },
}
const handlers: Record<string, Handler> = {}
let listUsers: (request: NextRequest) => Promise<Response>
let listRoles: (request: NextRequest) => Promise<Response>
beforeAll(async () => {
  for (const [name, route] of Object.entries(routes)) handlers[name] = (await route.load())[route.method] as Handler
  listUsers = (await import('@/app/api/v1/staff/users/route')).GET as unknown as typeof listUsers
  listRoles = (await import('@/app/api/v1/staff/roles/route')).GET as unknown as typeof listRoles
}, 120_000)
beforeEach(() => {
  io.commands = []
  io.memberships = [{ company_id: companyA, user_id: userA }, { company_id: companyB, user_id: userB }]
})

function call(name: string, userId: string) {
  return handlers[name](new NextRequest(`https://app.gridex.se/api/v1/staff/users/${userId}?company_id=${companyA}`, {
    method: routes[name].method, headers: { 'content-type': 'application/json', 'idempotency-key': 'two-tenant-s2-user-0001' }, body: JSON.stringify(routes[name].body),
  }), { params: Promise.resolve({ id: userId }) })
}

describe.each(Object.keys(routes))('/api/v1/staff/%s', name => {
  it('returns 404 to a company B client for a company A user and runs no staff command', async () => {
    io.companyId = companyB
    const response = await call(name, userA)
    expect(response.status).toBe(404)
    expect(io.commands).toEqual([])
  })
  it('runs the command in company B for a company B user (positive control)', async () => {
    io.companyId = companyB
    expect((await call(name, userB)).status).toBe(200)
    expect(io.commands).toEqual([expect.objectContaining({ name: routes[name].command, ctx: expect.objectContaining({ companyId: companyB }), input: expect.objectContaining({ userId: userB }) })])
  })
})

describe.each([['users', () => listUsers], ['roles', () => listRoles]] as const)('GET /api/v1/staff/%s', (path, handler) => {
  it('builds the list from the API client company, ignoring ?company_id', async () => {
    io.companyId = companyB
    await handler()(new NextRequest(`https://app.gridex.se/api/v1/staff/${path}`))
    expect(io.commands).toHaveLength(1)
    expect(io.commands[0].ctx).toMatchObject({ companyId: companyB })
  })
})
