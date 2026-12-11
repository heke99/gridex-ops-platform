// AUD-API-2026-12-02 F7: GET /api/v1/staff/users documents page 1..1 000 000. listStaff reads
// with count=exact and .range(); PostgREST answers an offset past the last row with 416
// PGRST103 "Requested range not satisfiable", which surfaced as 500 internal_error. A page past
// the end is an empty page with the true total and has_more=false.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY = '0000000a-0000-4000-8000-000000000000'
const io = vi.hoisted(() => ({ memberships: [] as Row[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string, _columns: string, options?: { count?: string; head?: boolean }) => {
    if (table !== 'company_memberships') throw new Error(`unexpected table ${table}`)
    const filters: Array<[string, unknown]> = [['company_id', companyId]]
    const excluded: Array<[string, string[]]> = []
    let range: [number, number] | null = null
    const rows = () => io.memberships.filter(row => filters.every(([key, value]) => row[key] === value)
      && excluded.every(([key, values]) => !values.includes(String(row[key]))))
    const builder = {
      eq(key: string, value: unknown) { filters.push([key, value]); return builder },
      not(key: string, operator: string, value: string) {
        if (operator !== 'in') throw new Error(`unexpected not operator ${operator}`)
        excluded.push([key, value.replace(/^\(|\)$/g, '').split(',')])
        return builder
      },
      order() { return builder },
      range(from: number, to: number) { range = [from, to]; return builder },
      then(resolve: (value: unknown) => unknown) {
        const all = rows()
        const count = options?.count === 'exact' ? all.length : null
        if (options?.head) return Promise.resolve({ data: null, count, error: null }).then(resolve)
        // PostgREST: with an exact count, an offset past the total is 416 PGRST103.
        if (range && count !== null && range[0] > 0 && range[0] >= count) {
          return Promise.resolve({ data: null, count: null, error: { code: 'PGRST103', message: 'Requested range not satisfiable', details: `An offset of ${range[0]} was requested, but there are only ${count} rows.` } }).then(resolve)
        }
        return Promise.resolve({ data: range ? all.slice(range[0], range[1] + 1) : all, count, error: null }).then(resolve)
      },
    }
    return builder
  },
}))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: () => ({ unscoped: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }),
}))
vi.mock('@/lib/staff-api/http', async (original) => {
  const actual = await original<typeof import('@/lib/staff-api/http')>()
  return {
    ...actual,
    withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Row) => Promise<Response>) => {
      try {
        return await handler({ companyId: COMPANY, actorUserId: '0000057a-0000-4000-8000-000000000000', apiClientId: '00000ca1-0000-4000-8000-000000000000', permissions: ['users.read'], startedAt: Date.now() })
      } catch (error) { return actual.staffApiError(error) }
    },
  }
})

import { getStaffUsers } from '@/lib/staff-api/userHandlers'
import { CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID } from '@/lib/auth/systemAccounts'

const list = (query: string) => getStaffUsers(new NextRequest(`https://ops.example.invalid/api/v1/staff/users?${query}`))
const member = (index: number, status = 'active') => ({
  company_id: COMPANY, user_id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, role_key: 'company_admin',
  membership_role: 'admin', status, invited_email: null, invited_at: null, accepted_at: null, disabled_at: null,
})

beforeEach(() => {
  // The purge system actor has a membership for traceability but is never listed or counted.
  io.memberships = [member(1), member(2), member(3, 'disabled'), { ...member(4), user_id: CUSTOMER_DATA_PURGE_SYSTEM_ACCOUNT_ID }]
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('GET /api/v1/staff/users past the last page', () => {
  it('returns an empty page with the real total instead of 500', async () => {
    const response = await list('page=5&page_size=2')
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([])
    expect(body.pagination).toEqual({ page: 5, page_size: 2, total: 3, has_more: false })
  })

  it('keeps the status filter in the total of an empty page', async () => {
    const body = await (await list('page=2&page_size=25&status=disabled')).json()
    expect(body.pagination).toEqual({ page: 2, page_size: 25, total: 1, has_more: false })
  })

  it('an in-range page is unchanged', async () => {
    const body = await (await list('page=2&page_size=2')).json()
    expect(body.data).toHaveLength(1)
    expect(body.pagination).toEqual({ page: 2, page_size: 2, total: 3, has_more: false })
  })
})
