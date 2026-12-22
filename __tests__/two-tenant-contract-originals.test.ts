// Two-tenant matrix ADM-13: contract-originals binds every native call to the
// session actor's companyId (lib session()). A company-B admin cannot read,
// list, review or prepare a company-A artifact, and no request field can name
// another company. The fake RPC rejects a company that does not own the row.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Params = Record<string, unknown>
const io = vi.hoisted(() => ({
  actor: { companyId: null as string | null, userId: '' },
  calls: [] as Array<{ name: string; params: Params }>,
  operational: vi.fn(),
  producer: vi.fn(),
}))

// Skyddad kund prövas i ediel-r443-protected-catalogue.test.ts och ediel-r443-protected-registration.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => io.actor }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: io.operational }))
vi.mock('@/lib/ediel/flows/prodatMeteringMethodChange', () => ({ prepareAndQueueMeteringMethodChangeZ09: io.producer }))
vi.mock('@/lib/ediel/flows/prodatProductionContract', () => ({ prepareAndQueueProductionContractZ09: io.producer }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: nativeRpc }) }))

const id = (n: number) => `13000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), actorA = id(3), actorB = id(4), artifactA = id(5), contractA = id(6), sourceA = id(7)
const artifact = {
  status: 'authorized', artifactId: artifactA, kind: 'metering_method_event', contractId: contractA, environment: 'test',
  sourceId: sourceA, sourceHash: 'a'.repeat(64), agreementHash: 'b'.repeat(64), claimsHash: 'c'.repeat(64),
  nativeScope: {}, claims: {}, submittedBy: actorA, capturedAt: '2026-10-01', missing: [],
}

async function nativeRpc(name: string, params: Params) {
  io.calls.push({ name, params })
  const owned = params.p_company_id === companyA
  if (name === 'ediel_list_contract_original_sources_v1') {
    return { data: owned && params.p_contract_id === contractA ? [artifact] : [], error: null }
  }
  if (!owned || params.p_artifact_id !== artifactA) return { data: null, error: { code: '42501', message: 'contract_original_not_found' } }
  if (name === 'ediel_read_contract_original_source_v1') return { data: artifact, error: null }
  if (name === 'ediel_review_contract_original_source_v1') {
    return { data: { status: 'authorized', artifactId: artifactA, kind: artifact.kind, sourceId: sourceA, replay: false }, error: null }
  }
  throw new Error(`Unexpected rpc ${name}`)
}

const base = 'https://ops.example.test/api/admin/ediel/contract-originals'
async function get(query: string) {
  const { GET } = await import('@/app/api/admin/ediel/contract-originals/route')
  return GET(new Request(`${base}?${query}`))
}
async function post(command: Record<string, unknown>) {
  const { POST } = await import('@/app/api/admin/ediel/contract-originals/route')
  return POST(new Request(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command) }))
}
const review = {
  operation: 'review', artifactId: artifactA, sourceHash: 'a'.repeat(64), agreementHash: 'b'.repeat(64),
  claimsHash: 'c'.repeat(64), decision: 'approve', reason: 'Synthetic review',
}

beforeEach(() => {
  io.calls = []
  io.operational.mockReset().mockResolvedValue(undefined)
  io.producer.mockReset().mockResolvedValue({ status: 'queued' })
  io.actor = { companyId: companyB, userId: actorB }
})

describe('ADM-13 contract-originals company binding', () => {
  it('binds every company-B read, list, review and prepare to company B and discloses nothing of company A', async () => {
    const responses = [
      await get(`artifactId=${artifactA}`),
      await post(review),
      await post({ operation: 'prepare', artifactId: artifactA }),
    ]
    expect(responses.map(response => response.status)).toEqual([400, 400, 400])
    for (const response of responses) expect(await response.json()).toEqual({ error: 'contract_original_command_not_authorized_or_invalid' })
    const list = await get(`contractId=${contractA}`)
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([])
    expect(io.calls.map(call => call.params.p_company_id)).toEqual([companyB, companyB, companyB, companyB])
    expect(io.calls.every(call => call.params.p_actor_user_id === actorB)).toBe(true)
    expect(io.producer).not.toHaveBeenCalled()
  })

  it('rejects a request that tries to name another company before any native call', async () => {
    const responses = [
      await get(`artifactId=${artifactA}&companyId=${companyA}`),
      await post({ operation: 'prepare', artifactId: artifactA, companyId: companyA }),
      await post({ ...review, p_company_id: companyA }),
    ]
    expect(responses.map(response => response.status)).toEqual([400, 400, 400])
    expect(io.calls).toEqual([])
  })

  it('refuses a session without a current company before any native call', async () => {
    io.actor = { companyId: null, userId: actorB }
    expect((await get(`artifactId=${artifactA}`)).status).toBe(400)
    expect((await post({ operation: 'prepare', artifactId: artifactA })).status).toBe(400)
    expect(io.calls).toEqual([])
  })

  it('serves and prepares the artifact for the owning company A', async () => {
    io.actor = { companyId: companyA, userId: actorA }
    const read = await get(`artifactId=${artifactA}`)
    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({ artifactId: artifactA })
    expect((await post({ operation: 'prepare', artifactId: artifactA })).status).toBe(200)
    expect(io.producer).toHaveBeenCalledWith({ companyId: companyA, actorUserId: actorA, eventId: sourceA })
  })
})
