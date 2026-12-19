// Samlad åtgärdsplan 2026-12-19, row 13v: Mina fullmakter in the customer
// portal. The list shows the staff status rule (poaValidityStatus); revoking is
// allowed only for a fullmakt of a customer the session owns in its company and
// goes through the shared revocation command as the customer. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

type Row = Record<string, unknown>
type Filter = [string, string, unknown]
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  reads: [] as Array<{ company: string; table: string; filters: Filter[] }>,
  rpc: null as unknown as ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>,
  context: null as unknown as Row,
  user: { id: '' } as { id: string } | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (...args: unknown[]) => io.rpc(...args) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: io.user }, error: null }) } }) }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => io.context }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, table: string) => {
    const read = { company, table, filters: [] as Filter[] }
    io.reads.push(read)
    const rows = () => (io.tables[table] ?? []).filter((row) => row.company_id === company).filter((row) => read.filters.every(([op, column, value]) =>
      op === 'eq' ? row[column] === value : op === 'in' ? (value as unknown[]).includes(row[column]) : true))
    const query: Record<string, unknown> = {}
    query.eq = (column: string, value: unknown) => { read.filters.push(['eq', column, value]); return query }
    query.in = (column: string, value: unknown) => { read.filters.push(['in', column, value]); return query }
    query.order = () => query
    query.limit = () => query
    query.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve)
    return query
  },
}))

import { listPortalPowersOfAttorney, revokePortalPowerOfAttorney } from '@/lib/customer-portal/portalPowersOfAttorney'
import { revokePortalPowerOfAttorneyAction } from '@/app/portal/fullmakter/actions'
import PortalPowersOfAttorneyPage from '@/app/portal/fullmakter/page'

const A = 'a0000000-0000-4000-8000-000000000001', B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001', CUSTOMER_A2 = 'c0000000-0000-4000-8000-000000000003'
const CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const SITE_A = 'd0000000-0000-4000-8000-000000000001'
const POA_VALID = 'f0000000-0000-4000-8000-000000000001', POA_REVOKED = 'f0000000-0000-4000-8000-000000000002'
const POA_UPCOMING = 'f0000000-0000-4000-8000-000000000003', POA_B = 'f0000000-0000-4000-8000-000000000004'
const POA_A2 = 'f0000000-0000-4000-8000-000000000005'
const USER = 'e0000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-12-19T12:00:00Z')

const poa = (id: string, company: string, customer: string, extra: Row = {}): Row => ({ id, company_id: company, customer_id: customer,
  customer_site_id: SITE_A, status: 'signed', signed_at: '2026-12-01T10:00:00Z', accepted_at: '2026-12-01T10:00:00Z',
  valid_from: '2026-12-01', valid_to: '2035-11-30', signed_scope_snapshot: ['supplier_switch'], power_of_attorney_reference: `POA-${id.slice(-1)}`,
  created_at: '2026-12-01T10:00:00Z', ...extra })

beforeEach(() => {
  io.reads.length = 0
  io.user = { id: USER }
  io.rpc = vi.fn(async (...args: unknown[]) => ({ data: { power_of_attorney_id: (args[1] as Row).p_power_of_attorney_id, status: 'revoked', revoked_at: '2026-12-19T12:00:00Z', replayed: false }, error: null }))
  io.tables = {
    powers_of_attorney: [
      poa(POA_VALID, A, CUSTOMER_A),
      poa(POA_REVOKED, A, CUSTOMER_A, { status: 'revoked', revoked_at: '2026-12-10T10:00:00Z' }),
      poa(POA_UPCOMING, A, CUSTOMER_A, { valid_from: '2030-01-15', valid_to: '2031-01-14' }),
      poa(POA_A2, A, CUSTOMER_A2),
      poa(POA_B, B, CUSTOMER_B),
    ],
    customer_sites: [{ id: SITE_A, company_id: A, customer_id: CUSTOMER_A, site_name: 'Villan', street: 'Testgatan 1', city: 'Teststad', facility_id: '735999' }],
  }
  // The session owns CUSTOMER_A; CUSTOMER_A2 is linked with a read-only account.
  io.context = { companyId: A, customerIds: [CUSTOMER_A, CUSTOMER_A2], requestResponseCustomerIds: [CUSTOMER_A] }
})

describe('listing the portal customer\'s fullmakter', () => {
  it('shows only the session company\'s fullmakter with the staff status rule and revocation only for owned, revocable ones', async () => {
    const items = await listPortalPowersOfAttorney(io.context as never, NOW)
    expect(items.map((item) => [item.id, item.state, item.stateLabel, item.canRevoke])).toEqual([
      [POA_VALID, 'valid', 'Giltig', true],
      [POA_REVOKED, 'revoked', 'Återkallad', false],
      [POA_UPCOMING, 'upcoming', 'Kommande', true],
      [POA_A2, 'valid', 'Giltig', false],
    ])
    expect(items[0]).toMatchObject({ periodLabel: '2026-12-01 – 2035-11-30', siteLabel: 'Villan · Testgatan 1, Teststad · anläggnings-id 735999' })
    expect(items[0].purposes[0]).toContain('Byta elleverantör')
    expect(io.reads.every((read) => read.company === A)).toBe(true)
  })

  it('a session in company B never sees company A', async () => {
    io.context = { companyId: B, customerIds: [CUSTOMER_B], requestResponseCustomerIds: [CUSTOMER_B] }
    expect((await listPortalPowersOfAttorney(io.context as never, NOW)).map((item) => item.id)).toEqual([POA_B])
  })

  it('a session without a company or customers reads nothing', async () => {
    expect(await listPortalPowersOfAttorney({ companyId: null, customerIds: [CUSTOMER_A] }, NOW)).toEqual([])
    expect(io.reads).toEqual([])
  })
})

describe('revoking from the portal', () => {
  it('revokes an owned fullmakt through the shared command as the customer', async () => {
    const result = await revokePortalPowerOfAttorney({ context: io.context as never, portalUserId: USER, powerOfAttorneyId: POA_VALID, reason: 'Vill inte längre' })
    expect(result).toEqual({ powerOfAttorneyId: POA_VALID, revokedAt: '2026-12-19T12:00:00Z', replayed: false })
    expect(io.rpc).toHaveBeenCalledWith('gridex_revoke_power_of_attorney_v1', {
      p_company_id: A, p_customer_id: CUSTOMER_A, p_power_of_attorney_id: POA_VALID, p_actor_kind: 'customer',
      p_actor_user_id: USER, p_reason: 'Vill inte längre', p_request_id: `portal-poa-revocation:${POA_VALID}`,
    })
  })

  it.each([
    ['another company\'s fullmakt', POA_B],
    ['a fullmakt of a customer the session only reads', POA_A2],
    ['an unknown fullmakt', 'f0000000-0000-4000-8000-000000000099'],
  ])('refuses %s before the command is called', async (_name, id) => {
    await expect(revokePortalPowerOfAttorney({ context: io.context as never, portalUserId: USER, powerOfAttorneyId: id }))
      .rejects.toMatchObject({ code: 'poa_not_found' })
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('a session in company B cannot revoke company A\'s fullmakt even when it names A\'s customer', async () => {
    io.context = { companyId: B, customerIds: [CUSTOMER_B, CUSTOMER_A], requestResponseCustomerIds: [CUSTOMER_B, CUSTOMER_A] }
    await expect(revokePortalPowerOfAttorney({ context: io.context as never, portalUserId: USER, powerOfAttorneyId: POA_VALID }))
      .rejects.toMatchObject({ code: 'poa_not_found' })
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('the action requires explicit confirmation and a signed-in user, and reports the outcome', async () => {
    const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
    const target = async (values: Record<string, string>) => {
      try { await revokePortalPowerOfAttorneyAction(form(values)) } catch (error) { return (error as { to?: string }).to }
      throw new Error('expected a redirect')
    }
    expect(await target({ power_of_attorney_id: POA_VALID })).toBe('/portal/fullmakter?aterkallelse=bekrafta')
    expect(io.rpc).not.toHaveBeenCalled()
    expect(await target({ power_of_attorney_id: 'x', confirm: 'ja' })).toBe('/portal/fullmakter?aterkallelse=saknas')
    expect(await target({ power_of_attorney_id: POA_B, confirm: 'ja' })).toBe('/portal/fullmakter?aterkallelse=saknas')
    expect(await target({ power_of_attorney_id: POA_VALID, confirm: 'ja' })).toBe('/portal/fullmakter?aterkallelse=klar')
    io.rpc = vi.fn(async () => ({ data: null, error: { message: 'power_of_attorney_ended' } }))
    expect(await target({ power_of_attorney_id: POA_VALID, confirm: 'ja' })).toBe('/portal/fullmakter?aterkallelse=avslutad')
    io.user = null
    expect(await target({ power_of_attorney_id: POA_VALID, confirm: 'ja' })).toBe('/login?next=%2Fportal%2Ffullmakter')
  })
})

describe('the Mina fullmakter page', () => {
  it('renders the statuses and a revocation form only for revocable, owned fullmakter', async () => {
    const html = renderToStaticMarkup(await PortalPowersOfAttorneyPage({ searchParams: Promise.resolve({ aterkallelse: 'klar' }) }))
    expect(html).toContain('Mina fullmakter')
    expect(html).toContain('Fullmakten är återkallad.')
    expect(html).toContain('Återkallad')
    expect(html).toContain('Kommande')
    expect(html.match(/name="power_of_attorney_id"/g)).toHaveLength(2)
    expect(html).toContain(`value="${POA_VALID}"`)
    expect(html).toContain(`value="${POA_UPCOMING}"`)
    expect(html).not.toContain(`value="${POA_A2}"`)
    expect(html).not.toContain(POA_B)
  })
})
