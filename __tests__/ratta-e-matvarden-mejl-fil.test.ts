// Originalfilen bakom ett förslag: rätt bolag, rätt behörighet och oförändrad fil.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', ID = '33333333-3333-4333-8333-333333333333'
const state = vi.hoisted(() => ({ guard: { userId: 'person', companyId: '' as string | null, isPlatformAdmin: false }, denied: false, shield: 'none', messageCompany: '', bytes: 'a;b\r\n1;2', sha: '', needed: [] as string[] }))
const answer = (data: unknown) => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data, error: null }) }; return q }
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', () => ({
  jsonError: (error: string, status: number) => Response.json({ error }, { status }),
  requireAdminApiAccess: async (needed: string[]) => { state.needed = needed; return state.denied ? { response: Response.json({}, { status: 403 }) } : { guard: state.guard } },
}))
vi.mock('@/lib/customers/protectedIdentity', () => ({ RESTRICTED_FILE_MESSAGE: 'Skyddad.', protectedCustomerAccess: async () => state.shield }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => answer(company !== A ? null : table === 'metering_mail_proposals'
  ? { company_id: A, case_id: 'c', inbound_message_id: 'm', file_sha256: state.sha } : { customer_id: 'kund' }) }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ unscoped: () => ({ from: () => answer({ company_id: state.messageCompany, attachments: [{ sha256: state.sha, filename: 'svar.csv', contentBase64: Buffer.from(state.bytes).toString('base64') }] }) }) }) }))
import { GET } from '@/app/api/admin/metering-proposals/[id]/file/route'

const get = (company?: string) => GET(new Request(`https://ops.example/api/admin/metering-proposals/${ID}/file${company ? `?bolag=${company}` : ''}`), { params: Promise.resolve({ id: ID }) })
beforeEach(() => { Object.assign(state, { guard: { userId: 'person', companyId: A, isPlatformAdmin: false }, denied: false, shield: 'none', messageCompany: A, bytes: 'a;b\r\n1;2', sha: createHash('sha256').update('a;b\r\n1;2').digest('hex') }) })

describe('originalfilen', () => {
  it('ges till den som får läsa bolagets mätvärden, och till superadmin för valt bolag', async () => {
    const own = await get()
    expect([own.status, await own.text(), state.needed]).toEqual([200, 'a;b\r\n1;2', ['metering.read']])
    state.guard = { userId: 'admin', companyId: null, isPlatformAdmin: true }
    expect((await get(A)).status).toBe(200); expect((await get(B)).status).toBe(404); expect((await get()).status).toBe(404)
  })
  it('ges inte till ett annat bolag, även om länken anger rätt bolag', async () => {
    state.guard.companyId = B
    expect((await get(A)).status).toBe(404)
  })
  it('stoppas utan behörighet, för skyddad kund, för annat bolags mejl och för en ändrad fil', async () => {
    state.denied = true; expect((await get()).status).toBe(403)
    state.denied = false; state.shield = 'denied'; expect((await get()).status).toBe(403)
    state.shield = 'none'; state.messageCompany = B; expect((await get()).status).toBe(404)
    state.messageCompany = A; state.bytes = 'ändrad'; expect((await get()).status).toBe(422)
  })
})
