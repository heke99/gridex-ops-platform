// QB23 + owner decision 2026-12-20: all customer mail goes only from the
// company's verified domain. While a company's sender is unverified,
// sendCompanyEmail holds the mail ({ ok: false, held: true, error:
// 'verified_sender_required' }) without throwing. A copy of the signed contract
// is then never reported as sent: the result, the audit event and the "Skicka
// kopia till kunden" message say it waits for the verified domain. The other
// company, with a verified sender, is unaffected. The send result is mocked.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fake } from './helpers/signedContractFakeSupabase'

const io = vi.hoisted(() => ({
  sends: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  revalidated: [] as string[],
  held: new Set<string>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => {} }))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/signedContractFakeSupabase')).fakeSupabaseClient() }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({
  sendCompanyEmail: async (input: Record<string, unknown>) => {
    io.sends.push(input)
    const log = { id: `log-${io.sends.length}` }
    return io.held.has(String(input.companyId))
      ? { ok: false, held: true, error: 'verified_sender_required', log }
      : { ok: true, log }
  },
}))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async (companyId: string) => ({
    name: `Elbolaget ${companyId.slice(-1)}`, legalName: null, supportEmail: `support@bolag-${companyId.slice(-1)}.test`, replyTo: null, portalUrl: null,
  }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async (input: Record<string, unknown>) => { io.audits.push(input) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: staffA, companyId: companyA, permissions: ['contracts.write'] }),
  requireCompanyOperationalActionAccess: async (companyId: string) => ({ userId: companyId === companyA ? staffA : staffB, companyId }),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async (customerId: string) => ({ companyId: customerId === customerA ? companyA : companyB }),
}))

import { sendSignedContractCopy } from '@/lib/customer-contracts/signedContractCopy'
import { sendSignedContractCopyAction } from '@/app/admin/customers/[id]/contracts/[contractId]/send-copy-actions'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2)
const customerA = uuid(11), customerB = uuid(21)
const contractA = uuid(101), contractB = uuid(201)
const staffA = uuid(901), staffB = uuid(902)
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const bytesA = Buffer.from('%PDF-1.4\n% signerat avtal A\n%%EOF\n', 'latin1')
const bytesB = Buffer.from('%PDF-1.4\n% signerat avtal B\n%%EOF\n', 'latin1')
const BUCKET = 'customer-contract-documents'
const HELD = /^Kopian väntar tills bolagets avsändardomän är verifierad\./

function rows(contractId: string, companyId: string, customerId: string, number: string, bytes: Buffer) {
  const digest = sha(bytes)
  return {
    contract: {
      id: contractId, company_id: companyId, customer_id: customerId, contract_number: number, customer_number: `K-${number}`, contract_name: `Fastpris ${number}`,
      status: 'active', signed_at: '2026-11-02T09:00:00Z', document_sha256: digest, signature_snapshot: { recipient_email: `signerad-${number.toLowerCase()}@example.test` },
    },
    document: {
      id: contractId.replace(/^00000000/, 'd0000000'), company_id: companyId, customer_contract_id: contractId, document_type: 'signed_contract_pdf', storage_bucket: BUCKET,
      storage_path: `${companyId}/${contractId}/signed-contract-${digest}.pdf`, mime_type: 'application/pdf', document_sha256: digest,
      generated_at: '2026-11-02T09:00:00Z', generation_snapshot: {}, archived_at: '2026-11-02T09:00:01Z', verified_at: '2026-11-02T09:00:01Z', created_at: '2026-11-02T09:00:01Z',
    },
  }
}

beforeEach(() => {
  io.sends = []
  io.audits = []
  io.revalidated = []
  io.held = new Set([companyA])
  const a = rows(contractA, companyA, customerA, 'AVT-A1', bytesA)
  const b = rows(contractB, companyB, customerB, 'AVT-B1', bytesB)
  fake.reset({
    customer_contracts: [a.contract, b.contract],
    customer_contract_documents: [a.document, b.document],
    customers: [
      { id: customerA, company_id: companyA, full_name: 'Kund A', first_name: 'Kund', last_name: 'A', email: 'kund-a@example.test', customer_number: 'K-A' },
      { id: customerB, company_id: companyB, full_name: 'Kund B', first_name: 'Kund', last_name: 'B', email: 'kund-b@example.test', customer_number: 'K-B' },
    ],
  })
  fake.objects.set(`${BUCKET}/${a.document.storage_path}`, bytesA)
  fake.objects.set(`${BUCKET}/${b.document.storage_path}`, bytesB)
})

const form = (customerId: string, contractId: string, requestKey: string) => {
  const data = new FormData()
  data.set('customer_id', customerId)
  data.set('customer_contract_id', contractId)
  data.set('request_key', requestKey)
  return data
}

describe('a signed-contract copy while the company sender is unverified', () => {
  it('is held, not sent: the result and the audit event say it waits for the verified domain', async () => {
    const result = await sendSignedContractCopy({ companyId: companyA, contractId: contractA, customerId: customerA, source: 'staff_resend', requestKey: uuid(5001), actorUserId: staffA })
    expect(result).toMatchObject({ ok: false, code: 'sender_unverified' })
    expect(!result.ok && result.message).toMatch(HELD)
    // The held mail carries exactly the archived bytes, as critical mail of the contract's company.
    expect(io.sends).toHaveLength(1)
    expect(io.sends[0]).toMatchObject({ companyId: companyA, eventKey: 'contract.copy_sent', legalOrCritical: true })
    const [attachment] = io.sends[0].attachments as Array<{ content: string }>
    expect(Buffer.from(attachment.content, 'base64').equals(bytesA)).toBe(true)
    expect(io.audits.map((entry) => entry.action)).toEqual(['customer_contract.signed_copy_held'])
    expect(io.audits[0]).toMatchObject({ companyId: companyA, entityId: contractA, metadata: expect.objectContaining({ outcome: 'sender_unverified', communication_log_id: 'log-1' }) })
  })

  it('the automatic copy after a staff upload is held the same way', async () => {
    const result = await sendSignedContractCopy({ companyId: companyA, contractId: contractA, customerId: customerA, source: 'signed_upload', actorUserId: staffA })
    expect(result).toMatchObject({ ok: false, code: 'sender_unverified' })
    expect(io.audits.map((entry) => entry.action)).toEqual(['customer_contract.signed_copy_held'])
  })

  it('"Skicka kopia till kunden" shows the waiting message and never reports the copy as sent', async () => {
    const state = await sendSignedContractCopyAction({ status: 'idle' }, form(customerA, contractA, uuid(5002)))
    expect(state.status).toBe('held')
    expect('message' in state && state.message).toMatch(HELD)
    expect('message' in state && state.message).not.toMatch(/köats till|har skickats/)
  })

  it('the other company, with a verified sender, still gets its copy queued', async () => {
    const state = await sendSignedContractCopyAction({ status: 'idle' }, form(customerB, contractB, uuid(5003)))
    expect(state).toEqual({ status: 'sent', message: 'En kopia av det signerade avtalet har köats till signerad-avt-b1@example.test.' })
    expect(io.sends.map((send) => send.companyId)).toEqual([companyB])
    expect(io.audits.map((entry) => [entry.companyId, entry.action])).toEqual([[companyB, 'customer_contract.signed_copy_sent']])
  })
})
