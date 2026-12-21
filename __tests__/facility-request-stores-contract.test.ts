// The contract the facility-information request is made for is stored on the request
// (customer_contract_id), so the grid owner's answer continues with that contract when the
// facility has two signed contracts (facilityResponseOrchestrator reads it). The contract
// must belong to exactly the same company, customer and facility. Synthetic data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown } }))

vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return port.db.client },
}))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', async (orig) => ({
  ...(await orig<object>()),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', fromEmail: 'ops@gridex.example', replyToEmail: null }),
}))

import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '11111111-1111-4111-8111-111111111112'
const REQ = '22222222-2222-4222-8222-222222222222'
const GO = '44444444-4444-4444-8444-444444444444'
const POA = '55555555-5555-4555-8555-555555555555'
const CONTRACT = '66666666-6666-4666-8666-666666666661'
const OTHER_CONTRACT = '66666666-6666-4666-8666-666666666662'

function poa(overrides: Record<string, unknown> = {}) {
  return {
    id: POA, company_id: CO, customer_id: 'cu-1', site_id: 'site-1', status: 'signed', scope: 'facility_information_lookup',
    scope_summary: {}, accepted_at: '2026-09-01T10:00:00Z', signer_name: 'Anna Kund', signer_identity_number: '199001011234',
    method: 'bankid', fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text' } }, source: 'admin', valid_from: '2026-09-01', valid_to: '2099-01-01',
    revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...overrides,
  }
}

function seed(input: { poa?: Record<string, unknown>; request?: Record<string, unknown> | null; outbox?: Array<Record<string, unknown>> } = {}): FakeDb {
  return createFakeDb({
    customer_sites: [{ id: 'site-1', company_id: CO, customer_id: 'cu-1', grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' }],
    customers: [{ id: 'cu-1', company_id: CO, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    powers_of_attorney: [poa(input.poa)],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: input.request === null || input.request === undefined ? [] : [{
      id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', request_type: 'facility_identifier_lookup', channel: 'manual_email',
      grid_owner_id: GO, site_address_hash: 'hash-1', case_reference: 'GX-FIR-X', metadata: {}, created_at: '2026-09-02T00:00:00Z', ...input.request,
    }],
    customer_contracts: [
      { id: CONTRACT, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', site_id: null },
      { id: OTHER_CONTRACT, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', site_id: null },
      { id: 'other-site', company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-2', site_id: null },
      { id: 'other-customer', company_id: CO, customer_id: 'cu-2', customer_site_id: 'site-1', site_id: null },
      { id: 'other-company', company_id: OTHER_CO, customer_id: 'cu-1', customer_site_id: 'site-1', site_id: null },
    ],
    manual_email_outbox: input.outbox ?? [],
    power_of_attorney_events: [],
    ediel_mailboxes: [],
  })
}

const run = (contractId?: string | null) => requestMissingFacilityInformation({ companyId: CO, customerId: 'cu-1', siteId: 'site-1', contractId, actorUserId: null })

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('the contract of a facility-information request', () => {
  it('is stored on a new request', async () => {
    const db = seed(); port.db = db
    expect((await run(CONTRACT)).status).toBe('manual_email_queued')
    expect(db.tables.grid_owner_information_requests).toHaveLength(1)
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ company_id: CO, customer_contract_id: CONTRACT })
  })

  it('is stored on a request held for a missing fullmakt', async () => {
    const db = seed({ poa: { status: 'revoked', revoked_at: '2026-10-01T00:00:00Z' } }); port.db = db
    expect((await run(CONTRACT)).status).toBe('blocked_missing_poa')
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ status: 'blocked_missing_poa', customer_contract_id: CONTRACT })
  })

  it('is added to a reused request without a contract, and never replaces a stored one', async () => {
    const db = seed({ request: { status: 'blocked_missing_poa', customer_contract_id: null } }); port.db = db
    await run(CONTRACT)
    expect(db.tables.grid_owner_information_requests).toHaveLength(1)
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ id: REQ, customer_contract_id: CONTRACT })
    await run(OTHER_CONTRACT)
    expect(db.tables.grid_owner_information_requests[0]).toMatchObject({ customer_contract_id: CONTRACT })
  })

  it.each(['other-site', 'other-customer', 'other-company', 'unknown'])('refuses a contract that does not belong to the customer and facility: %s', async (contractId) => {
    const db = seed(); port.db = db
    const result = await run(contractId)
    expect(result).toMatchObject({ status: 'blocked', requestId: null, blockers: [{ code: 'contract_not_found_for_site' }] })
    expect(db.tables.grid_owner_information_requests).toHaveLength(0)
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('without a contract the request is made for the facility only, as before', async () => {
    const db = seed(); port.db = db
    expect((await run()).status).toBe('manual_email_queued')
    expect(db.tables.grid_owner_information_requests[0].customer_contract_id ?? null).toBeNull()
  })
})
