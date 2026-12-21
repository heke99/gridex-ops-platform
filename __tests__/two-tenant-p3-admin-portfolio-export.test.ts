// two-tenant matrix: ADM-08
// /admin/analytics/portfolio/export with the REAL SQL functions. The route,
// getCustomerPortfolio and portfolioMonthsCsv are real; the session client runs
// gridex_customer_portfolio_summary / _forecast from the captured schema in
// PGlite as the authenticated user (helpers/twoTenantNativeSql), so
// gridex_customer_portfolio_assert_read (gridex_can_read_company) and the
// company-filtered monthly aggregation run as SQL. Company A has three powers of
// attorney requested in 2026-11, company B one.
// Observed for B's admin: the CSV is computed for company B only (1 POA
// requested in 2026-11, never A's 3); expected_company_id naming A gives 409
// before any SQL read; the SQL function itself refuses company A to B's admin.
// Stubbed: the session guard (B's / A's admin context).
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { callNative, nativeClient, seedTwoTenants, type NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(10), companyB = id(11), adminA = id(101), adminB = id(111)

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  userId: '',
  companyId: null as string | null,
  calls: [] as NativeCall[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageKeyAccess: async () => ({
    userId: io.userId, email: null, companyId: io.companyId, roles: ['company_admin'], isAdmin: true, isPlatformAdmin: false, permissions: ['analytics.read'],
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => nativeClient(() => io.db, () => ({ role: 'authenticated', userId: io.userId }), io.calls),
}))

let GET: typeof import('@/app/admin/analytics/portfolio/export/route').GET

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await seedTwoTenants(io.db, { companyA, companyB, adminA, adminB }, [])
  await io.db.exec(`set session_replication_role = replica;
-- En fullmakt gäller alltid en kund i samma bolag (customer_id är NOT NULL i produktionen).
insert into public.customers(id, company_id, full_name, status) values ('${id(301)}', '${companyA}', 'Synthetic A', 'active'),
  ('${id(311)}', '${companyB}', 'Synthetic B', 'active');
insert into public.powers_of_attorney(id, company_id, customer_id, status, created_at)
  values ('${id(201)}', '${companyA}', '${id(301)}', 'requested', '2026-11-05T10:00:00Z'), ('${id(202)}', '${companyA}', '${id(301)}', 'requested', '2026-11-06T10:00:00Z'),
         ('${id(203)}', '${companyA}', '${id(301)}', 'requested', '2026-11-07T10:00:00Z'), ('${id(211)}', '${companyB}', '${id(311)}', 'requested', '2026-11-05T10:00:00Z');
set session_replication_role = origin;`)
  ;({ GET } = await import('@/app/admin/analytics/portfolio/export/route'))
}, 300_000)

afterAll(async () => { await io.db?.close() })
beforeEach(() => { io.calls.length = 0 })

function exportAs(userId: string, companyId: string, query = '') {
  io.userId = userId; io.companyId = companyId
  return GET(new NextRequest(`https://ops.example.test/admin/analytics/portfolio/export?month=2026-11${query}`))
}
/** fullmakter_begarda of the 2026-11 outcome row: the last "utfall" row, as the
 * 12-month period ends at the exported month. (PGlite returns dates as Date
 * objects, so the manad cell is not the ISO string PostgREST would send.) */
function poaRequestedInNovember(csv: string) {
  const [header, ...lines] = csv.replace(/^\uFEFF/, '').split('\n').map(line => line.split(';'))
  const outcome = lines.filter(cells => cells[header.indexOf('typ')] === 'utfall')
  expect(outcome).toHaveLength(12)
  return outcome.at(-1)?.[header.indexOf('fullmakter_begarda')]
}

describe('ADM-08 admin customer portfolio export (native SQL)', () => {
  it('computes the CSV for company B only for the admin of company B', async () => {
    const response = await exportAs(adminB, companyB)
    expect(response.status).toBe(200)
    expect(poaRequestedInNovember(await response.text())).toBe('1')
    expect(io.calls.map(call => [call.name, call.args.p_company_id, call.result?.error ?? null])).toEqual([
      ['gridex_customer_portfolio_summary', companyB, null],
      ['gridex_customer_portfolio_forecast', companyB, null],
    ])
  })

  it('refuses with 409 when expected_company_id names company A; no SQL read runs', async () => {
    const response = await exportAs(adminB, companyB, `&expected_company_id=${companyA}`)
    expect(response.status).toBe(409)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.calls).toEqual([])
  })

  it('refuses the company A portfolio read itself to the admin of company B (defense in depth)', async () => {
    const result = await callNative(io.db, { role: 'authenticated', userId: adminB }, 'gridex_customer_portfolio_summary',
      { p_company_id: companyA, p_from: '2025-12-01', p_to: '2026-11-01' })
    expect(result.data).toBeNull()
    expect(result.error?.code).toBe('42501')
  })

  it('computes company A\'s CSV for the admin of company A (positive control)', async () => {
    const response = await exportAs(adminA, companyA, `&expected_company_id=${companyA}`)
    expect(response.status).toBe(200)
    expect(poaRequestedInNovember(await response.text())).toBe('3')
  })
})
