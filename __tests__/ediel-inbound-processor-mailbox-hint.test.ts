// ediel-defect: G2-D-TENANT-ACK-OMBUD
// A stored mail's company_id may come from the S/MIME certificate that
// decrypted it (legacy storage) or from an earlier attribution. Neither is a
// mailbox tenant hint: a platform-shared mailbox passes no company to the
// tenant resolver, a company-owned mailbox passes only its own company.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ mailCompany: null as string | null, mailbox: null as Record<string, unknown> | null,
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>, auditError: null as { code: string; message: string } | null }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), status: vi.fn(), parse: vi.fn(async () => 'parse1'), task: vi.fn(), link: vi.fn() }))
const raw = "UNA:+.? 'UNB+UNOC:3+99903:ZZ+21660:ZZ+261201:1000+NOI0001++23-DDQ-PRODAT++++1'UNH+1+CONTRL:2:2:UN'UCI+GXI0001+21660:ZZ+99903:ZZ+1'UNT+3+1'UNZ+1+NOI0001'"

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const result = () => table === 'inbound_email_messages'
      ? { data: { id: 'mail1', company_id: io.mailCompany, environment: 'test', mailbox_id: io.mailbox?.id ?? null, raw_email: null,
        body_text: 'Ediel', raw_edifact_payload: raw, has_attachments: false, ediel_mailboxes: io.mailbox }, error: null }
      : table === 'inbound_email_attachments' ? { data: [], error: null } : { data: null, error: null }
    const query: Record<string, unknown> = {}
    let inserting = false
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'not', 'or', 'is', 'update']) query[method] = () => query
    query.insert = (row: Record<string, unknown>) => { inserting = true; io.inserts.push({ table, row }); return query }
    // The ombud reference lookup reads a collection, not the physical mail row.
    if (table === 'inbound_email_messages') query.limit = async () => ({ data: [{ id: 'mail1' }], error: null })
    query.maybeSingle = async () => result()
    query.single = async () => result()
    query.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve(inserting ? { data: null, error: table === 'audit_logs' ? io.auditError : null } : result()).then(resolve)
    return query
  },
  rpc: async () => ({ data: null, error: null }),
} }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: mocks.status, createParseResult: mocks.parse,
  createInboundEdielMessage: mocks.link, createUnresolvedInboundEdielMessage: vi.fn(), applySafeInboundStatusUpdate: vi.fn(),
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: mocks.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: mocks.tenant }))

import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

const CERT_COMPANY = '00000000-0000-4000-8000-0000000000b1'
const MAILBOX_COMPANY = '00000000-0000-4000-8000-0000000000c1'

beforeEach(() => {
  vi.clearAllMocks()
  io.inserts = []
  io.auditError = null
  mocks.tenant.mockResolvedValue({ status: 'unassigned', companyId: null, reasons: ['fixture stops after tenant'], candidates: [], evidence: [], shared: null })
})

it('a platform-shared mailbox passes no company even when the stored mail carries the decrypting certificate\'s company', async () => {
  io.mailCompany = CERT_COMPANY
  io.mailbox = { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } }
  expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
  expect(mocks.tenant).toHaveBeenCalledOnce()
  expect(mocks.tenant.mock.calls[0][0]).toMatchObject({ mailboxCompanyId: null, existingCompanyId: null, environment: 'test' })
})

it('a company-owned mailbox passes only its own company as a non-overriding hint', async () => {
  io.mailCompany = CERT_COMPANY
  io.mailbox = { id: 'mb-company', company_id: MAILBOX_COMPANY, environment: 'test', metadata: {} }
  await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
  expect(mocks.tenant.mock.calls[0][0]).toMatchObject({ mailboxCompanyId: MAILBOX_COMPANY })
})

it('mail stored under another company than the verified tenant is held unattributed before any parse row', async () => {
  const VERIFIED = '00000000-0000-4000-8000-0000000000d1'
  io.mailCompany = CERT_COMPANY
  io.mailbox = { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } }
  mocks.tenant.mockResolvedValue({ status: 'resolved', companyId: VERIFIED, reasons: [], candidates: [VERIFIED], evidence: [], shared: null })
  expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toEqual({ status: 'manual_review', companyId: null, parseResultId: null })
  expect(mocks.parse).not.toHaveBeenCalled()
  expect(mocks.link).not.toHaveBeenCalled()
  expect(mocks.status).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ inboundEmailMessageId: 'mail1', companyId: null,
    status: 'manual_review', matchStatus: 'tenant_attribution_conflict' }))
  // A platform-level audit row keeps the cleared attribution; no tenant task is created.
  expect(io.inserts).toEqual([{ table: 'audit_logs', row: expect.objectContaining({ company_id: null, entity_type: 'inbound_email_message',
    entity_id: 'mail1', action: 'inbound_email_tenant_attribution_cleared', old_values: { company_id: CERT_COMPANY },
    metadata: expect.objectContaining({ reason: 'tenant_attribution_conflict', storedCompanyId: CERT_COMPANY, verifiedCompanyId: VERIFIED,
      system_actor: 'inbound_mail_processor' }) }) }])
  expect(mocks.task).not.toHaveBeenCalled()
})

it('keeps the mail unchanged and lets the job run again when the audit row cannot be written', async () => {
  const VERIFIED = '00000000-0000-4000-8000-0000000000d1'
  io.mailCompany = CERT_COMPANY
  io.auditError = { code: '57014', message: 'canceling statement due to statement timeout' }
  io.mailbox = { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } }
  mocks.tenant.mockResolvedValue({ status: 'resolved', companyId: VERIFIED, reasons: [], candidates: [VERIFIED], evidence: [], shared: null })
  await expect(processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).rejects.toThrow('inbound_email_tenant_attribution_audit_failed')
  expect(mocks.status).not.toHaveBeenCalled()
  expect(mocks.parse).not.toHaveBeenCalled()
})
