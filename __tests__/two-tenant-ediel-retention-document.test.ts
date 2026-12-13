// Two-tenant matrix EDI-11: GET /api/ediel/message-content-retention/[decisionId]/document
// streams retained original bytes. The company comes from the retention cookie
// and is re-verified by the session RPC; the decision read is bound to it and
// the returned decision must belong to that company. A member of company B gets
// 403 and no bytes for a company A decision, even if B forges the company
// cookie or the read returns the A decision.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  userId: '',
  cookie: '' as string | undefined,
  memberships: {} as Record<string, string>,
  decisions: [] as Row[],
  // Simulates a defective read that ignores p_company_id (defence in depth).
  ignoreCompanyOnRead: false,
  rpc: [] as Array<{ name: string; args: Row }>,
}))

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
        // Native session check: the actor must hold current membership of the company.
        if (io.memberships[io.userId] !== args.p_company_id) return { data: null, error: { code: '42501', message: 'forbidden' } }
        return { data: { companyId: args.p_company_id, actorUserId: io.userId, permissions: ['ediel.retention.review', 'ediel.retention.original_bytes'] }, error: null }
      }
      if (name === 'ediel_read_blob_retention_decision_v1') {
        const row = io.decisions.find(decision => decision.decisionId === args.p_decision_id &&
          (io.ignoreCompanyOnRead || decision.companyId === args.p_company_id))
        if (!row) return { data: null, error: { code: 'P0002', message: 'blob_retention_decision_not_found' } }
        return { data: row, error: null }
      }
      throw new Error(`Unexpected synthetic RPC ${name}`)
    },
  }),
}))

const companyA = '11000000-0000-4000-8000-00000000000a'
const companyB = '11000000-0000-4000-8000-00000000000b'
const userA = '11000000-0000-4000-8000-0000000000a1'
const userB = '11000000-0000-4000-8000-0000000000b1'
const decisionA = '11000000-0000-4000-8000-0000000000a2'
const bytesA = Buffer.from('synthetic retained EDIEL original of company A')

function decisionOf(companyId: string, decisionId: string, bytes: Buffer): Row {
  const hash = createHash('sha256').update(bytes).digest('hex')
  return {
    companyId, decisionId, retentionClass: 'received_ediel_message_content', targetId: decisionId, messageId: decisionId,
    sourceHash: hash, targetHash: hash, documentHash: hash, documentByteLength: bytes.length, submittedBy: decisionId,
    createdAt: '2026-12-01T00:00:00Z', issuerQualified: true, currentQualified: true, revoked: false, reviews: [], purge: null,
    documentBase64: bytes.toString('base64'),
  }
}

let GET: typeof import('@/app/api/ediel/message-content-retention/[decisionId]/document/route').GET
beforeAll(async () => {
  ({ GET } = await import('@/app/api/ediel/message-content-retention/[decisionId]/document/route'))
}, 120_000)

beforeEach(() => {
  io.rpc = []
  io.ignoreCompanyOnRead = false
  io.memberships = { [userA]: companyA, [userB]: companyB }
  io.decisions = [decisionOf(companyA, decisionA, bytesA)]
})

async function download(userId: string, cookieCompany: string) {
  io.userId = userId
  io.cookie = cookieCompany
  const response = await GET(new NextRequest(`https://ops.example.test/api/ediel/message-content-retention/${decisionA}/document`),
    { params: Promise.resolve({ decisionId: decisionA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()) }
}

describe('EDI-11 message-content-retention document', () => {
  it('denies a member of company B (own company selected) the decision of company A', async () => {
    const { status, body } = await download(userB, companyB)
    expect(status).toBe(403)
    expect(body.includes(bytesA)).toBe(false)
    expect(io.rpc.find(call => call.name === 'ediel_read_blob_retention_decision_v1')?.args.p_company_id).toBe(companyB)
  })

  it('denies a member of company B who forges the company A retention cookie, before any decision read', async () => {
    const { status, body } = await download(userB, companyA)
    expect(status).toBe(403)
    expect(body.includes(bytesA)).toBe(false)
    expect(io.rpc.map(call => call.name)).toEqual(['ediel_current_retention_session_v1'])
  })

  it('refuses the A decision even when the read returns it to a company B session', async () => {
    io.ignoreCompanyOnRead = true
    const { status, body } = await download(userB, companyB)
    expect(status).toBe(403)
    expect(body.includes(bytesA)).toBe(false)
  })

  it('streams the original to a member of company A (positive control)', async () => {
    const { status, body } = await download(userA, companyA)
    expect(status).toBe(200)
    expect(body.equals(bytesA)).toBe(true)
  })
})
