// Two-tenant step 2: route handlers outside app/api.
// - GET /admin/navigation-mode: an admin of company B cannot select company A
//   (no selection cookie for A in any step, 409 for an explicit foreign choice).
// - GET /portal/fakturor/[id]/pdf and /underlag: the portal customer context of
//   company B never reads or streams a company A invoice (404, no storage read).
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  admin: { userId: '', companyId: '', isPlatformAdmin: false },
  memberships: [] as Array<{ companyId: string }>,
  portal: { companyId: '', customerIds: [] as string[] },
  invoices: [] as Row[],
  storage: [] as string[],
  rpc: [] as Array<{ name: string; args: Row }>,
}))
const companyA = '21000000-0000-4000-8000-00000000000a'
const companyB = '21000000-0000-4000-8000-00000000000b'
const customerA = '21000000-0000-4000-8000-0000000000c1'
const customerB = '21000000-0000-4000-8000-0000000000c2'
const invoiceA = '21000000-0000-4000-8000-0000000000a1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminAccess: async () => io.admin,
}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.admin }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  listOperationalCompaniesForUser: async () => io.memberships,
}))
vi.mock('@/lib/customer-portal/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({ ...io.portal, userId: 'portal-user', customerId: io.portal.customerIds[0] }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
      order: () => query, limit: () => query,
      maybeSingle: async () => ({ data: (table === 'customer_invoices' ? io.invoices : []).find(row => filters.every(filter => filter(row))) ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
    }
    return query
  },
  rpc: async (name: string, args: Row) => {
    io.rpc.push({ name, args })
    // Native: the invoice is read only inside (p_company_id, p_customer_ids).
    const hit = io.invoices.find(row => row.id === args.p_invoice_id && row.company_id === args.p_company_id && (args.p_customer_ids as string[]).includes(String(row.customer_id)))
    const body = Buffer.from('{"secret":"company A underlay"}')
    return hit ? { data: { kind: 'ready', bodyBase64: body.toString('base64'), sha256: (await import('node:crypto')).createHash('sha256').update(body).digest('hex') }, error: null } : { data: null, error: null }
  },
  storage: { from: (bucket: string) => ({ download: (path: string) => { io.storage.push(`${bucket}/${path}`); return { asStream: async () => ({ data: null, error: { statusCode: '404' } }) } } }) },
} }))

let navigation: (request: NextRequest) => Promise<Response>
let pdf: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>
let underlag: typeof pdf
beforeAll(async () => {
  navigation = (await import('@/app/admin/navigation-mode/route')).GET as unknown as typeof navigation
  pdf = (await import('@/app/portal/fakturor/[id]/pdf/route')).GET as unknown as typeof pdf
  underlag = (await import('@/app/portal/fakturor/[id]/underlag/route')).GET as unknown as typeof pdf
}, 120_000)
beforeEach(() => {
  io.admin = { userId: '21000000-0000-4000-8000-0000000005b1', companyId: companyB, isPlatformAdmin: false }
  io.memberships = [{ companyId: companyB }]
  io.portal = { companyId: companyB, customerIds: [customerB] }
  io.invoices = [{ id: invoiceA, company_id: companyA, customer_id: customerA, status: 'issued', invoice_number: 'A-SECRET-1' }]
  io.storage = []
  io.rpc = []
})

function selectionCookies(response: Response) {
  return response.headers.getSetCookie().filter(cookie => cookie.includes(companyA))
}

describe('GET /admin/navigation-mode', () => {
  it.each([null, 'clear-root', 'select'])('refuses an admin of company B choosing company A (cookie_step=%s) and sets no cookie for A', async step => {
    const url = new URL('https://ops.example.test/admin/navigation-mode')
    url.searchParams.set('mode', 'company')
    url.searchParams.set('company_id', companyA)
    if (step) { url.searchParams.set('cookie_step', step); url.searchParams.set('admin_company_id', companyA) }
    const response = await navigation(new NextRequest(url))
    expect(response.status).toBe(409)
    expect(selectionCookies(response)).toEqual([])
  })

  it('selects the own company B (positive control)', async () => {
    const response = await navigation(new NextRequest(`https://ops.example.test/admin/navigation-mode?mode=company&company_id=${companyB}&cookie_step=select&admin_company_id=${companyB}`))
    expect(response.status).toBe(307)
    expect(response.headers.getSetCookie().some(cookie => cookie.includes(companyB))).toBe(true)
  })
})

describe.each([['pdf', () => pdf], ['underlag', () => underlag]] as const)('GET /portal/fakturor/[id]/%s', (_name, handler) => {
  it('returns 404 to a company B portal customer for a company A invoice and reads no file', async () => {
    const response = await handler()(new Request(`https://portal.example.test/portal/fakturor/${invoiceA}`), { params: Promise.resolve({ id: invoiceA }) })
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('company A')
    expect(io.storage).toEqual([])
    for (const call of io.rpc) expect(call.args).toMatchObject({ p_company_id: companyB, p_customer_ids: [customerB] })
  })
})
