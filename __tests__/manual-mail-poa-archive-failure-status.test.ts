// Samlad åtgärdsplan 2026-12-19, avsnitt 13 punkt 5 (callers in the manual-mail scope):
// an archive failure with a known cause keeps its own status instead of the
// generic poa_document_archive_required. Two companies: the failure in one
// company never touches the other company's case.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
type Scope = { companyId: string; customerId: string; powerOfAttorneyId: string }
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown }, failFor: null as null | ((scope: { companyId: string }) => Error | null) }))

vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => undefined }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/email/manualOperationsMailbox', async (orig) => ({
  ...(await orig<object>()),
  resolveManualOperationsMailbox: async () => ({ id: 'mbx', mailboxType: 'facility_information_request', fromEmail: 'ops@gridex.example', replyToEmail: null }),
}))
vi.mock('@/lib/customers/poaDocuments', async (orig) => {
  const actual = await orig<typeof import('@/lib/customers/poaDocuments')>()
  return {
    ...actual,
    ensurePoaPdfArchive: async (scope: Scope) => {
      const failure = port.failFor?.(scope)
      if (failure) throw failure
      return actual.ensurePoaPdfArchive(scope)
    },
  }
})

import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformationCore'
import { queueManualSupplierInformationRequest } from '@/lib/customer-operations/manualSupplierInformationRequest'
import { poaArchiveFailureIssue } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { PoaAcceptanceIdentityUncertainError } from '@/lib/customers/poaDocuments'
import { FullmaktPdfUnsupportedCharactersError } from '@/lib/email/fullmaktPdf'

const CO_A = '11111111-1111-4111-8111-111111111111'
const CO_B = '66666666-6666-4666-8666-666666666666'
const GO = '44444444-4444-4444-8444-444444444444'

const failures = {
  identity: () => new PoaAcceptanceIdentityUncertainError(['anläggning']),
  characters: () => new FullmaktPdfUnsupportedCharactersError(['U+1F600']),
}

function poaRow(companyId: string, overrides: Row = {}): Row {
  return {
    id: `poa-${companyId}`, company_id: companyId, customer_id: `cu-${companyId}`, site_id: `site-${companyId}`, status: 'signed', scope: 'facility_information_lookup',
    scope_summary: {}, accepted_at: '2026-09-01T10:00:00Z', signer_name: 'Anna Kund', signer_identity_number: '199001011234',
    method: 'bankid', fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted authorization text' } }, source: 'admin',
    valid_from: '2026-09-01', valid_to: '2099-01-01', revoked_at: null, created_at: '2026-09-01T10:00:00Z', ...overrides,
  }
}

function facilityTables(companyId: string, orgNumber: string) {
  return {
    customer_sites: [{ id: `site-${companyId}`, company_id: companyId, customer_id: `cu-${companyId}`, grid_owner_id: GO, address_hash: 'hash-1', grid_area_code: 'ABC', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm' }],
    customers: [{ id: `cu-${companyId}`, company_id: companyId, customer_number: 'K1', full_name: 'Anna Kund', personal_number: '199001011234' }],
    companies: [{ id: companyId, legal_name: `Elbolaget ${orgNumber}`, org_number: orgNumber }],
    powers_of_attorney: [poaRow(companyId)],
  }
}

function seedFacility(): FakeDb {
  const a = facilityTables(CO_A, '559999-9984'), b = facilityTables(CO_B, '559999-9992')
  return createFakeDb({
    customer_sites: [...a.customer_sites, ...b.customer_sites],
    customers: [...a.customers, ...b.customers],
    companies: [...a.companies, ...b.companies],
    powers_of_attorney: [...a.powers_of_attorney, ...b.powers_of_attorney],
    grid_owner_contact_channels: [{ id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example', source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z' }],
    grid_owner_information_requests: [], manual_email_outbox: [], power_of_attorney_events: [], ediel_mailboxes: [],
  })
}

const runFacility = (companyId: string) => requestMissingFacilityInformation({ companyId, customerId: `cu-${companyId}`, siteId: `site-${companyId}`, actorUserId: null })

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
  vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', '')
  port.failFor = null
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

describe('poaArchiveFailureIssue', () => {
  it('keeps the identity-uncertain status and names only the uncertain parties', () => {
    expect(poaArchiveFailureIssue(failures.identity())).toMatchObject({ code: 'poa_acceptance_identity_uncertain', detail: { uncertain: ['anläggning'] } })
  })
  it('keeps the unsupported-characters status and the code points', () => {
    expect(poaArchiveFailureIssue(failures.characters())).toMatchObject({ code: 'poa_pdf_unsupported_characters', detail: { code_points: ['U+1F600'] } })
  })
  it('leaves other failures to the generic archive status', () => {
    expect(poaArchiveFailureIssue(new Error('storage down'))).toBeNull()
    expect(poaArchiveFailureIssue({ code: 'poa_acceptance_identity_uncertain' })).toBeNull()
  })
})

describe('grid-owner facility request (requestMissingFacilityInformationCore)', () => {
  it.each(Object.entries(failures))('records %s as its own status in company A only', async (_label, make) => {
    const db = seedFacility(); port.db = db
    const failure = make()
    port.failFor = (scope) => scope.companyId === CO_A ? failure : null
    const resultA = await runFacility(CO_A)
    const resultB = await runFacility(CO_B)

    const code = (failure as Error & { code: string }).code
    expect(resultA).toMatchObject({ status: 'needs_review', nextAction: { code } })
    expect(resultA.blockers?.[0]).toMatchObject({ code, message: failure.message })
    const requestA = db.tables.grid_owner_information_requests.find((row) => row.company_id === CO_A)!
    expect(requestA).toMatchObject({ status: 'needs_review', last_error_code: code })
    expect((requestA.metadata as Row).blocked_reason).toBe(code)

    // Company B is unaffected: its own case is queued with its own fullmakt.
    expect(resultB.status).toBe('manual_email_queued')
    expect(db.tables.manual_email_outbox).toHaveLength(1)
    expect(db.tables.manual_email_outbox[0]).toMatchObject({ company_id: CO_B })
    const requestB = db.tables.grid_owner_information_requests.find((row) => row.company_id === CO_B)!
    expect(requestB.last_error_code ?? null).toBeNull()
  })

  it('keeps the generic status for an unknown archive failure', async () => {
    const db = seedFacility(); port.db = db
    port.failFor = (scope) => scope.companyId === CO_A ? new Error('synthetic storage failure') : null
    expect(await runFacility(CO_A)).toMatchObject({ status: 'needs_review', nextAction: { code: 'poa_document_archive_required' } })
  })
})

function seedSupplier(): FakeDb {
  const supplierRows = (companyId: string, orgNumber: string) => ({
    companies: { id: companyId, legal_name: `Synthetic El ${orgNumber}`, org_number: orgNumber, status: 'active', is_active: true },
    customers: { id: `customer-${companyId}`, company_id: companyId, full_name: 'Synthetic Customer', personal_number: '199001011234', customer_number: 'K0001' },
    customer_sites: { id: `site-${companyId}`, company_id: companyId, customer_id: `customer-${companyId}`, current_supplier_id: 'supplier-1', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm', address_hash: 'hash-1', facility_data_status: 'facility_verified', protected_identity: false },
    customer_info_requests: { id: `cir-${companyId}`, company_id: companyId, customer_id: `customer-${companyId}`, site_id: `site-${companyId}`, metering_point_id: null, authorization_document_id: `doc-${companyId}`, request_type: 'supplier_contract_information', target_party_type: 'current_supplier', status: 'ready_to_send', verified_payload: {}, requested_data_categories: ['binding_period', 'notice_period'], grid_owner_data_request_id: null, outbound_request_id: null, ediel_message_id: null },
    customer_authorization_documents: { id: `doc-${companyId}`, company_id: companyId, customer_id: `customer-${companyId}`, site_id: `site-${companyId}`, metering_point_id: null, power_of_attorney_id: `poa-${companyId}`, customer_contract_id: null, document_type: 'power_of_attorney', status: 'active' },
    authorization_scopes: { id: `scope-${companyId}`, company_id: companyId, customer_id: `customer-${companyId}`, authorization_document_id: `doc-${companyId}`, status: 'active', revoked_at: null, valid_from: '2026-01-01', valid_to: '2030-12-31', covers_current_supplier_contract: true, created_at: '2026-01-01T00:00:00Z' },
    powers_of_attorney: { id: `poa-${companyId}`, company_id: companyId, customer_id: `customer-${companyId}`, site_id: `site-${companyId}`, customer_site_id: `site-${companyId}`, document_id: `doc-${companyId}`, status: 'signed', scope: 'current_supplier_contract', signed_scope_snapshot: ['current_supplier_contract'], accepted_at: '2026-01-01T10:00:00Z', signed_at: '2026-01-01T10:00:00Z', signer_name: 'Synthetic Customer', signer_identity_number: '199001011234', method: 'website_acceptance', fullmakt_snapshot: { legal_text: { title: 'Fullmakt', body: 'Synthetic accepted contract information scope.' } }, source: 'admin', valid_from: '2026-01-01', valid_to: '2030-12-31', revoked_at: null, evidence_payload: { verification_reference: `synthetic-verification-${companyId}` }, metadata: {}, document_path: null, updated_at: null },
  })
  const a = supplierRows(CO_A, '559999-9984'), b = supplierRows(CO_B, '559999-9992')
  const both = <K extends keyof typeof a>(key: K) => [a[key], b[key]] as Row[]
  return createFakeDb({
    companies: both('companies'), customers: both('customers'), customer_sites: both('customer_sites'),
    customer_info_requests: both('customer_info_requests'), customer_authorization_documents: both('customer_authorization_documents'),
    authorization_scopes: both('authorization_scopes'), powers_of_attorney: both('powers_of_attorney'),
    electricity_suppliers: [{ id: 'supplier-1', company_id: null, name: 'Synthetic supplier', is_active: true, platform_market_actor_id: 'actor-1' }],
    platform_market_actors: [{ id: 'actor-1', status: 'active', match_status: 'verified' }],
    platform_actor_roles: [{ actor_id: 'actor-1', actor_role: 'electricity_supplier', is_active: true }],
    platform_actor_contacts: [{ id: 'contact-1', actor_id: 'actor-1', contact_type: 'poa', channel: 'email', email: 'fullmakt@supplier.example', is_verified: true, verified_at: '2026-01-01T10:00:00Z', valid_from: '2026-01-01', valid_to: null, source: 'manual_admin' }],
    manual_communication_mailboxes: [{ id: 'mailbox-1', company_id: null, mailbox_type: 'manual_supplier_switch', environment: 'production', from_email: 'leverantorsbyte@gridex.example', is_active: true, is_verified: true }],
    grid_owner_information_requests: [], manual_email_outbox: [], metering_points: [], grid_owner_contact_channels: [], customer_contracts: [], ediel_mailboxes: [], market_calendar_days: [],
  })
}

const runSupplier = (companyId: string) => queueManualSupplierInformationRequest({
  companyId, customerId: `customer-${companyId}`, siteId: `site-${companyId}`, customerInfoRequestId: `cir-${companyId}`, actorUserId: null,
})

describe('current-supplier request (manualSupplierInformationRequest)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-18T12:00:00Z')) })

  it.each(Object.entries(failures))('records %s as its own blocker in company A only', async (_label, make) => {
    const db = seedSupplier(); port.db = db
    const failure = make()
    port.failFor = (scope) => scope.companyId === CO_A ? failure : null
    const resultA = await runSupplier(CO_A)
    const resultB = await runSupplier(CO_B)

    const code = (failure as Error & { code: string }).code
    expect(resultA).toMatchObject({ status: 'needs_review', blockerCode: code, blockerReason: failure.message })
    const cirA = db.tables.customer_info_requests.find((row) => row.company_id === CO_A)!
    expect(cirA).toMatchObject({ status: 'manual_review_required', blocker_code: code })

    expect(resultB.status).toBe('queued')
    const cirB = db.tables.customer_info_requests.find((row) => row.company_id === CO_B)!
    expect(cirB.blocker_code ?? null).toBeNull()
    expect(db.tables.manual_email_outbox.map((row) => row.company_id)).toEqual([CO_B])
  })

  it('keeps the generic blocker for an unknown archive failure', async () => {
    const db = seedSupplier(); port.db = db
    port.failFor = (scope) => scope.companyId === CO_A ? new Error('synthetic storage failure') : null
    expect(await runSupplier(CO_A)).toMatchObject({ status: 'needs_review', blockerCode: 'poa_document_archive_required' })
  })
})
