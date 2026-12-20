// finding: GDPR-RESTRICT-03 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// E-post som köats före en begränsning av behandling (art. 18) stoppas vid
// utskick: raden blockeras med orsak customer_processing_restricted och
// leverantören anropas inte. Misslyckad kontroll ger inget utskick.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
// The queued rows use the company's own verified sender: since the owner decision of 2026-12-20
// ("Alla kundmejl") a customer mail is never sent from the platform sender (checked again at
// dispatch, owner decision B), so the company's sender settings are part of the fixture.
vi.hoisted(() => { process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'noreply@example.test' })
const io = vi.hoisted(() => ({
  rows: [] as Row[],
  settings: [] as Row[],
  updates: [] as Row[],
  sent: [] as Row[],
  restricted: false as boolean,
  restrictionError: null as null | { message: string },
  checks: [] as Row[],
}))

function query(table: string) {
  const filters: Array<[string, unknown]> = []
  let patch: Row | null = null
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q, or: () => q, lte: () => q, lt: () => q, in: () => q, is: () => q,
    update: (value: Row) => { patch = value; return q },
    eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
    maybeSingle: () => q, single: () => q,
    then: (resolve: (value: unknown) => unknown) => {
      if (table === 'company_email_settings') {
        const settings = io.settings.find((row) => filters.every(([key, value]) => row[key] === value)) ?? null
        return Promise.resolve({ data: settings ? { ...settings } : null, error: null }).then(resolve)
      }
      const rows = io.rows.filter((row) => filters.every(([key, value]) => row[key] === value))
      if (patch) {
        io.updates.push({ table, patch, filters: [...filters] })
        rows.forEach((row) => Object.assign(row, patch))
        return Promise.resolve({ data: rows[0] ? { ...rows[0] } : null, error: null }).then(resolve)
      }
      return Promise.resolve({ data: rows.map((row) => ({ ...row })), error: null }).then(resolve)
    },
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table), rpc: async (name: string, args: Row) => {
  if (name !== 'gridex_customer_processing_restricted_v1') throw new Error(`unexpected RPC ${name}`)
  io.checks.push(args)
  return io.restrictionError ? { data: null, error: io.restrictionError } : { data: io.restricted, error: null }
} } }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'allowed', company_status: 'active' }) }))
vi.mock('@/lib/email/communicationLogs', () => ({ markCommunicationFailed: async () => null, markCommunicationSent: async () => null }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: async () => undefined }))
vi.mock('@/lib/email/providers', () => ({
  EmailProviderBeforeRequestError: class extends Error {},
  getEmailProvider: () => ({ sendEmail: async (input: Row) => { io.sent.push(input); return { providerMessageId: 'p-1', status: 'sent' } } }),
}))

import { processTenantEmailOutbox } from '@/lib/email/emailOutbox'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'

beforeEach(() => {
  io.rows = [{ id: 'mail-1', company_id: COMPANY, customer_id: CUSTOMER, email_type: 'customer_notice', to_email: 'eva@example.test',
    from_email: 'Kundtjänst <kundtjanst@bolaget.example>', reply_to_email: null, subject: 'Hej', html_body: '<p>Hej</p>', text_body: null,
    status: 'queued', attempts: 0, max_attempts: 5, next_attempt_at: '2026-01-01T00:00:00.000Z', provider_message_id: null,
    branding_snapshot: {}, attachments: [] }]
  io.settings = [{ company_id: COMPANY, is_active: true, sender_mode: 'verified_domain', verification_status: 'verified',
    sender_name: 'Kundtjänst', sender_email: 'kundtjanst@bolaget.example', domain: 'bolaget.example' }]
  io.updates = []
  io.sent = []
  io.restricted = false
  io.restrictionError = null
  io.checks = []
})

describe('GDPR-RESTRICT-03: e-post till en begränsad kund', () => {
  it('blockerar köad e-post före leverantören', async () => {
    io.restricted = true
    const result = await processTenantEmailOutbox({ limit: 5 })
    expect(io.checks).toEqual([{ p_company_id: COMPANY, p_customer_id: CUSTOMER, p_operation: 'communications' }])
    expect(io.sent).toEqual([])
    expect(io.rows[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted' })
    expect(result).toMatchObject({ sent: 0, skipped: 1 })
  })

  it('skickar när kunden inte är begränsad', async () => {
    const result = await processTenantEmailOutbox({ limit: 5 })
    expect(io.sent).toHaveLength(1)
    expect(result).toMatchObject({ sent: 1 })
  })

  it('skickar inte när kontrollen misslyckas', async () => {
    io.restrictionError = { message: 'connection reset' }
    await processTenantEmailOutbox({ limit: 5 })
    expect(io.sent).toEqual([])
    expect(io.rows[0].status).not.toBe('sent')
  })
})
