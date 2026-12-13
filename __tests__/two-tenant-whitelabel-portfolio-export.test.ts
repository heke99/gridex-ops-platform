// Two-tenant matrix ADM-09: /admin/whitelabel/portfolio/export takes platform and
// company from the query string. The route only exports a company that the
// (membership-checked) platform overview lists; the overview RPC is simulated at
// the session-client boundary with its database rule (caller must be a member
// of the platform). A white-label admin of platform B gets no CSV for a
// company of platform A, whether B names its own platform or platform A.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  userId: '',
  memberships: {} as Record<string, string[]>,
  platformCompanies: {} as Record<string, string[]>,
  rpc: [] as Array<{ name: string; args: Row }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageAccess: async () => ({ userId: io.userId, companyId: null, roles: [], permissions: ['whitelabel.read'], isPlatformAdmin: false }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      if (name === 'gridex_whitelabel_portfolio_overview') {
        const platform = String(args.p_white_label_platform_id)
        if (!(io.memberships[io.userId] ?? []).includes(platform)) {
          return { data: null, error: { code: '42501', message: 'whitelabel_platform_access_denied' } }
        }
        return { data: (io.platformCompanies[platform] ?? []).map(companyId => ({ company_id: companyId, company_name: companyId })), error: null }
      }
      if (name === 'gridex_customer_portfolio_summary' || name === 'gridex_customer_portfolio_forecast') {
        return { data: [], error: null }
      }
      throw new Error(`Unexpected synthetic RPC ${name}`)
    },
  }),
}))

const platformA = '09000000-0000-4000-8000-0000000000a0'
const platformB = '09000000-0000-4000-8000-0000000000b0'
const companyA = '09000000-0000-4000-8000-00000000000a'
const companyB = '09000000-0000-4000-8000-00000000000b'
const userA = '09000000-0000-4000-8000-0000000000a1'
const userB = '09000000-0000-4000-8000-0000000000b1'

let GET: typeof import('@/app/admin/whitelabel/portfolio/export/route').GET
beforeAll(async () => {
  ({ GET } = await import('@/app/admin/whitelabel/portfolio/export/route'))
}, 120_000)

beforeEach(() => {
  io.rpc = []
  io.memberships = { [userA]: [platformA], [userB]: [platformB] }
  io.platformCompanies = { [platformA]: [companyA], [platformB]: [companyB] }
})

function exportAs(userId: string, platform: string, company: string) {
  io.userId = userId
  return GET(new NextRequest(`https://ops.example.test/admin/whitelabel/portfolio/export?platform=${platform}&company=${company}&month=2026-11`))
}

const portfolioReads = () => io.rpc.filter(call => call.name.startsWith('gridex_customer_portfolio_'))

describe('ADM-09 white-label portfolio export', () => {
  it('returns 404 to a platform B admin naming its own platform and a company of platform A', async () => {
    const response = await exportAs(userB, platformB, companyA)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(portfolioReads()).toEqual([])
  })

  it('exports nothing to a platform B admin naming platform A and its company', async () => {
    await expect(exportAs(userB, platformA, companyA)).rejects.toMatchObject({ code: '42501' })
    expect(portfolioReads()).toEqual([])
  })

  it('exports the CSV of company A to a platform A admin (positive control)', async () => {
    const response = await exportAs(userA, platformA, companyA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain(`kundportfolj-${companyA}-2026-11.csv`)
    expect(portfolioReads().map(call => call.args.p_company_id)).toEqual([companyA, companyA])
  })
})
