// QB23 (avtalsmallar-plan avsnitt 7): the "Skicka kopia till kunden" server
// action. Permission is checked in the contract's company (contracts.write and
// an operational membership there); staff of another company, or staff without
// the permission, get a Swedish refusal and nothing is read or sent. Two companies.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fake } from './helpers/signedContractFakeSupabase'

type Row = Record<string, unknown>
type Guard = { userId: string; companyId: string | null; permissions: string[]; roles: string[]; isPlatformAdmin: boolean; isAdmin: boolean }
const io = vi.hoisted(() => ({
  guard: null as Guard | null,
  memberships: {} as Record<string, string[]>,
  outbox: [] as Array<Record<string, unknown>>,
  revalidated: [] as string[],
}))

vi.mock('server-only', () => ({}))
const guarded = vi.hoisted(() => ({ access: vi.fn(async (_input: unknown) => 'none') }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: guarded.access }))
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => {} }))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/signedContractFakeSupabase')).fakeSupabaseClient() }))
vi.mock('@/lib/admin/guards', () => {
  const base = async (permissions: string[]) => {
    if (!io.guard) throw new Error('Unauthorized')
    if (!io.guard.isPlatformAdmin && !permissions.every((permission) => io.guard!.permissions.includes(permission))) throw new Error('Forbidden')
    return io.guard
  }
  return {
    isPlatformAdminContext: (guard: Guard) => guard.isPlatformAdmin,
    requireAdminActionAccess: base,
    requireCompanyOperationalActionAccess: async (companyId: string, permissions: string[]) => {
      const guard = await base(permissions)
      if (guard.isPlatformAdmin) return guard
      if (guard.companyId !== companyId || !(io.memberships[guard.userId] ?? []).includes(companyId)) throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
      return guard
    },
  }
})
vi.mock('@/lib/admin/apiGuards', () => ({ assertAdminApiCompanyPermissions: async () => {} }))
vi.mock('@/lib/tenant/scope', () => ({
  assertTenantUserCanReadCompany: async (userId: string, companyId: string) => {
    if (!(io.memberships[userId] ?? []).includes(companyId)) throw new Error('Du saknar behörighet för valt bolag.')
    return companyId
  },
}))
vi.mock('@/lib/email/companyEmailSettings', () => ({
  getEffectiveSender: async () => ({ mode: 'verified_domain', from: 'Bolag A <kund@bolag-a.test>', senderEmail: 'kund@bolag-a.test', replyTo: null, fromName: 'Bolag A', domainVerifiedAt: null }),
}))
vi.mock('@/lib/email/emailOutbox', async () => {
  const { fake: state } = await import('./helpers/signedContractFakeSupabase')
  return {
    enqueueTenantEmail: async (input: Record<string, unknown>) => {
      io.outbox.push(input)
      state.tables.tenant_email_outbox.push({ id: `outbox-${io.outbox.length}`, communication_log_id: input.communicationLogId, status: 'queued' })
    },
  }
})
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({ name: 'Elbolaget A', legalName: 'Elbolaget A AB', supportEmail: 'support@bolag-a.test', replyTo: null, portalUrl: null }),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async () => {} }))

import { sendSignedContractCopyAction } from '@/app/admin/customers/[id]/contracts/[contractId]/send-copy-actions'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), customerA = uuid(11), customerB = uuid(21), contractA = uuid(101), contractB = uuid(201)
const staffA = uuid(901), staffB = uuid(902)
const bytesA = Buffer.from('%PDF-1.4\n% A\n%%EOF\n', 'latin1')
const sha = createHash('sha256').update(bytesA).digest('hex')
const guardFor = (userId: string, companyId: string, permissions = ['contracts.write']): Guard =>
  ({ userId, companyId, permissions, roles: ['admin'], isPlatformAdmin: false, isAdmin: true })

function form(values: Row) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, String(value))
  return data
}
const submit = (values: Row = {}) => sendSignedContractCopyAction({ status: 'idle' },
  form({ customer_id: customerA, customer_contract_id: contractA, request_key: uuid(5001), ...values }))

beforeEach(() => {
  io.outbox = []
  io.revalidated = []
  io.memberships = { [staffA]: [companyA], [staffB]: [companyB] }
  io.guard = guardFor(staffA, companyA)
  const document = (contractId: string, companyId: string) => ({
    id: contractId.replace(/^00000000/, 'd0000000'), company_id: companyId, customer_contract_id: contractId, document_type: 'signed_contract_pdf',
    storage_bucket: 'customer-contract-documents', storage_path: `${companyId}/${contractId}/signed-contract-${sha}.pdf`, mime_type: 'application/pdf',
    document_sha256: sha, generated_at: '2026-11-02T09:00:00Z', generation_snapshot: {}, archived_at: '2026-11-02T09:00:01Z', verified_at: '2026-11-02T09:00:01Z',
  })
  fake.reset({
    customers: [
      { id: customerA, company_id: companyA, status: 'active', email: 'kund-a@example.test', full_name: 'Kund A', first_name: null, last_name: null, customer_number: 'K-A' },
      { id: customerB, company_id: companyB, status: 'active', email: 'kund-b@example.test', full_name: 'Kund B', first_name: null, last_name: null, customer_number: 'K-B' },
    ],
    customer_contracts: [
      { id: contractA, company_id: companyA, customer_id: customerA, contract_number: 'AVT-A1', customer_number: 'K-A', contract_name: 'Fastpris', status: 'active',
        signed_at: '2026-11-02T09:00:00Z', document_sha256: sha, signature_snapshot: {} },
      { id: contractB, company_id: companyB, customer_id: customerB, contract_number: 'AVT-B1', customer_number: 'K-B', contract_name: 'Fastpris', status: 'active',
        signed_at: '2026-11-02T09:00:00Z', document_sha256: sha, signature_snapshot: {} },
    ],
    customer_contract_documents: [document(contractA, companyA), document(contractB, companyB)],
    communication_logs: [], tenant_email_outbox: [], email_event_rules: [], company_email_templates: [],
  })
  fake.objects.set(`customer-contract-documents/${companyA}/${contractA}/signed-contract-${sha}.pdf`, bytesA)
  fake.objects.set(`customer-contract-documents/${companyB}/${contractB}/signed-contract-${sha}.pdf`, bytesA)
})

describe('sendSignedContractCopyAction', () => {
  it('sends the copy for staff with contracts.write in the contract\'s company and refreshes the card', async () => {
    const result = await submit()
    expect(result).toEqual({ status: 'sent', message: 'En kopia av det signerade avtalet har köats till kund-a@example.test.' })
    expect(io.outbox).toHaveLength(1)
    expect(io.revalidated).toContain(`/admin/customers/${customerA}`)
  })

  it('a double click is one mail and says so', async () => {
    await submit()
    expect(await submit()).toEqual({ status: 'duplicate', message: 'Kopian har redan skickats eller köats till kund-a@example.test. Inget nytt mejl skickades.' })
    expect(io.outbox).toHaveLength(1)
  })

  it('a protected customer without the permission: the address is not shown and nothing is read or sent', async () => {
    guarded.access.mockResolvedValueOnce('denied')
    expect(await submit()).toEqual({ status: 'refused', message: 'Kunden hanteras av behörig handläggare.' })
    expect(fake.storageReads).toEqual([])
    expect(io.outbox).toEqual([])
  })

  it('refuses staff without contracts.write; nothing is read or sent', async () => {
    io.guard = guardFor(staffA, companyA, ['customers.read', 'documents.read'])
    expect(await submit()).toEqual({ status: 'refused', message: 'Du saknar behörighet att skicka en kopia av avtalet.' })
    expect(fake.storageReads).toEqual([])
    expect(io.outbox).toEqual([])
  })

  it('refuses staff of company B for company A\'s customer and contract; nothing is read or sent', async () => {
    io.guard = guardFor(staffB, companyB)
    expect(await submit()).toEqual({ status: 'refused', message: 'Du saknar behörighet att skicka en kopia av avtalet.' })
    expect(fake.storageReads).toEqual([])
    expect(fake.reads.some((read) => read.table === 'customer_contracts' || read.table === 'customer_contract_documents')).toBe(false)
    expect(io.outbox).toEqual([])
  })

  it('company A staff cannot reach company B\'s contract through their own customer', async () => {
    expect(await submit({ customer_contract_id: contractB })).toEqual({ status: 'refused', message: 'Avtalet hittades inte för kunden i det här bolaget.' })
    expect(fake.storageReads).toEqual([])
    expect(io.outbox).toEqual([])
  })

  it('refuses a malformed request without touching the database', async () => {
    expect(await submit({ request_key: '' })).toMatchObject({ status: 'refused' })
    expect(await submit({ customer_contract_id: 'x' })).toMatchObject({ status: 'refused' })
    expect(fake.reads).toEqual([])
  })
})
