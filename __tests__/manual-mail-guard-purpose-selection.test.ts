// Contract review 2026-12-17: AVT-075 (selection), AVT-078 (queue lock), AVT-079, AVT-081 (queue binding), AVT-083
// One purpose decision rule from the signed scope list for selection,
// display (poaScopeAllows is the readiness consumer) and sending.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown } }))

vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', async (orig) => ({
  ...(await orig<object>()),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', environment: 'production', fromEmail: 'ops@gridex.example', replyToEmail: null }),
}))

import { manualPoaPurposeDecision, poaScopeAllows, requiredScopeForManualRequest } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'

const CO = '11111111-1111-4111-8111-111111111111'
const POA = '55555555-5555-4555-8555-555555555555'
const GO = '44444444-4444-4444-8444-444444444444'

describe('AVT-079 purpose decision rule', () => {
  it('reads the purpose from the signed list, never from the default scope text or a wildcard', () => {
    expect(manualPoaPurposeDecision({ scope: 'supplier_switch', signed_scope_snapshot: [] }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'review', reason: 'poa_signed_scope_list_missing' })
    expect(poaScopeAllows({ scope: 'all' }, 'facility_information_lookup')).toBe(false)
    expect(manualPoaPurposeDecision({ scope: 'supplier_switch', signed_scope_snapshot: ['current_supplier_contract'] }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'denied', source: 'signed_scope_snapshot' })
  })
  it('accepts the signed list in its fixed order and the grid-data coverage of the market model', () => {
    for (const scopes of [['facility_information_lookup'], ['grid_owner_data'], ['supplier_switch']]) {
      expect(manualPoaPurposeDecision({ signed_scope_snapshot: scopes }, 'facility_information_lookup').decision).toBe('allowed')
    }
    expect(manualPoaPurposeDecision({ signed_scope_snapshot: [], fullmakt_snapshot: { scopes: ['facility_information_lookup'] } }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'allowed', source: 'fullmakt_snapshot' })
    expect(manualPoaPurposeDecision({ scope_summary: { scopes: ['grid_owner_data'] } }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'allowed', source: 'scope_summary' })
    expect(manualPoaPurposeDecision({ scope: 'facility_information_lookup' }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'allowed', source: 'legacy_scope_text' })
    expect(manualPoaPurposeDecision({ signed_scope_snapshot: ['facility_information_lookup'] }, 'current_supplier_contract').decision).toBe('denied')
  })
  it('sends contradictory fields to manual review instead of choosing one', () => {
    expect(manualPoaPurposeDecision({ signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['current_supplier_contract'] } }, 'facility_information_lookup'))
      .toMatchObject({ decision: 'review', reason: 'poa_scope_fields_contradict' })
    expect(manualPoaPurposeDecision({ signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { facility_information_lookup: false } }, 'facility_information_lookup').decision).toBe('review')
    expect(manualPoaPurposeDecision({ signed_scope_snapshot: ['current_supplier_contract'], scope_summary: { facility_information_lookup: true } }, 'facility_information_lookup').decision).toBe('review')
    // An object flag alone is not a signed list.
    expect(poaScopeAllows({ scope: 'customer_portal', scope_summary: { facility_information_lookup: true } }, 'facility_information_lookup')).toBe(false)
  })
  it('maps each letter type to one required purpose', () => {
    expect(requiredScopeForManualRequest({ request_type: 'facility_identifier_lookup' })).toBe('facility_information_lookup')
    expect(requiredScopeForManualRequest({ request_type: 'current_supplier_contract_information_request' })).toBe('current_supplier_contract')
  })
})

function poa(overrides: Row = {}): Row {
  return {
    id: POA, company_id: CO, customer_id: 'cu-1', site_id: 'site-1', status: 'signed', scope: 'supplier_switch',
    signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['facility_information_lookup'] },
    accepted_at: '2026-09-01T10:00:00Z', signer_name: 'Anna Kund', signer_identity_number: '199001011234', method: 'bankid',
    fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text' } }, source: 'admin',
    valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...overrides,
  }
}

function seed(poas: Row[]): FakeDb {
  return createFakeDb({
    customer_sites: [{ id: 'site-1', company_id: CO, customer_id: 'cu-1', grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' }],
    customers: [{ id: 'cu-1', company_id: CO, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    powers_of_attorney: poas,
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: [], manual_email_outbox: [], power_of_attorney_events: [], ediel_mailboxes: [],
  })
}

const run = () => requestMissingFacilityInformation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1', actorUserId: null })

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('selection uses the same rule and both facility fields', () => {
  it('does not select a fullmakt whose only grant is the default scope text', async () => {
    const db = seed([poa({ signed_scope_snapshot: [], scope_summary: {}, scope: 'supplier_switch' })]); port.db = db
    expect((await run()).status).toBe('blocked_missing_poa')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
  it('does not select a fullmakt whose site_id and customer_site_id point to different facilities', async () => {
    const db = seed([poa({ customer_site_id: 'site-2' })]); port.db = db
    expect((await run()).status).toBe('blocked_missing_poa')
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
  it('queues the one authorised extract with its archive hash locked (AVT-077/078)', async () => {
    const db = seed([poa()]); port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    const attachments = db.tables.manual_email_outbox[0].attachments as Row[]
    expect(attachments).toHaveLength(1)
    const bytes = Buffer.from(String(attachments[0].content), 'base64')
    const sha = createHash('sha256').update(bytes).digest('hex')
    expect(attachments[0]).toMatchObject({ kind: 'power_of_attorney_archived_pdf', poa_id: POA, expected_sha256: sha, size_bytes: bytes.length })
    const archived = db.tables.powers_of_attorney[0]
    expect(archived.document_path).toBe(attachments[0].poa_document_path)
    expect((archived.metadata as { document_archive: Row }).document_archive.sha256).toBe(sha)
  })
})

describe('AVT-081 the queued first request carries its sender binding', () => {
  it('binds mailbox, addresses, environment and the acting company', async () => {
    const db = seed([poa()]); port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    const resolution = db.tables.manual_email_outbox[0].recipient_resolution as Row
    expect(resolution.sender_binding).toEqual({
      mailbox_id: 'mbx', channel_type: 'facility_information_request', environment: 'production',
      from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example',
      agent_company_id: CO, agent_organization_number: '559999-9984', agent_role: 'tenant_power_of_attorney_agent',
    })
  })
})

describe('AVT-083 the attached_to_email event is verified, never ignored', () => {
  it('records the event with the locked attachment hash on a fresh queue', async () => {
    const db = seed([poa()]); port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    const event = db.tables.power_of_attorney_events.find((row) => row.event_type === 'attached_to_email')!
    const attachment = (db.tables.manual_email_outbox[0].attachments as Row[])[0]
    expect(event).toMatchObject({ company_id: CO, power_of_attorney_id: POA,
      payload: { email_outbox_id: db.tables.manual_email_outbox[0].id, attachment_sha256: attachment.expected_sha256 } })
  })
  it('stops the fresh queue row and puts the case on review when the event write fails', async () => {
    const db = seed([poa()]); port.db = db
    db.hooks.push(({ table, op }) => table === 'power_of_attorney_events' && op === 'insert' ? { code: '57014', message: 'synthetic write failure' } : null)
    const result = await run()
    expect(result).toMatchObject({ status: 'needs_review', nextAction: { code: 'poa_attachment_event_not_recorded' } })
    expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_attachment_event_not_recorded' })
    expect((db.tables.manual_email_outbox[0].attachments as Row[])[0].content).toBeUndefined()
    expect(db.tables.grid_owner_information_requests[0].status).toBe('needs_review')
  })
})
