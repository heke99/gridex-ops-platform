// Owner decision 2026-12-19 (multi-facility fullmakt), queue side.
// A fullmakt of the same company and customer without a facility link covers
// every facility of that customer. Each queued manual e-mail is still bound to
// the one facility of its case and records which facility the use was for.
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

type Row = Record<string, unknown>
const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const GO = '44444444-4444-4444-8444-444444444444'
const POA = '55555555-5555-4555-8555-555555555555'

function poa(overrides: Row = {}): Row {
  return {
    id: POA, company_id: CO, customer_id: 'cu-1', site_id: null, customer_site_id: null, metering_point_id: null,
    status: 'signed', scope: 'facility_information_lookup', scope_summary: {}, accepted_at: '2026-09-01T10:00:00Z',
    signer_name: 'Anna Kund', signer_identity_number: '199001011234', method: 'bankid',
    fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text' } }, source: 'admin',
    valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...overrides,
  }
}

function site(id: string, customer = 'cu-1', company = CO): Row {
  return { id, company_id: company, customer_id: customer, grid_owner_id: GO, address_hash: `hash-${id}`, grid_area_code: 'ABC',
    street: `Gatan ${id}`, postal_code: '11122', city: 'Stockholm' }
}

function seed(poas: Row[]): FakeDb {
  return createFakeDb({
    customer_sites: [site('site-1'), site('site-2'), site('site-3', 'cu-2'), site('site-4', 'cu-1', OTHER_CO)],
    customers: [
      { id: 'cu-1', company_id: CO, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' },
      { id: 'cu-2', company_id: CO, customer_number: 'K2', full_name: 'Bo Kund', personal_number: '198001011234' },
    ],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    powers_of_attorney: poas,
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: [],
    manual_email_outbox: [],
    power_of_attorney_events: [],
    ediel_mailboxes: [],
  })
}

const run = (siteId: string, customerId = 'cu-1', companyId = CO) =>
  requestMissingFacilityInformation({ companyId, customerId, siteId, actorUserId: null })

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('customer-wide fullmakt: one use per facility', () => {
  it('queues facility A and facility B of the same customer, each bound to its own facility', async () => {
    const db = seed([poa()]); port.db = db
    const first = await run('site-1')
    const second = await run('site-2')
    expect(first).toMatchObject({ status: 'manual_email_queued', poaId: POA })
    expect(second).toMatchObject({ status: 'manual_email_queued', poaId: POA })
    const requests = db.tables.grid_owner_information_requests
    expect(requests.map((row) => row.customer_site_id).sort()).toEqual(['site-1', 'site-2'])
    expect(requests.every((row) => row.poa_id === POA && row.company_id === CO && row.customer_id === 'cu-1')).toBe(true)
    expect(db.tables.manual_email_outbox).toHaveLength(2)
    for (const row of db.tables.manual_email_outbox) {
      const request = requests.find((candidate) => candidate.id === row.request_id)!
      // The evidence names the one facility this use is for, never the other.
      expect((row.recipient_resolution as Row).poa_facility_use).toEqual({
        schema: 'gridex_poa_facility_use_v1', poa_id: POA, coverage: 'customer_wide',
        customer_site_id: request.customer_site_id, metering_point_id: null,
      })
      expect(((request.metadata as Row).poa_facility_use as Row).customer_site_id).toBe(request.customer_site_id)
      expect(String(row.body_text)).toContain(`Gatan ${String(request.customer_site_id)}`)
    }
  })

  it('records site coverage for a fullmakt bound to exactly the case facility', async () => {
    const db = seed([poa({ site_id: 'site-1', customer_site_id: 'site-1' })]); port.db = db
    expect(await run('site-1')).toMatchObject({ status: 'manual_email_queued', poaId: POA })
    expect((db.tables.manual_email_outbox[0].recipient_resolution as Row).poa_facility_use).toMatchObject({ coverage: 'site', customer_site_id: 'site-1' })
  })

  it('refuses a fullmakt bound to facility S2 for a case on facility S', async () => {
    const db = seed([poa({ site_id: 'site-2', customer_site_id: 'site-2' })]); port.db = db
    expect(await run('site-1')).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })

  it('refuses contradictory facility fields and a frozen acceptance for another facility', async () => {
    for (const overrides of [
      { site_id: 'site-1', customer_site_id: 'site-2' },
      { evidence_payload: { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: 'site-2' } } } },
    ]) {
      const db = seed([poa(overrides)]); port.db = db
      expect(await run('site-1')).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
      expect(db.tables.manual_email_outbox).toHaveLength(0)
    }
  })

  it('does not treat a metering-point-only fullmakt as customer-wide', async () => {
    const db = seed([poa({ metering_point_id: 'mp-9' })]); port.db = db
    expect(await run('site-1')).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
  })

  it('never uses a customer-wide fullmakt for a facility of another customer or company', async () => {
    const db = seed([poa()]); port.db = db
    // site-3 belongs to cu-2: under cu-1 it does not exist, under cu-2 the fullmakt is foreign.
    expect(await run('site-3')).toMatchObject({ status: 'blocked', nextAction: { code: 'customer_site_missing' } })
    expect(await run('site-3', 'cu-2')).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
    // site-4 belongs to another company: the tenant read never sees it.
    expect(await run('site-4')).toMatchObject({ status: 'blocked', nextAction: { code: 'customer_site_missing' } })
    expect(await run('site-4', 'cu-1', OTHER_CO)).toMatchObject({ status: 'blocked_missing_poa', poaId: null })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
  })
})
