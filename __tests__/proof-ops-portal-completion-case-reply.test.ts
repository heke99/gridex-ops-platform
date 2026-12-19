// finding: OPS-1711-16
// The general completion entry no longer accepts a "reply to case" type that
// would create a new generic case without the case being answered.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
const user = '00000000-0000-4000-8000-000000000001'
const session = '00000000-0000-4000-8000-000000000002'
const company = '00000000-0000-4000-8000-000000000003'
const customer = '00000000-0000-4000-8000-000000000004'
const attempt = '00000000-0000-4000-8000-000000000005'
const caseId = '00000000-0000-4000-8000-000000000006'
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  unstable_rethrow: (error: unknown) => { if ((error as Error)?.message === 'NEXT_REDIRECT') throw error },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: {
  getUser: async () => ({ data: { user: { id: user } }, error: null }),
  getClaims: async () => ({ data: { claims: { sub: user, session_id: session } }, error: null }),
} }) }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => ({ companyId: company, customerIds: [customer], requestResponseCustomerIds: [customer] }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { submitPortalCompletionAction } from '@/app/portal/komplettera/actions'

function form(type: string) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ intent_id: attempt, expected_company_id: company, customer_id: customer, completion_type: type, message: 'Svar' })) data.set(key, value)
  return data
}
const target = (type: string) => submitPortalCompletionAction(form(type)).then(() => null, (error: { url?: string }) => error.url ?? null)

beforeEach(() => { io.rpc.mockReset().mockResolvedValue({ data: { caseId }, error: null }) })

it('rejects case_reply before any case is created', async () => {
  const url = await target('case_reply')
  expect(url).toMatch(/^\/portal\/komplettera\?status=blocked/)
  expect(io.rpc).not.toHaveBeenCalled()
})

it('keeps the separate simple completion entry for an allowed type', async () => {
  expect(await target('missing_information')).toBe(`/portal/arenden/${caseId}`)
  expect(io.rpc).toHaveBeenCalledWith('gridex_submit_portal_completion_v1', expect.objectContaining({ p_type: 'missing_information', p_customer_id: customer }))
})
