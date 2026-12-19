// H36 F012: the document relations route returns the customer's outbound requests,
// switch requests, grid owner requests and the document audit log. That is customer
// data, so poa.read alone must not open it; customers.read is required. The guard is
// evaluated with the real permission rule (accessModel) on the route's requirement.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  tenantContext: vi.fn(),
  gridOwner: vi.fn(async () => []),
  outbound: vi.fn(async () => []),
  switches: vi.fn(async () => []),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ from: () => ({ select: () => {
  const q: Record<string, unknown> = {}
  for (const name of ['eq', 'in', 'or', 'order', 'limit']) q[name] = () => q
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve)
  return q
} }) }) }))
vi.mock('@/lib/admin/apiGuards', async importOriginal => {
  const { NextResponse } = await import('next/server')
  const { hasPermissionRequirement: allowed } = await import('@/lib/admin/accessModel')
  return {
    ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
    requireAdminApiAccess: async (required: string[] | PermissionRequirement) => {
      const requirement = Array.isArray(required) ? { anyOf: required } : required
      if (!allowed(io.permissions, requirement)) return { response: NextResponse.json({ error: 'Saknar behörighet' }, { status: 403 }) }
      return { guard: { userId: 'u', companyId: 'company-a', roles: [], permissions: io.permissions, isPlatformAdmin: false, isAdmin: true }, response: null }
    },
  }
})
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: io.tenantContext }))
vi.mock('@/lib/cis/db', () => ({ listGridOwnerDataRequestsByCustomerId: io.gridOwner, listOutboundRequestsByCustomerId: io.outbound }))
vi.mock('@/lib/operations/db', () => ({ listSupplierSwitchRequestsByCustomerId: io.switches }))

import { GET } from '@/app/api/admin/customer-documents/relations/route'

const request = () => new NextRequest('https://ops.example.test/api/admin/customer-documents/relations?customerId=customer-a')

beforeEach(() => {
  vi.clearAllMocks()
  io.tenantContext.mockResolvedValue({ companyId: 'company-a' })
})

describe('F012: document relations need customer read', () => {
  it('refuses a role that only holds poa.read and reads nothing', async () => {
    io.permissions = ['poa.read']
    const response = await GET(request())
    expect(response.status).toBe(403)
    expect(io.tenantContext).not.toHaveBeenCalled()
    expect(io.outbound).not.toHaveBeenCalled()
  })

  it('still answers a role with customer read, with or without poa.read', async () => {
    for (const permissions of [['customers.read'], ['customers.read', 'poa.read']]) {
      io.permissions = permissions
      const response = await GET(request())
      expect(response.status).toBe(200)
    }
    expect(io.outbound).toHaveBeenCalledWith('customer-a', { companyId: 'company-a' })
  })
})
