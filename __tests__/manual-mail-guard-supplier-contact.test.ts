// Contract review 2026-12-17: AVT-080
// Which current-supplier contact categories count as a fullmakt address.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown as { client: unknown } }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.db.client } }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))

import {
  MANUAL_SUPPLIER_POA_CONTACT_TYPES,
  findCurrentSupplierManualContact,
} from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { queueManualSupplierInformationRequest } from '@/lib/customer-operations/manualSupplierInformationRequest'

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const site = { companyId: CO, customerId: 'customer-1', siteId: 'site-1' }

function contact(contactType: string, overrides: Row = {}): Row {
  return { id: `contact-${contactType}`, actor_id: 'actor-1', contact_type: contactType, channel: 'email', email: `${contactType}@supplier.example`,
    is_verified: true, verified_at: '2026-01-01T10:00:00Z', valid_from: '2026-01-01', valid_to: null, source: 'manual_admin', ...overrides }
}

function seed(contacts: Row[]): FakeDb {
  return createFakeDb({
    companies: [{ id: CO, legal_name: 'Synthetic El AB', org_number: '559999-9984' }],
    customers: [{ id: 'customer-1', company_id: CO, full_name: 'Synthetic Customer', personal_number: '199001011234', customer_number: 'K0001' }],
    customer_sites: [{ id: 'site-1', company_id: CO, customer_id: 'customer-1', current_supplier_id: 'supplier-1', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm', address_hash: 'hash-1', protected_identity: false }],
    electricity_suppliers: [{ id: 'supplier-1', company_id: null, is_active: true, platform_market_actor_id: 'actor-1' }],
    platform_market_actors: [{ id: 'actor-1', status: 'active', match_status: 'verified' }],
    platform_actor_roles: [{ actor_id: 'actor-1', actor_role: 'electricity_supplier', is_active: true }],
    platform_actor_contacts: contacts,
    customer_info_requests: [{ id: 'cir-1', company_id: CO, customer_id: 'customer-1', site_id: 'site-1', authorization_document_id: 'doc-1', target_party_type: 'current_supplier', status: 'ready_to_send', verified_payload: {} }],
    customer_authorization_documents: [{ id: 'doc-1', company_id: CO, customer_id: 'customer-1', site_id: 'site-1', power_of_attorney_id: 'poa-1', status: 'active' }],
    authorization_scopes: [{ id: 'scope-1', company_id: CO, customer_id: 'customer-1', authorization_document_id: 'doc-1', status: 'active', revoked_at: null, valid_from: '2026-01-01', valid_to: '2030-12-31', covers_current_supplier_contract: true }],
    grid_owner_information_requests: [], manual_email_outbox: [],
  })
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-18T12:00:00Z'))
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('AVT-080 fullmakt address categories', () => {
  it('documents poa, customer_service and switching as fullmakt addresses, in that order', () => {
    expect(MANUAL_SUPPLIER_POA_CONTACT_TYPES).toEqual(['poa', 'customer_service', 'switching'])
  })
  it.each(['poa', 'customer_service', 'switching'])('accepts a single verified %s address for a fullmakt send', async (type) => {
    port.db = seed([contact(type), contact('general')])
    expect(await findCurrentSupplierManualContact({ ...site, forFullmaktSend: true })).toMatchObject({ email: `${type}@supplier.example`, contactType: type })
  })
  it('does not use a general address alone as a fullmakt address', async () => {
    port.db = seed([contact('general')])
    expect(await findCurrentSupplierManualContact({ ...site, forFullmaktSend: true })).toBeNull()
  })
  it('routes a general-only supplier to manual verification instead of sending', async () => {
    const db = seed([contact('general')]); port.db = db
    const result = await queueManualSupplierInformationRequest({ ...site, customerInfoRequestId: 'cir-1', actorUserId: null })
    expect(result).toMatchObject({ status: 'needs_review', blockerCode: 'supplier_contact_general_requires_manual_verification' })
    expect(db.tables.manual_email_outbox).toHaveLength(0)
    expect(db.tables.customer_info_requests[0]).toMatchObject({ status: 'manual_review_required', blocker_code: 'supplier_contact_general_requires_manual_verification' })
  })
  it('keeps the strict identity check: unverified, ambiguous or another tenant\'s supplier is never used', async () => {
    port.db = seed([contact('poa', { is_verified: false })])
    expect(await findCurrentSupplierManualContact({ ...site, forFullmaktSend: true })).toBeNull()
    port.db = seed([contact('poa'), contact('poa', { id: 'contact-poa-2', email: 'annan@supplier.example' })])
    expect(await findCurrentSupplierManualContact({ ...site, forFullmaktSend: true })).toBeNull()
    const foreign = seed([contact('poa')])
    foreign.tables.electricity_suppliers[0].company_id = OTHER_CO
    port.db = foreign
    expect(await findCurrentSupplierManualContact({ ...site, forFullmaktSend: true })).toBeNull()
  })
})
