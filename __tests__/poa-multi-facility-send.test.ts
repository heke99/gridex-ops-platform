// Owner decision 2026-12-19 (multi-facility fullmakt), send side.
// The worker's final check accepts a customer-wide fullmakt (same company and
// customer, no facility link) for the one facility of each case, as long as
// that facility still belongs to the customer. Everything else stays refused.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { minimalPdf } from './helpers/minimalPdf'
import { prepareGridOwnerFullPoa } from './helpers/gridOwnerFullPoa'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown }, sends: [] as Array<Record<string, unknown>> }))

vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'ok', company_status: 'active' }),
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    sendEmail: async (input: Record<string, unknown>) => {
      port.sends.push(input)
      return { providerMessageId: `msg-${port.sends.length}`, status: 'sent' as const }
    },
  }),
}))

import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const GO = '44444444-4444-4444-8444-444444444444'
const PDF_BYTES = minimalPdf('arkiverad kundgemensam fullmakt')
const PDF = PDF_BYTES.toString('base64')
const SHA = createHash('sha256').update(PDF_BYTES).digest('hex')
const ARCHIVE_PATH = `companies/${CO}/customers/cu-1/powers-of-attorney/poa-cw/fullmakt-${SHA}.pdf`

function customerWide(overrides: Row = {}): Row {
  return {
    id: 'poa-cw', company_id: CO, customer_id: 'cu-1', site_id: null, customer_site_id: null, metering_point_id: null, status: 'signed',
    accepted_at: '2026-09-01T10:00:00Z', signed_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null,
    signed_scope_snapshot: ['facility_information_lookup'], scope_summary: { scopes: ['facility_information_lookup'] }, scope: 'supplier_switch',
    signer_name: 'Anna Kund', signer_identity_number: '199001011234', method: 'admin_recorded', source: 'admin',
    document_path: ARCHIVE_PATH, metadata: { document_archive: { path: ARCHIVE_PATH, sha256: SHA } }, ...overrides,
  }
}

function outboxRow(n: number, poa: Row): Row {
  return {
    id: `out-${n}`, company_id: CO, request_id: `req-${n}`, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
    from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: 'S', body_html: '<p>x</p>', body_text: 'x',
    attachments: [{ filename: `fullmakt-${n}.pdf`, content: PDF, contentType: 'application/pdf', kind: 'power_of_attorney_archived_pdf',
      poa_id: poa.id, poa_document_path: ARCHIVE_PATH, poa_evidence_fingerprint: poaMailEvidenceFingerprint(poa), expected_sha256: SHA, size_bytes: PDF_BYTES.length }],
    status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
    attempts: 0, idempotency_key: `manual-facility-request:key-${n}`, provider_idempotency_key: `manual-facility-request:key-${n}`,
    updated_at: '2026-10-01T00:00:00.000Z',
    recipient_resolution: {
      resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example',
      sender_binding: { mailbox_id: 'mbx-1', channel_type: 'facility_information_request', from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', environment: 'production', agent_company_id: CO, agent_organization_number: '559999-9984' },
    },
  }
}

function requestRow(n: number, siteId: string, overrides: Row = {}): Row {
  return {
    id: `req-${n}`, company_id: CO, customer_id: 'cu-1', customer_site_id: siteId, request_type: 'facility_identifier_lookup',
    status: 'manual_email_queued', grid_owner_id: GO, poa_id: 'poa-cw', requires_poa: true,
    recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: 'cc-1',
    metadata: { channel_type: 'facility_information_request' }, ...overrides,
  }
}

function seed(input: { poa?: Row; cases: Array<{ siteId: string; request?: Row }> }): FakeDb {
  const poa = input.poa ?? customerWide()
  return prepareGridOwnerFullPoa(createFakeDb({
    manual_email_outbox: input.cases.map((_, i) => outboxRow(i + 1, poa)),
    grid_owner_information_requests: input.cases.map((entry, i) => requestRow(i + 1, entry.siteId, entry.request)),
    powers_of_attorney: [poa],
    grid_owner_contact_channels: [{
      id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example',
      source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z',
    }],
    customer_sites: [
      { id: 'site-1', company_id: CO, customer_id: 'cu-1' },
      { id: 'site-2', company_id: CO, customer_id: 'cu-1' },
      { id: 'site-3', company_id: CO, customer_id: 'cu-2' },
      { id: 'site-4', company_id: OTHER_CO, customer_id: 'cu-1' },
    ],
    customers: [{ id: 'cu-1', company_id: CO }, { id: 'cu-2', company_id: CO }],
    companies: [{ id: CO, legal_name: 'Elbolaget AB', org_number: '559999-9984' }],
    manual_communication_mailboxes: [{ id: 'mbx-1', company_id: null, mailbox_type: 'facility_information_request', environment: 'production', from_email: 'ops@gridex.example', reply_to_email: 'ops@gridex.example', is_active: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    metering_points: [], customer_contracts: [], ediel_mailboxes: [],
  }))
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.sends = []
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('pure coverage rule', () => {
  const target = { companyId: CO, customerId: 'cu-1', siteId: 'site-1' }
  it('reads no facility link as customer-wide and a facility link as that facility only', () => {
    expect(poaCoversFacility(customerWide(), target)).toEqual({ ok: true, coverage: 'customer_wide', siteId: 'site-1' })
    expect(poaCoversFacility(customerWide(), { ...target, siteId: 'site-2' })).toEqual({ ok: true, coverage: 'customer_wide', siteId: 'site-2' })
    expect(poaCoversFacility(customerWide({ site_id: 'site-1' }), target)).toMatchObject({ ok: true, coverage: 'site' })
    expect(poaCoversFacility(customerWide({ customer_site_id: 'site-2' }), target)).toMatchObject({ ok: false, code: 'poa_facility_mismatch' })
  })
  it('refuses contradictions, point-only rows, another customer, another company and a case without facility', () => {
    expect(poaCoversFacility(customerWide({ site_id: 'site-1', customer_site_id: 'site-2' }), target)).toMatchObject({ ok: false, code: 'poa_facility_fields_contradict' })
    expect(poaCoversFacility(customerWide({ evidence_payload: { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: 'site-2' } } } }), target))
      .toMatchObject({ ok: false, code: 'poa_facility_fields_contradict' })
    expect(poaCoversFacility(customerWide({ metering_point_id: 'mp-1' }), target)).toMatchObject({ ok: false, code: 'poa_facility_unbound' })
    expect(poaCoversFacility(customerWide({ customer_id: 'cu-2' }), target)).toMatchObject({ ok: false, code: 'poa_customer_mismatch' })
    expect(poaCoversFacility(customerWide({ customer_id: null }), target)).toMatchObject({ ok: false, code: 'poa_customer_mismatch' })
    expect(poaCoversFacility(customerWide({ company_id: OTHER_CO }), target)).toMatchObject({ ok: false, code: 'poa_company_mismatch' })
    expect(poaCoversFacility(customerWide(), { ...target, siteId: null })).toMatchObject({ ok: false, code: 'poa_facility_unbound' })
  })
  it('accepts a frozen acceptance record that agrees with the row', () => {
    const frozen = (siteId: string | null) => ({ evidence_payload: { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: siteId } } } })
    expect(poaCoversFacility(customerWide(frozen(null)), target)).toMatchObject({ ok: true, coverage: 'customer_wide' })
    expect(poaCoversFacility(customerWide({ site_id: 'site-1', ...frozen('site-1') }), target)).toMatchObject({ ok: true, coverage: 'site' })
  })
})

describe('worker final check with a customer-wide fullmakt', () => {
  it('hands over the case for facility A and the case for facility B, each for its own facility', async () => {
    const db = seed({ cases: [{ siteId: 'site-1' }, { siteId: 'site-2' }] }); port.db = db
    const result = await processManualEmailOutbox({ companyId: CO })
    expect(result.sent).toBe(2)
    expect(port.sends).toHaveLength(2)
    expect(db.tables.manual_email_outbox.map((row) => row.status)).toEqual(['sent', 'sent'])
    expect(db.tables.grid_owner_information_requests.map((row) => [row.customer_site_id, row.status]))
      .toEqual([['site-1', 'waiting_manual_response'], ['site-2', 'waiting_manual_response']])
    // The sent evidence names the facility each use was for.
    expect(db.tables.manual_email_outbox.map((row) => (row.recipient_resolution as Row).poa_facility_use)).toEqual([
      { schema: 'gridex_poa_facility_use_v1', poa_id: 'poa-cw', coverage: 'customer_wide', customer_site_id: 'site-1', metering_point_id: null },
      { schema: 'gridex_poa_facility_use_v1', poa_id: 'poa-cw', coverage: 'customer_wide', customer_site_id: 'site-2', metering_point_id: null },
    ])
  })

  it('stops a queued row whose recorded use names another facility than its case', async () => {
    const db = seed({ cases: [{ siteId: 'site-1' }] })
    db.tables.manual_email_outbox[0].recipient_resolution = { ...(db.tables.manual_email_outbox[0].recipient_resolution as Row),
      poa_facility_use: { schema: 'gridex_poa_facility_use_v1', poa_id: 'poa-cw', coverage: 'customer_wide', customer_site_id: 'site-2', metering_point_id: null } }
    port.db = db
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_facility_use_mismatch' })
  })

  it('stops a case whose facility belongs to another customer or company', async () => {
    for (const siteId of ['site-3', 'site-4']) {
      port.sends = []
      const db = seed({ cases: [{ siteId }] }); port.db = db
      await processManualEmailOutbox({ companyId: CO })
      expect(port.sends).toHaveLength(0)
      expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_facility_mismatch' })
    }
  })

  it('stops when the facility moved to another customer after queueing', async () => {
    const db = seed({ cases: [{ siteId: 'site-2' }] })
    db.tables.customer_sites[1].customer_id = 'cu-2'
    port.db = db
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_facility_mismatch' })
  })

  it('stops a customer-wide fullmakt of another customer and a fullmakt with contradictory facility fields', async () => {
    for (const [poa, code] of [
      [customerWide({ customer_id: 'cu-2' }), 'poa_customer_mismatch'],
      [customerWide({ site_id: 'site-1', customer_site_id: 'site-2' }), 'poa_facility_fields_contradict'],
      [customerWide({ customer_site_id: 'site-2' }), 'poa_facility_mismatch'],
    ] as const) {
      port.sends = []
      const db = seed({ poa, cases: [{ siteId: 'site-1' }] }); port.db = db
      await processManualEmailOutbox({ companyId: CO })
      expect(port.sends).toHaveLength(0)
      expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: code })
    }
  })

  it('keeps the contract binding: a customer-wide fullmakt linked to a contract of another facility is stopped', async () => {
    const poa = customerWide({ customer_contract_id: 'ct-2' })
    const db = seed({ poa, cases: [{ siteId: 'site-1' }] })
    db.tables.customer_contracts = [{ id: 'ct-2', company_id: CO, customer_id: 'cu-1', site_id: 'site-2', customer_site_id: 'site-2' }]
    port.db = db
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(db.tables.manual_email_outbox[0]).toMatchObject({ status: 'failed', last_error_code: 'poa_contract_link_mismatch' })
  })
})
