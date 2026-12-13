// two-tenant matrix: EDI-10
// EDI-10: GET /api/ediel/decision-evidence-retention/original/[retentionClass]/[targetId]/document
// streams a retained decision original. The company comes from the retention
// cookie and is re-verified by ediel_current_retention_session_v1; the original
// read is bound to it and readRetentionDecisionOriginal refuses an answer for
// another company. A member of company B gets 403 and no bytes for a company A
// target, with B selected, with a forged A cookie, or when the read returns A's row.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  userId: '',
  cookie: '' as string | undefined,
  memberships: {} as Record<string, string>,
  originals: [] as Row[],
  ignoreCompanyOnRead: false,
  rpc: [] as Array<{ name: string; args: Row }>,
}))

const retentionClass = 'blob_retention_decision_original_bytes'
const permissions = ['ediel.retention.review', 'ediel.retention.blob_decision_evidence']

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => name === 'gridex_retention_company' && io.cookie ? { value: io.cookie } : undefined }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: io.userId, user_metadata: {} } }, error: null }) },
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      if (name === 'ediel_current_retention_session_v1') {
        if (io.memberships[io.userId] !== args.p_company_id || args.p_actor_user_id !== io.userId) {
          return { data: null, error: { code: '42501', message: 'forbidden' } }
        }
        return { data: { companyId: args.p_company_id, actorUserId: io.userId, permissions }, error: null }
      }
      if (name === 'ediel_read_retention_decision_original_v1') {
        const row = io.originals.find(original => original.targetId === args.p_target_id && original.retentionClass === args.p_retention_class &&
          (io.ignoreCompanyOnRead || original.companyId === args.p_company_id))
        if (!row) return { data: null, error: { code: 'P0002', message: 'decision_original_not_found' } }
        return { data: { ...row, documentBase64: args.p_include_document ? row.documentBase64 : null }, error: null }
      }
      throw new Error(`Unexpected synthetic RPC ${name}`)
    },
  }),
}))

const companyA = '1a000000-0000-4000-8000-00000000000a'
const companyB = '1a000000-0000-4000-8000-00000000000b'
const userA = '1a000000-0000-4000-8000-0000000000a1'
const userB = '1a000000-0000-4000-8000-0000000000b1'
const targetA = '1a000000-0000-4000-8000-0000000000a2'
const bytesA = Buffer.from('SYNTHETIC retained decision original of company A')
const hashA = createHash('sha256').update(bytesA).digest('hex')

let GET: typeof import('@/app/api/ediel/decision-evidence-retention/original/[retentionClass]/[targetId]/document/route').GET
beforeAll(async () => {
  ({ GET } = await import('@/app/api/ediel/decision-evidence-retention/original/[retentionClass]/[targetId]/document/route'))
}, 120_000)

beforeEach(() => {
  io.rpc = []
  io.ignoreCompanyOnRead = false
  io.memberships = { [userA]: companyA, [userB]: companyB }
  io.originals = [{ companyId: companyA, retentionClass, targetId: targetA, targetMetadataHash: 'b'.repeat(64), documentHash: hashA,
    documentByteLength: bytesA.length, bytesAvailable: true, documentBase64: bytesA.toString('base64'), purgedAt: null, authority: 'none' }]
})

async function download(userId: string, cookieCompany: string) {
  io.userId = userId
  io.cookie = cookieCompany
  const response = await GET(new NextRequest(`https://ops.example.test/api/ediel/decision-evidence-retention/original/${retentionClass}/${targetA}/document`),
    { params: Promise.resolve({ retentionClass, targetId: targetA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}

describe('EDI-10 decision-evidence-retention original document', () => {
  it('denies a member of company B (own company selected) the company A original, binding the read to B', async () => {
    const { status, body, headers } = await download(userB, companyB)
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(bytesA)).toBe(false)
    expect(io.rpc.find(call => call.name === 'ediel_read_retention_decision_original_v1')?.args)
      .toMatchObject({ p_company_id: companyB, p_actor_user_id: userB, p_target_id: targetA, p_include_document: true })
  })

  it('denies a member of company B who forges the company A cookie, before any original read', async () => {
    const { status, body } = await download(userB, companyA)
    expect(status).toBe(403)
    expect(body.includes(bytesA)).toBe(false)
    expect(io.rpc.map(call => call.name)).toEqual(['ediel_current_retention_session_v1'])
  })

  it('refuses the company A original even when the read returns it to a company B session', async () => {
    io.ignoreCompanyOnRead = true
    const { status, body } = await download(userB, companyB)
    expect(status).toBe(403)
    expect(body.includes(bytesA)).toBe(false)
    expect(body.toString()).not.toContain(hashA)
  })

  it('streams the original to a member of company A (positive control)', async () => {
    const { status, body } = await download(userA, companyA)
    expect(status).toBe(200)
    expect(body.equals(bytesA)).toBe(true)
  })
})
