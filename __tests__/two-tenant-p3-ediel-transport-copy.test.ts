// two-tenant matrix: EDI-03
// EDI-03: GET /api/ediel/messages/[messageId]/transport-copy lists the transport
// journal and (with ?attemptId) streams the archived MIME copy from Storage. The
// company comes only from the admin session guard; the journal RPC is bound to
// it, and copy.ts refuses a journal answer for another company. An admin of
// company B naming a company A messageId gets 403, no journal row, no archive
// read and no bytes, even with a hostile ?companyId / company header.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  messages: [] as Row[],
  objects: new Map<string, Buffer>(),
  // Simulates a defective journal RPC that ignores p_company_id (defence in depth).
  ignoreCompanyOnRead: false,
  rpc: [] as Array<{ name: string; args: Row }>,
  downloads: [] as string[],
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      if (name === 'gridex_ediel_transport_copy_v1') {
        // Native: message must belong to p_company_id (and the actor must be its current member).
        const row = io.messages.find(message => message.messageId === args.p_message_id &&
          (io.ignoreCompanyOnRead || message.companyId === args.p_company_id))
        if (!row) return { data: null, error: { code: '42501', message: 'ediel_transport_copy_forbidden' }, status: 403 }
        return { data: row, error: null, status: 200 }
      }
      if (name === 'ediel_require_source_bytes_available_v1') {
        const row = io.messages.find(message => message.messageId === args.p_source_message_id && message.companyId === args.p_company_id)
        return row ? { data: null, error: null } : { data: null, error: { code: '42501', message: 'forbidden' } }
      }
      throw new Error(`Unexpected synthetic RPC ${name}`)
    },
    storage: {
      from: (bucket: string) => ({
        download: (path: string) => ({
          asStream: async () => {
            io.downloads.push(`${bucket}/${path}`)
            const bytes = io.objects.get(`${bucket}/${path}`)
            return bytes ? { data: new Blob([new Uint8Array(bytes)]).stream(), error: null } : { data: null, error: { status: 404 } }
          },
        }),
      }),
    },
  },
}))

const companyA = '1e000000-0000-4000-8000-00000000000a'
const companyB = '1e000000-0000-4000-8000-00000000000b'
const messageA = '1e000000-0000-4000-8000-0000000000a1'
const attemptA = '1e000000-0000-4000-8000-0000000000a2'
const mimeA = Buffer.from('Message-ID: <a-secret@example.invalid>\r\nFrom: a@example.invalid\r\n\r\nSYNTHETIC EDIFACT of company A', 'latin1')
const shaA = createHash('sha256').update(mimeA).digest('hex')
const pathA = `transport/${companyA}/${messageA}/${shaA}.eml`

function journalOf(companyId: string): Row {
  return {
    status: 'available', companyId, messageId: messageA, environment: 'test', blocker: null, authorizesResend: false, deliveryProven: false,
    copies: [{ attemptId: attemptA, lane: 'generic_journal', companyId, messageId: messageA, environment: 'test',
      mimeArchiveRef: `storage://ediel-files/${pathA}`, mimeSha256: shaA, mimeLength: mimeA.length, rfcMessageId: '<a-secret@example.invalid>',
      mimePayloadSnapshotId: attemptA, enteredAt: '2026-12-01T00:00:00Z', observedAt: '2026-12-01T00:00:01Z', smtpClassification: 'accepted',
      archiveReadbackRequired: true }],
  }
}

let GET: typeof import('@/app/api/ediel/messages/[messageId]/transport-copy/route').GET
beforeAll(async () => {
  ({ GET } = await import('@/app/api/ediel/messages/[messageId]/transport-copy/route'))
}, 120_000)

function actAsAdminOf(companyId: string) {
  io.guard = { userId: `1e000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'],
    isPlatformAdmin: false, permissions: ['communication.read'] }
}

beforeEach(() => {
  io.rpc = []
  io.downloads = []
  io.ignoreCompanyOnRead = false
  io.messages = [journalOf(companyA)]
  io.objects = new Map([[`ediel-files/${pathA}`, mimeA]])
})

async function call(query = '') {
  const response = await GET(new NextRequest(`https://ops.example.test/api/ediel/messages/${messageA}/transport-copy${query}`,
    { headers: { 'x-company-id': companyA } }), { params: Promise.resolve({ messageId: messageA }) })
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers }
}

describe('EDI-03 transport-copy for a company A message', () => {
  it('denies the journal listing to an admin of company B and binds the RPC to company B', async () => {
    actAsAdminOf(companyB)
    const { status, body } = await call()
    expect(status).toBe(403)
    expect(body.toString()).not.toContain(attemptA)
    expect(body.toString()).not.toContain(shaA)
    expect(io.rpc).toEqual([{ name: 'gridex_ediel_transport_copy_v1',
      args: { p_company_id: companyB, p_actor_user_id: io.guard!.userId, p_message_id: messageA } }])
  })

  it('denies the archived MIME download to an admin of company B without touching Storage', async () => {
    actAsAdminOf(companyB)
    const { status, body, headers } = await call(`?attemptId=${attemptA}`)
    expect(status).toBe(403)
    expect(headers.get('content-disposition')).toBeNull()
    expect(body.includes(mimeA)).toBe(false)
    expect(io.downloads).toEqual([])
    expect(io.rpc.map(entry => entry.args.p_company_id)).toEqual([companyB])
  })

  it('refuses the A journal even when the RPC returns it to a company B session (listing and download)', async () => {
    io.ignoreCompanyOnRead = true
    actAsAdminOf(companyB)
    const listing = await call()
    expect(listing.status).toBe(403)
    expect(listing.body.toString()).not.toContain(shaA)
    const download = await call(`?attemptId=${attemptA}`)
    expect(download.status).toBe(403)
    expect(download.body.includes(mimeA)).toBe(false)
    expect(io.downloads).toEqual([])
  })

  it('rejects a client-supplied companyId query before any read', async () => {
    actAsAdminOf(companyB)
    const { status } = await call(`?companyId=${companyA}`)
    expect(status).toBe(400)
    expect(io.rpc).toEqual([])
  })

  it('serves the journal and the exact archived bytes to an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const listing = await call()
    expect(listing.status).toBe(200)
    expect(listing.body.toString()).toContain(shaA)
    const download = await call(`?attemptId=${attemptA}`)
    expect(download.status).toBe(200)
    expect(download.body.equals(mimeA)).toBe(true)
    expect(io.downloads).toEqual([`ediel-files/${pathA}`])
  })
})
