// scenario: K18, K19, K20
// The portal completion server action: an empty form writes nothing and says
// what to do (K18); a failed command keeps the same attempt id in the redirect
// so the customer's natural retry is replayed by the database instead of
// creating a second completion (K19/K20); success opens the linked case.
import { beforeEach, expect, it, vi } from 'vitest'

const id = (n: number) => `5c3e0018-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), userId = id(3), sessionId = id(4), attempt = id(5), caseId = id(6)
const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  redirect: vi.fn((to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { to }) }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: io.redirect, unstable_rethrow: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: userId } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: userId, session_id: sessionId } }, error: null }),
    },
  }),
}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId], requestResponseCustomerIds: [customerId] }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { submitPortalCompletionAction } from '@/app/portal/komplettera/actions'

beforeEach(() => { io.rpc.mockReset() })

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ expected_company_id: companyId, customer_id: customerId, intent_id: attempt, ...fields })) {
    data.set(key, value)
  }
  return data
}
async function submit(fields: Record<string, string>) {
  try {
    await submitPortalCompletionAction(form(fields))
  } catch (error) {
    return new URL((error as { to: string }).to, 'https://portal.example.invalid')
  }
  throw new Error('expected redirect')
}

it('K18: an empty form writes nothing and asks for at least one field', async () => {
  const to = await submit({ message: '   ' })
  expect(io.rpc).not.toHaveBeenCalled()
  expect(to.pathname).toBe('/portal/komplettera')
  expect(to.searchParams.get('message')).toBe('Fyll i minst en uppgift')
  expect(to.searchParams.get('attempt')).toBe(attempt)
})

it('K19/K20: a failed command keeps the attempt id so the retry is the same command', async () => {
  io.rpc.mockResolvedValueOnce({ data: null, error: { message: 'synthetic' } })
  const failed = await submit({ facility_id: '735999000000000010' })
  expect(failed.searchParams.get('status')).toBe('blocked')
  expect(failed.searchParams.get('attempt')).toBe(attempt)
  expect(failed.searchParams.get('message')).toBe('Uppgifterna kunde inte skickas just nu. Försök igen om en stund.')

  io.rpc.mockResolvedValueOnce({ data: { caseId }, error: null })
  const done = await submit({ intent_id: failed.searchParams.get('attempt')!, facility_id: '735999000000000010' })
  expect(done.pathname).toBe(`/portal/arenden/${caseId}`)
  expect(io.rpc).toHaveBeenCalledTimes(2)
  expect(io.rpc.mock.calls.map(call => call[1].p_attempt_id)).toEqual([attempt, attempt])
  expect(io.rpc.mock.calls[1][1]).toMatchObject({ p_company_id: companyId, p_customer_id: customerId, p_user_id: userId, p_session_id: sessionId })
})

it('refuses a foreign company before any write', async () => {
  const to = await submit({ expected_company_id: id(9), facility_id: '1' })
  expect(io.rpc).not.toHaveBeenCalled()
  expect(to.searchParams.get('customer')).toBeNull()
})
