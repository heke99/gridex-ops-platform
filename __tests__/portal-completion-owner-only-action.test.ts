// H36 F013: the completion action in Mina sidor sends nothing for a billing or
// viewer account and tells the customer who may change the data. The database
// rule (20261219460000) is the final check; this is the friendly early answer.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), ownerIds: [] as string[] }))
const user = '00000000-0000-4000-8000-0000000000a1'
const session = '00000000-0000-4000-8000-0000000000a2'
const company = '00000000-0000-4000-8000-0000000000a3'
const customer = '00000000-0000-4000-8000-0000000000a4'
const attempt = '00000000-0000-4000-8000-0000000000a5'
const caseId = '00000000-0000-4000-8000-0000000000a6'
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  unstable_rethrow: (error: unknown) => { if ((error as Error)?.message === 'NEXT_REDIRECT') throw error },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: {
  getUser: async () => ({ data: { user: { id: user } }, error: null }),
  getClaims: async () => ({ data: { claims: { sub: user, session_id: session } }, error: null }),
} }) }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => ({
  companyId: company, customerIds: [customer], requestResponseCustomerIds: io.ownerIds,
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { submitPortalCompletionAction } from '@/app/portal/komplettera/actions'
import { PORTAL_COMPLETION_OWNER_ONLY_MESSAGE, sanitizePortalCompletionBlockedFlash } from '@/lib/customer-portal/completionFlash'

function form() {
  const data = new FormData()
  for (const [key, value] of Object.entries({ intent_id: attempt, expected_company_id: company, customer_id: customer,
    completion_type: 'contact_update', phone: '0701234567' })) data.set(key, value)
  return data
}
const target = () => submitPortalCompletionAction(form()).then(() => null, (error: { url?: string }) => error.url ?? null)

beforeEach(() => { io.rpc.mockReset().mockResolvedValue({ data: { caseId }, error: null }); io.ownerIds = [] })

it('stops a billing or viewer account before anything is sent', async () => {
  const url = await target()
  expect(url).toMatch(/^\/portal\/komplettera\?status=blocked/)
  expect(new URL(url!, 'https://x').searchParams.get('message')).toBe(PORTAL_COMPLETION_OWNER_ONLY_MESSAGE)
  expect(io.rpc).not.toHaveBeenCalled()
})

it('lets the owner send', async () => {
  io.ownerIds = [customer]
  expect(await target()).toBe(`/portal/arenden/${caseId}`)
  expect(io.rpc).toHaveBeenCalledWith('gridex_submit_portal_completion_v1', expect.objectContaining({ p_customer_id: customer }))
})

it('shows the owner message when the database refuses the role', async () => {
  io.ownerIds = [customer]
  io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'portal_intake_owner_required' } })
  const url = await target()
  expect(new URL(url!, 'https://x').searchParams.get('message')).toBe(PORTAL_COMPLETION_OWNER_ONLY_MESSAGE)
})

it('the page keeps the owner message when it reads the flash', () => {
  expect(sanitizePortalCompletionBlockedFlash(PORTAL_COMPLETION_OWNER_ONLY_MESSAGE)).toBe(PORTAL_COMPLETION_OWNER_ONLY_MESSAGE)
  expect(PORTAL_COMPLETION_OWNER_ONLY_MESSAGE).not.toMatch(/owner|role|portal_/i)
})
