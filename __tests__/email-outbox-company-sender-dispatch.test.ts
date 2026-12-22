// Owner decision B (2026-12-19): the real outbox dispatcher re-checks the from address before the
// provider. A row of company A carrying company B's address, or A's address after A's
// verification was withdrawn, never reaches the provider. Owner decision 2026-12-20 ("Alla
// kundmejl"): a customer row with the platform sender is never sent either; only a row marked as
// internal mail may use it. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'noreply@plattform.example'
  return { tables: {} as Record<string, Row[]>, sent: [] as Row[] }
})

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let patch: Row | null = null
  const rows = () => (io.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)))
  const result = () => {
    const matched = rows()
    if (patch) matched.forEach((row) => Object.assign(row, patch))
    return { data: matched.map((row) => ({ ...row })), error: null }
  }
  const single = async () => ({ data: result().data[0] ?? null, error: null })
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q, or: () => q, lte: () => q, lt: () => q, is: () => q,
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
    update: (value: Row) => { patch = value; return q },
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
    maybeSingle: single, single,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table), rpc: async () => ({ data: false, error: null }) } }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'allowed', company_status: 'active' }) }))
vi.mock('@/lib/gdpr/restriction', () => ({ CUSTOMER_PROCESSING_RESTRICTED: 'customer_processing_restricted', isCustomerProcessingRestricted: async () => false }))
vi.mock('@/lib/email/communicationLogs', () => ({ markCommunicationFailed: async () => null, markCommunicationSent: async () => null }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: async () => undefined }))
vi.mock('@/lib/email/providers', () => ({
  EmailProviderBeforeRequestError: class extends Error {},
  getEmailProvider: () => ({ sendEmail: async (input: Row) => { io.sent.push(input); return { providerMessageId: 'p-1', status: 'sent' } } }),
}))

import { sendTenantEmailOutboxRow } from '@/lib/email/emailOutbox'
import { isVerifiedSenderRequiredError } from '@/lib/email/verifiedSenderRule'

function outbox(companyId: string, from: string, brandingSnapshot: Row = {}): Row {
  return { id: `mail-${companyId}`, company_id: companyId, customer_id: null, email_type: 'customer_notice', to_email: 'kund@example.test',
    from_email: from, reply_to_email: null, subject: 'Hej', html_body: '<p>Hej</p>', text_body: null, status: 'processing',
    attempts: 0, max_attempts: 5, branding_snapshot: brandingSnapshot, attachments: [] }
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

beforeEach(() => {
  io.sent = []
  io.tables = {
    company_email_settings: [
      { company_id: A, is_active: true, sender_mode: 'verified_domain', verification_status: 'verified', sender_name: 'Kundtjänst A', sender_email: 'kundtjanst@bolaget-a.se', domain: 'bolaget-a.se' },
      { company_id: B, is_active: true, sender_mode: 'verified_domain', verification_status: 'verified', sender_name: 'Kundtjänst B', sender_email: 'kundtjanst@bolaget-b.se', domain: 'bolaget-b.se' },
    ],
    tenant_email_outbox: [],
  }
})

describe('utskick från kön kontrollerar avsändaren', () => {
  it('bolag A:s rad med A:s verifierade adress och en intern rad med plattformsavsändaren skickas', async () => {
    await sendTenantEmailOutboxRow(outbox(A, 'Kundtjänst A <kundtjanst@bolaget-a.se>') as never)
    await sendTenantEmailOutboxRow(outbox(B, 'Elbolaget B via Plattformen <noreply@plattform.example>', { email_audience: 'internal' }) as never)
    expect(io.sent.map((mail) => mail.from)).toEqual(['Kundtjänst A <kundtjanst@bolaget-a.se>', 'Elbolaget B via Plattformen <noreply@plattform.example>'])
  })

  it('ett kundmejl med plattformsavsändaren når aldrig leverantören: det ska hållas tills domänen är verifierad', async () => {
    const error = await rejection(sendTenantEmailOutboxRow(outbox(B, 'Elbolaget B via Plattformen <noreply@plattform.example>') as never))
    expect(isVerifiedSenderRequiredError(error)).toBe(true)
    const marked = await rejection(sendTenantEmailOutboxRow(outbox(B, 'Elbolaget B via Plattformen <noreply@plattform.example>', { email_audience: 'customer' }) as never))
    expect(isVerifiedSenderRequiredError(marked)).toBe(true)
    expect(io.sent).toEqual([])
  })

  it('driftlarmet till personalen köas utan märkning av databasen och skickas ändå med plattformsavsändaren', async () => {
    const alarm = (snapshot?: Row) => ({ ...outbox(B, 'Plattformen <noreply@plattform.example>', snapshot), email_type: 'ops.alarm' })
    await sendTenantEmailOutboxRow(alarm() as never)
    await sendTenantEmailOutboxRow({ ...alarm(), branding_snapshot: null } as never)
    expect(io.sent).toHaveLength(2)
    expect(isVerifiedSenderRequiredError(await rejection(sendTenantEmailOutboxRow(alarm({ email_audience: 'customer' }) as never)))).toBe(true)
    expect(io.sent).toHaveLength(2)
  })

  it('bolag A:s rad med bolag B:s adress når aldrig leverantören', async () => {
    await expect(sendTenantEmailOutboxRow(outbox(A, 'Kundtjänst B <kundtjanst@bolaget-b.se>') as never)).rejects.toThrow(/inte bolagets verifierade avsändare/)
    expect(io.sent).toEqual([])
  })

  it('en adress vars verifiering upphört efter köläggningen skickas inte utan hålls', async () => {
    io.tables.company_email_settings[0].verification_status = 'pending_dns'
    const error = await rejection(sendTenantEmailOutboxRow(outbox(A, 'Kundtjänst A <kundtjanst@bolaget-a.se>') as never))
    expect(isVerifiedSenderRequiredError(error)).toBe(true)
    expect(io.sent).toEqual([])
  })
})
