// ediel-defect: E-FEL-MOTTAGARE-208
// The resolver marks "no company behind the ombud has this NAD+DO" only when the complete,
// active identity set is empty. Any company holding the id keeps the existing hold without the mark.
import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]>, identity: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn(), from: (table: string) => {
  const q: Record<string, unknown> = { select: () => q, order: () => q, in: () => q, is: () => q, or: () => q, limit: () => q, abortSignal: () => q, maybeSingle: () => q, eq: () => q,
    then: (resolve: (v: unknown) => unknown) => { const data = io.rows[table] ?? []; return Promise.resolve({ data, count: data.length, error: null }).then(resolve) } }
  return q
} } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(),
  resolveCanonicalTenantEdielIdentityWithEvidence: io.identity }))
import { resolveInboundTenantFromIdentifiers } from '@/lib/ediel/tenant/resolveInboundTenant'

const WRONG = '7300000000099', COMPANY = '00000000-0000-4000-8000-00000000000a'
const input = { environment: 'test', messageFamily: 'PRODAT', messageCode: 'Z04', senderEdielId: '7350000000001', receiverEdielId: '21660', marketActorEdielId: WRONG }
beforeEach(() => { io.rows = {}; io.identity.mockReset() })

it('an empty active identity set for NAD+DO is a held, unattributed wrong receiver', async () => {
  const resolution = await resolveInboundTenantFromIdentifiers(input)
  expect(resolution).toMatchObject({ status: 'unresolved', companyId: null, legalReceiverUnknown: true })
})

it('a company that holds the id, even unverified, is not a wrong receiver', async () => {
  io.rows.tenant_actor_identifiers = [{ company_id: COMPANY, identifier_value: WRONG, valid_from: '2020-01-01T00:00:00Z', valid_to: null }]
  io.identity.mockRejectedValue(new Error('identity incomplete'))
  const resolution = await resolveInboundTenantFromIdentifiers(input)
  expect(resolution).toMatchObject({ status: 'unresolved', companyId: null })
  expect(resolution.legalReceiverUnknown).toBeUndefined()
})
