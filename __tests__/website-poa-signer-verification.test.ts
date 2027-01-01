// ediel-defect: D2-FULLMAKT-WEBBPASTAENDE
// A website fullmakt was stored as status 'signed' on the tenant site's claim
// alone (signer name, identity number and method), with
// signature_verification_status 'not_verified', and the signer's identity
// number was never validated or compared with the customer. 'signed' unlocks
// Z03. Now the signer identity is normalised and compared with the customer's
// personnummer (private) or the signer is flagged for manual authority review
// (business), and an unverified claim is stored as 'pending_verification'.
// All identity numbers are synthetic.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanonicalOnboardingCommand } from '@/lib/customers/canonicalOnboarding'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

type Row = Record<string, unknown>
vi.mock('server-only', () => ({}))
const COMPANY = '00000000-0000-4000-8000-0000000005e1'
const OWNER = '00000000-0000-4000-8000-0000000005e2'
const CUSTOMER = '00000000-0000-4000-8000-0000000005e3'
const PERSON = '198112189876'
const OTHER_PERSON = '196408233234'
const ORG = '5560360793'

const io = vi.hoisted(() => ({
  commands: [] as CanonicalOnboardingCommand[],
  rows: {} as Record<string, Row[]>,
  inserts: [] as Array<{ table: string; row: Row }>,
  updates: [] as Array<{ table: string; row: Row }>,
  rejectEventInsert: false,
  customer: null as Row | null,
}))

// Data API boundary only. The schema normaliser, readiness, onboarding command
// builder, POA verification and Legal repair writer all run unmodified.
vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const filters: Row = {}
    let op: 'select' | 'insert' | 'update' = 'select'
    const single = () => {
      if (io.rejectEventInsert && table === 'power_of_attorney_events' && op === 'insert') {
        return { data: null, error: { code: '23514', message: 'application@example.test' } }
      }
      if (op === 'insert') return { data: { id: `${table}-${io.inserts.length}` }, error: null }
      if (op === 'update') return { data: null, error: null }
      if (table === 'customers' && io.customer) {
        return { data: Object.entries(filters).every(([key, value]) => io.customer?.[key] === value) ? io.customer : null, error: null }
      }
      return { data: (io.rows[table] ?? []).find(row => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null, error: null }
    }
    const list = () => (op === 'select' ? { data: [], error: null } : single())
    const query = {
      select: () => query, in: () => query, is: () => query, or: () => query, order: () => query, limit: () => query,
      eq: (field: string, value: unknown) => { filters[field] = value; return query },
      insert: (row: Row | Row[]) => { op = 'insert'; for (const item of Array.isArray(row) ? row : [row]) io.inserts.push({ table, row: item }); return query },
      update: (row: Row) => { op = 'update'; io.updates.push({ table, row }); return query },
      single: async () => single(),
      maybeSingle: async () => single(),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(list()).then(resolve, reject),
    }
    return query
  }
  return {
    supabaseService: {
      rpc: async (name: string, args: { p_command: CanonicalOnboardingCommand }) => {
        if (name !== 'canonical_onboard_customer_graph') throw new Error(`Unexpected RPC: ${name}`)
        const command = args.p_command
        io.commands.push(command)
        const customer = { ...command.customer, id: 'customer-5e', company_id: command.company_id, customer_number: 'SYNTHETIC-5E' }
        io.rows.customers = [customer]
        io.rows.customer_sites = command.site ? [{ ...command.site, id: 'site-5e', company_id: command.company_id }] : []
        io.rows.metering_points = command.metering_point ? [{ ...command.metering_point, id: 'meter-5e', company_id: command.company_id }] : []
        return { error: null, data: {
          ok: true, code: 'customer_onboarding_committed', operation_id: 'operation-5e', correlation_id: command.correlation_id,
          customer_id: customer.id, customer_number: customer.customer_number, created_new_customer: true,
          site_id: io.rows.customer_sites[0]?.id ?? null, metering_point_id: io.rows.metering_points[0]?.id ?? null,
          contract_id: null, price_snapshot_id: null,
        } }
      },
      from: builder,
      storage: { from: () => ({ upload: async (path: string) => ({ data: { path }, error: null }) }) },
    },
  }
})
const archive = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async (scope: unknown) => { archive.calls.push(scope); return { path: 'synthetic.pdf' } } }))

import { assessWebsitePoaVerification, ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { ensureWebsitePowerOfAttorney, websitePowerOfAttorneyResponseState } from '@/lib/website/customerApplicationLegal'
import { websitePoaContinuationGate } from '@/lib/website/customerApplicationRepair'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'

const TODAY = new Date('2026-12-07T12:00:00Z')

describe('assessWebsitePoaVerification', () => {
  const privateCustomer = { customer_type: 'private', personal_number: PERSON }
  const assess = (signerIdentityNumber: string, customer: Row) => assessWebsitePoaVerification({ signerIdentityNumber, customer, today: TODAY })
  it('keeps a website claim pending even when the signer is the private customer (10 or 12 digits, with or without hyphen)', () => {
    for (const signer of ['8112189876', '811218-9876', '19811218-9876']) {
      expect(assess(signer, privateCustomer)).toEqual({ status: 'pending_verification', reasons: ['signature_not_verified'],
        signerIdentityKind: 'personal_number', customerIdentityKind: 'personal_number', signerMatchesCustomer: true })
    }
  })
  it('records a signer who is not the private customer', () => {
    expect(assess(OTHER_PERSON, privateCustomer))
      .toMatchObject({ status: 'pending_verification', reasons: ['signature_not_verified', 'signer_identity_mismatch'], signerMatchesCustomer: false })
  })
  it('records an invalid signer identity (wrong check digit or free text)', () => {
    for (const signer of ['811218-9875', 'synthetic-identity']) {
      expect(assess(signer, privateCustomer)).toMatchObject({ reasons: ['signature_not_verified', 'signer_identity_invalid'], signerIdentityKind: null })
    }
  })
  it('records a customer without a valid identity', () => {
    // The normalisation is format only; a claim is matched only on a complete identity.
    expect(assess(PERSON, { customer_type: 'private', personal_number: '811218-9875' }))
      .toMatchObject({ reasons: ['signature_not_verified', 'customer_identity_unverified'] })
    expect(assess(PERSON, { customer_type: 'business', org_number: '556036-0794' }))
      .toMatchObject({ reasons: ['signature_not_verified', 'customer_identity_unverified'], customerIdentityKind: null })
  })
  it('flags a business signer for manual authority review', () => {
    expect(assess(PERSON, { customer_type: 'business', org_number: '556036-0793' }))
      .toMatchObject({ reasons: ['signature_not_verified', 'signer_authority_unverified'], customerIdentityKind: 'organization_number' })
  })
  it('matches the owner of a sole trader stored with 10 or 12 digits', () => {
    for (const orgNumber of ['811218-9876', '198112189876']) {
      expect(assess(PERSON, { customer_type: 'business', org_number: orgNumber }))
        .toMatchObject({ reasons: ['signature_not_verified'], customerIdentityKind: 'personal_number', signerMatchesCustomer: true })
    }
    expect(assess(OTHER_PERSON, { customer_type: 'business', org_number: '811218-9876' }))
      .toMatchObject({ reasons: ['signature_not_verified', 'signer_identity_mismatch'] })
  })
})

const client: IntegrationApiClient = {
  id: 'client-5e', company_id: COMPANY, name: 'Synthetic integration', status: 'active',
  key_prefix: 'test', secret_hash: 'test-placeholder', scopes: ['website:applications'],
  allowed_ips: [], rate_limit_per_minute: 10, expires_at: null,
}
const offer = (customerType: 'private' | 'business'): PublicContractOffer => ({
  id: 'offer-5e', company_id: COMPANY, price_plan_id: '00000000-0000-4000-8000-0000000005e7',
  price_plan_version_id: '00000000-0000-4000-8000-0000000005e8', campaign_version_id: null, product_code: 'spot',
  public_name: 'Synthetic spot offer', public_description: null, contract_type: 'hourly_spot', billing_model: 'hourly_spot',
  energy_direction: 'consumption', customer_type: customerType, monthly_fee_sek: 0, invoice_fee_sek: 0, markup_ore_per_kwh: 0,
  spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 0, fixed_price_ore_per_kwh: null, green_fee_mode: null,
  green_fee_value: null, terms_version: 'synthetic-v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {},
  canonical_offer_reference: 'synthetic-offer-5e',
})
const POA_DOC = '00000000-0000-4000-8000-0000000005a1'
const legalVersions = [{ id: POA_DOC, type: 'power_of_attorney', module_key: 'power_of_attorney', version: 'v1', title: 'Fullmakt', body: 'text', published_at: '2026-10-01T00:00:00Z' }]
const structuredPoa = (signerIdentityNumber: string) => ({ accepted: true, scope: ['supplier_switch'], signerName: 'Syntetisk Undertecknare',
  signerIdentityNumber, method: 'bankid', acceptedAt: '2026-12-01T10:00:00.000Z', textVersionId: null, ipAddress: null, userAgent: null })

async function onboard(customer: Row, signer: string, extra: Row = {}) {
  const body = ApplicationSchema.parse(normalizeRawApplication({
    customer: { email: 'application@example.test', ...customer },
    metering_point: { site_facility_id: '735999225000000005', metering_point_id: 'mp-5e-0001' },
    grid_area_code: 'ABC', price_area_code: 'SE3', grid_owner_id: OWNER, grid_owner_verification_status: 'verified',
    resolution_status: 'grid_area_master_validated', price_plan_id: offer('private').price_plan_id,
    consents: { terms: true, power_of_attorney: true }, requested_start_mode: 'earliest_possible', calculated_earliest_start_date: '2026-12-20',
    settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false,
      uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' },
  }))
  await onboardCanonicalWebsiteCustomerGraph({
    client, body, rawBody: {}, externalCustomerId: 'external-5e', applicationRowId: 'application-5e', applicationNumber: 'SYNTHETIC-APP-5E',
    publicOffer: offer(customer.customer_type === 'business' ? 'business' : 'private'), offerReference: 'synthetic-offer-5e', websiteQuote: null,
    readiness: assessWebsiteApplicationReadiness(body), legalVersions, structuredPoa: { ...structuredPoa(signer), ...extra },
    agreementAcceptedAt: '2026-12-01T10:00:00.000Z', idempotencyKey: 'synthetic-5e',
  })
  return io.commands.at(-1)?.power_of_attorney as Row
}

beforeEach(() => {
  io.commands = []; io.rows = {}; io.inserts = []; io.updates = []; io.customer = null; archive.calls = []
})

describe('website onboarding stores an unverified fullmakt as pending_verification', () => {
  it('keeps the website claim pending even when the signer is the customer', async () => {
    const poa = await onboard({ customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: '811218-9876' }, '19811218-9876')
    expect(poa).toMatchObject({ status: 'pending_verification', signed_at: null, accepted_at: '2026-12-01T10:00:00.000Z',
      signer_identity_number: '19811218-9876',
      evidence_payload: { signature_verification_status: 'not_verified' },
      metadata: { poa_verification: { status: 'pending_verification', reasons: ['signature_not_verified'], signer_matches_customer: true } } })
  })
  it('records a signer who is not the customer', async () => {
    const poa = await onboard({ customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON }, OTHER_PERSON)
    expect(poa.status).toBe('pending_verification')
    expect((poa.metadata as Row).poa_verification).toMatchObject({ reasons: ['signature_not_verified', 'signer_identity_mismatch'], signer_matches_customer: false })
  })
  it('flags a business signer for manual authority review', async () => {
    const poa = await onboard({ customer_type: 'business', company_name: 'Syntetiskt AB', org_number: ORG }, PERSON)
    expect(poa.status).toBe('pending_verification')
    expect((poa.metadata as Row).poa_verification).toMatchObject({ reasons: ['signature_not_verified', 'signer_authority_unverified'] })
  })
  it('sparar undertecknarens intyg och följer bolagets eget val', async () => {
    const business = { customer_type: 'business', company_name: 'Syntetiskt AB', org_number: ORG }
    const stated = { signerRole: 'Vd', signerAuthorityConfirmed: true }
    const run = async (mode: string | null, extra: Row) => {
      io.rows = { companies: mode ? [{ id: COMPANY, signer_authority_mode: mode }] : [] }
      const poa = await onboard(business, PERSON, extra)
      expect(poa.status).toBe('pending_verification')
      return { reasons: ((poa.metadata as Row).poa_verification as Row).reasons, signer: (poa.fullmakt_snapshot as Row).company_signer }
    }
    expect(await run('accept_statement', stated)).toEqual({ reasons: ['signature_not_verified'],
      signer: { name: 'Syntetisk Undertecknare', role: 'Vd', statement: 'Jag har rätt att skriva under för företaget', stated_at: '2026-12-01T10:00:00.000Z', authority_mode: 'accept_statement' } })
    const check = ['signature_not_verified', 'signer_authority_unverified']
    for (const signerRole of ['X', ' '.repeat(5), 'A'.repeat(101)]) expect(await run('accept_statement', { ...stated, signerRole })).toEqual({ reasons: check, signer: undefined })
    expect((await run('company_checks_first', stated)).reasons).toEqual(check)
    expect((await run(null, stated)).reasons).toEqual(check)
    expect(await run('accept_statement', { signerRole: 'Vd' })).toEqual({ reasons: check, signer: undefined })
    expect(await run('accept_statement', { signerAuthorityConfirmed: true })).toEqual({ reasons: check, signer: undefined })
    // En privatperson får inget undantag.
    io.rows = { companies: [{ id: COMPANY, signer_authority_mode: 'accept_statement' }] }
    const person = await onboard({ customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON }, OTHER_PERSON, stated)
    expect((person.metadata as Row).poa_verification).toMatchObject({ reasons: ['signature_not_verified', 'signer_identity_mismatch'] })
    expect(person.fullmakt_snapshot).not.toHaveProperty('company_signer')
  })
  it('stores the authorization document as uploaded, not active, until the verification', async () => {
    await onboard({ customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON }, PERSON)
    expect(io.commands.at(-1)?.authorization_document).toMatchObject({ status: 'uploaded' })
  })
})

describe('website POA repair writer stores an unverified fullmakt as pending_verification', () => {
  async function repair(signer: string) {
    io.customer = { company_id: COMPANY, id: CUSTOMER, customer_type: 'private', personal_number: PERSON, org_number: null }
    await ensureWebsitePowerOfAttorney({
      companyId: COMPANY, customerId: CUSTOMER, contractId: null, customerSiteId: 'site-5e', meteringPointId: 'meter-5e',
      applicationId: 'application-5e', publicOffer: null, legalVersions, consents: { power_of_attorney: true }, rawPayload: {},
      structuredPoa: structuredPoa(signer),
    })
    return io.inserts.find(item => item.table === 'powers_of_attorney')?.row as Row
  }
  it('PROD-13: sparar webbfullmakten trots loggfel och loggar bara interna id och felkod', async () => {
    io.rejectEventInsert = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await repair(OTHER_PERSON)).toMatchObject({ status: 'pending_verification' })
      expect(archive.calls).toHaveLength(1)
      expect(log).toHaveBeenCalledExactlyOnceWith('[website application] power of attorney events were not saved',
        { companyId: COMPANY, applicationId: 'application-5e', code: '23514' })
    } finally {
      io.rejectEventInsert = false
      log.mockRestore()
    }
  })

  it('does not insert a signed row or active relational scopes on the website claim', async () => {
    const row = await repair(OTHER_PERSON)
    expect(row).toMatchObject({ status: 'pending_verification', signed_at: null,
      metadata: { poa_verification: { reasons: ['signature_not_verified', 'signer_identity_mismatch'] } } })
    expect(io.inserts.some(item => item.table === 'power_of_attorney_scopes')).toBe(false)
    // The evidence chain and archive stay available for the manual verification, but not as usable authority.
    expect(io.inserts.find(item => item.table === 'customer_authorization_documents')?.row).toMatchObject({ status: 'uploaded' })
    expect(io.inserts.find(item => item.table === 'authorization_scopes')?.row).toMatchObject({ status: 'draft' })
    expect(archive.calls).toHaveLength(1)
  })
})

describe('website response state reflects the stored fullmakt with unchanged field formats', () => {
  it('reports a pending fullmakt as not signed and not externally sendable', async () => {
    io.rows.powers_of_attorney = [{ company_id: COMPANY, id: 'poa-pending', status: 'pending_verification' },
      { company_id: COMPANY, id: 'poa-signed', status: 'signed' }]
    expect(await websitePowerOfAttorneyResponseState({ companyId: COMPANY, powerOfAttorneyId: 'poa-pending', structuredComplete: true }))
      .toEqual({ status: 'pending_verification', externally_sendable: false, requires_completion: false, verification_required: true })
    expect(await websitePowerOfAttorneyResponseState({ companyId: COMPANY, powerOfAttorneyId: 'poa-signed', structuredComplete: true }))
      .toEqual({ status: 'signed', externally_sendable: true, requires_completion: false, verification_required: false })
    expect(await websitePowerOfAttorneyResponseState({ companyId: 'other-company', powerOfAttorneyId: 'poa-signed', structuredComplete: true }))
      .toMatchObject({ status: 'draft', externally_sendable: false })
  })
})

describe('the application continuation with a fullmakt awaiting verification', () => {
  it('goes to manual verification, never to the customer completion mail, and continues once verified', () => {
    expect(websitePoaContinuationGate({ powerOfAttorneyId: 'poa', storedStatus: 'pending_verification', snapshotSendable: false })).toBe('verification_required')
    expect(websitePoaContinuationGate({ powerOfAttorneyId: 'poa', storedStatus: 'pending_verification', snapshotSendable: true })).toBe('verification_required')
    expect(websitePoaContinuationGate({ powerOfAttorneyId: 'poa', storedStatus: 'signed', snapshotSendable: true })).toBe('continue')
    expect(websitePoaContinuationGate({ powerOfAttorneyId: 'poa', storedStatus: 'draft', snapshotSendable: false })).toBe('completion_required')
    expect(websitePoaContinuationGate({ powerOfAttorneyId: null, storedStatus: null, snapshotSendable: false })).toBe('completion_required')
  })
})

describe('a pending_verification fullmakt does not unlock Z03', () => {
  const site = { id: 'site-5e', company_id: COMPANY, customer_id: CUSTOMER, status: 'active', site_name: 'A', grid_owner_id: OWNER,
    grid_area_code: 'ABC', price_area_code: 'SE3', move_in_date: '2026-12-01', current_supplier_name: 'Leverantör' } as CustomerSiteRow
  const point = { id: 'meter-5e', company_id: COMPANY, customer_id: CUSTOMER, site_id: 'site-5e', status: 'active',
    meter_point_id: '735999225000000005', grid_owner_id: OWNER, grid_area_code: 'ABC', price_area_code: 'SE3' } as MeteringPointRow
  it('blocks the switch with a verification message', async () => {
    const poa = await onboard({ customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON }, PERSON)
    // The onboarding RPC stores signed_scopes as signed_scope_snapshot.
    const row = { ...poa, id: 'poa-5e', company_id: COMPANY, customer_id: CUSTOMER, site_id: 'site-5e', scope: 'supplier_switch',
      signed_scope_snapshot: poa.signed_scopes, created_at: '2026-12-01T10:00:00Z' } as unknown as PowerOfAttorneyRow
    const result = evaluateSiteSwitchReadiness({ site, meteringPoints: [point], powersOfAttorney: [row], now: TODAY })
    expect(result.isReady).toBe(false)
    expect(result.issues.find(issue => issue.code === 'power_of_attorney_not_signed')?.description).toMatch(/verifier/)
  })
})

it('intyget är ett booleskt val i båda skrivsätten och kan aldrig ärvas från text', async () => {
  const { normalizeStructuredPoa } = await import('@/lib/website/customerApplicationSchemas')
  for (const key of ['signerAuthorityConfirmed','signer_authority_confirmed']) {
    for (const value of [true, false, 'true', '1', 1]) {
      const powerOfAttorney = ApplicationSchema.shape.powerOfAttorney.parse({ signerRole: 'Vd', [key]: value })
      expect(normalizeStructuredPoa({ powerOfAttorney } as Parameters<typeof normalizeStructuredPoa>[0])?.signerAuthorityConfirmed).toBe(value === true)
    }
  }
})
