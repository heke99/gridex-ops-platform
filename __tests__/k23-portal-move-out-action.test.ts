// finding: K23
// Kundportalens serveråtgärd för egen utflyttsanmälan: identiteten och
// sessionen kommer från inloggningen, tenant och kund måste vara kundens egna,
// datumet valideras på servern och kvittot är det länkade ärendet.
import { beforeEach, expect, it, vi } from 'vitest'

const id = (n: number) => `6b230001-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), userId = id(3), sessionId = id(4), attempt = id(5), caseId = id(6)
const siteId = id(7), contractId = id(8)
const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  user: true,
  ownedCustomers: undefined as string[] | undefined,
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }) }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: io.redirect, unstable_rethrow: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: io.user ? { id: userId } : null }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: userId, session_id: sessionId } }, error: null }),
    },
  }),
}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId], requestResponseCustomerIds: io.ownedCustomers }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { submitPortalMoveOutAction } from '@/app/portal/anlaggningar/actions'

beforeEach(() => { io.rpc.mockReset(); io.user = true; io.ownedCustomers = [customerId] })

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    expected_company_id: companyId, customer_id: customerId, site_id: siteId, contract_id: contractId,
    intent_id: attempt, requested_move_out_date: '2027-01-15', reason: 'Flyttar till Malmö', ...fields,
  })) data.set(key, value)
  return data
}
async function submit(fields: Record<string, string> = {}) {
  try {
    await submitPortalMoveOutAction(form(fields))
  } catch (error) {
    return new URL((error as { to: string }).to, 'https://portal.example.invalid')
  }
  throw new Error('expected redirect')
}

it('K23: skickar kundens egen anmälan med inloggad användare och session och öppnar ärendet', async () => {
  io.rpc.mockResolvedValueOnce({ data: { caseId, receipt: 'completion_x', replayed: false }, error: null })
  const to = await submit({ user_id: id(99) })
  expect(io.rpc).toHaveBeenCalledWith('gridex_submit_portal_move_out_v1', {
    p_company_id: companyId, p_customer_id: customerId, p_user_id: userId, p_session_id: sessionId,
    p_attempt_id: attempt, p_site_id: siteId, p_contract_id: contractId,
    p_requested_move_out_date: '2027-01-15', p_reason: 'Flyttar till Malmö',
  })
  expect(to.pathname).toBe(`/portal/arenden/${caseId}`)
})

it.each([
  ['annan tenant', { expected_company_id: id(50) }],
  ['annan kund', { customer_id: id(51) }],
])('K23: %s skrivs aldrig', async (_label, fields) => {
  const to = await submit(fields)
  expect(io.rpc).not.toHaveBeenCalled()
  expect(to.pathname).toBe('/portal/anlaggningar')
  expect(to.searchParams.get('move_out')).toBe('blocked')
})

it.each([
  ['ogiltigt datum', { requested_move_out_date: '2027-02-30' }, 'date'],
  ['saknat datum', { requested_move_out_date: '' }, 'date'],
  ['ogiltig anläggning', { site_id: 'site-1' }, 'invalid'],
  ['ogiltigt försök', { intent_id: 'x' }, 'invalid'],
  ['ogiltigt avtal', { contract_id: 'contract' }, 'invalid'],
])('K23: %s valideras på servern före skrivning', async (_label, fields, reason) => {
  const to = await submit(fields)
  expect(io.rpc).not.toHaveBeenCalled()
  expect(to.searchParams.get('move_out')).toBe('blocked')
  expect(to.searchParams.get('reason')).toBe(reason)
})

it.each([
  ['portal_move_out_date_invalid', 'date'],
  ['portal_move_out_attempt_conflict', 'attempt'],
  ['portal_move_out_active_submission_conflict', 'conflict'],
  ['move_out_already_active', 'conflict'],
  ['portal_move_out_forbidden', 'invalid'],
])('K23: databasens avslag %s visas som %s utan ärende', async (message, reason) => {
  io.rpc.mockResolvedValueOnce({ data: null, error: { message } })
  const to = await submit()
  expect(to.pathname).toBe('/portal/anlaggningar')
  expect(to.searchParams.get('reason')).toBe(reason)
  expect(to.searchParams.get('site_id')).toBe(siteId)
})

it('K23: utan inloggning skickas kunden till inloggningen', async () => {
  io.user = false
  const to = await submit()
  expect(to.pathname).toBe('/login')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('K23: anmälan utan valt avtal skickar null, aldrig en tom sträng', async () => {
  io.rpc.mockResolvedValueOnce({ data: { caseId }, error: null })
  await submit({ contract_id: '' })
  expect(io.rpc.mock.calls[0][1]).toMatchObject({ p_contract_id: null })
})

it.each([[], [id(80)], undefined].map(owners => ({ owners })))('PROD-218: aktuellt ägarskap för rätt kund krävs före RPC', async ({ owners }) => {
  io.ownedCustomers = owners
  io.rpc.mockResolvedValueOnce({ data: { caseId }, error: null })
  const to = await submit({ role: 'owner' })
  expect(io.rpc).not.toHaveBeenCalled()
  expect(to.pathname).toBe('/portal/anlaggningar')
  expect(to.searchParams.get('move_out')).toBe('blocked')
  expect(to.searchParams.get('reason')).toBe('permission')
})
