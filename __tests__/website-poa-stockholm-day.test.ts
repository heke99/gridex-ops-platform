// Plan 2026-12-19 section 13 rows 15v/16v: the website fullmakt took valid_from
// from the UTC date part of accepted_at (acceptedAt.slice(0, 10)) instead of the
// Europe/Stockholm calendar day of the acceptance, and its authorization scope
// got valid_from but no valid_to (and the acceptance day even when a later
// start was chosen). Now the fullmakt and its scope carry the same period: the
// chosen validity, or the Stockholm acceptance day through the day before the
// same date 12 months later (defaultPowerOfAttorneyLastValidDay, the database
// rule gridex_power_of_attorney_default_validity_v1 that fills the row's own
// last day). Proved for a new fullmakt, a reused one and the canonical
// onboarding command, around midnight and both summer-time changes, with two
// companies.
// Declared ports: the Data API boundary (supabaseService), the PDF archive and
// the capture-evidence completion of a reused fullmakt.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanonicalOnboardingCommand } from '@/lib/customers/canonicalOnboarding'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { PublicContractOffer } from '@/lib/website/publicContracts'

type Row = Record<string, unknown>
vi.mock('server-only', () => ({}))
const A = { company: '00000000-0000-4000-8000-0000000006a1', customer: '00000000-0000-4000-8000-0000000006a2' }
const B = { company: '00000000-0000-4000-8000-0000000006b1', customer: '00000000-0000-4000-8000-0000000006b2' }
type Tenant = typeof A
const PERSON = '198112189876'
const OWNER = '00000000-0000-4000-8000-0000000006c1'

const io = vi.hoisted(() => ({
  commands: [] as CanonicalOnboardingCommand[],
  rows: {} as Record<string, Row[]>,
  inserts: [] as Array<{ table: string; row: Row }>,
}))

vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const filters: Row = {}
    let op: 'select' | 'insert' | 'update' = 'select'
    const matching = () => (io.rows[table] ?? []).filter(row => Object.entries(filters).every(([key, value]) => row[key] === value))
    const single = () => {
      if (op === 'insert') return { data: { id: `${table}-${io.inserts.length}` }, error: null }
      if (op === 'update') return { data: null, error: null }
      return { data: matching()[0] ?? null, error: null }
    }
    const list = () => (op === 'select' ? { data: matching(), error: null } : single())
    const query = {
      select: () => query, in: () => query, is: () => query, or: () => query, order: () => query, limit: () => query,
      eq: (field: string, value: unknown) => { filters[field] = value; return query },
      insert: (row: Row | Row[]) => { op = 'insert'; for (const item of Array.isArray(row) ? row : [row]) io.inserts.push({ table, row: item }); return query },
      update: () => { op = 'update'; return query },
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
        io.rows.customers = [{ ...command.customer, id: `customer-of-${command.company_id}`, company_id: command.company_id, customer_number: 'SYNTHETIC-6' }]
        return { error: null, data: {
          ok: true, code: 'customer_onboarding_committed', operation_id: 'operation-6', correlation_id: command.correlation_id,
          customer_id: `customer-of-${command.company_id}`, customer_number: 'SYNTHETIC-6', created_new_customer: true,
          site_id: null, metering_point_id: null, contract_id: null, price_snapshot_id: null,
        } }
      },
      from: builder,
      storage: { from: () => ({ upload: async (path: string) => ({ data: { path }, error: null }) }) },
    },
  }
})
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: async () => ({ path: 'synthetic.pdf' }) }))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({ completePoaCaptureEvidence: async () => undefined }))

import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { ensureWebsitePowerOfAttorney } from '@/lib/website/customerApplicationLegal'
import { resolveApiPoaValidity } from '@/lib/customers/poaApiValidity'

const POA_DOC = '00000000-0000-4000-8000-0000000006d1'
const legalVersions = [{ id: POA_DOC, type: 'power_of_attorney', module_key: 'power_of_attorney', version: 'v1', title: 'Fullmakt', body: 'text', published_at: '2026-01-01T00:00:00Z' }]
const structuredPoa = (acceptedAt: string, validity: unknown = undefined) => ({
  accepted: true, scope: ['supplier_switch'], signerName: 'Syntetisk Undertecknare', signerIdentityNumber: PERSON, method: 'bankid',
  acceptedAt, textVersionId: null, ipAddress: null, userAgent: null,
  ...(validity === undefined ? {} : { validity: resolveApiPoaValidity(validity, acceptedAt) }),
})

const MIDNIGHT_CASES: Array<[string, string, string, string]> = [
  ['23:30 UTC in winter is the next Stockholm day', '2026-12-18T23:30:00Z', '2026-12-19', '2027-12-18'],
  ['22:59:59 UTC in winter is still the same Stockholm day', '2026-12-18T22:59:59Z', '2026-12-18', '2027-12-17'],
  ['the first summer-time evening: 22:30 UTC is 00:30 the next day', '2026-03-29T22:30:00Z', '2026-03-30', '2027-03-29'],
  ['the night summer time starts: 23:30 UTC is 00:30 winter time', '2026-03-28T23:30:00Z', '2026-03-29', '2027-03-28'],
  ['the last summer-time evening: 22:30 UTC is 00:30 the next day', '2026-10-24T22:30:00Z', '2026-10-25', '2027-10-24'],
  ['after summer time ends: 22:30 UTC is 23:30 the same day', '2026-10-25T22:30:00Z', '2026-10-25', '2027-10-24'],
]

async function storeNew(tenant: Tenant, acceptedAt: string, validity?: unknown) {
  io.rows.customers = [{ company_id: tenant.company, id: tenant.customer, customer_type: 'private', personal_number: PERSON, org_number: null }]
  await ensureWebsitePowerOfAttorney({
    companyId: tenant.company, customerId: tenant.customer, contractId: null, customerSiteId: null, meteringPointId: null,
    applicationId: `application-${tenant.company.slice(-2)}`, publicOffer: null, legalVersions, consents: { power_of_attorney: true },
    rawPayload: {}, structuredPoa: structuredPoa(acceptedAt, validity) as never,
  })
}
const inserted = (table: string, tenant: Tenant) => io.inserts.filter(item => item.table === table && item.row.company_id === tenant.company).map(item => item.row)

beforeEach(() => { io.commands = []; io.rows = {}; io.inserts = [] })

describe('a new website fullmakt without a validity choice', () => {
  it.each(MIDNIGHT_CASES)('%s', async (_label, acceptedAt, day, lastDay) => {
    await storeNew(A, acceptedAt)

    const [poa] = inserted('powers_of_attorney', A)
    expect(poa).toMatchObject({ company_id: A.company, customer_id: A.customer, accepted_at: acceptedAt, valid_from: day })
    // The row's own last day is left to the database default rule, which records its marker.
    expect(poa).not.toHaveProperty('valid_to')
    expect(inserted('authorization_scopes', A)).toEqual([expect.objectContaining({
      company_id: A.company, customer_id: A.customer, valid_from: day, valid_to: lastDay })])
    expect(inserted('authorization_scopes', B)).toEqual([])
  })

  it('company B gets its own rows and company A none', async () => {
    await storeNew(B, '2026-12-18T23:30:00Z')

    expect(inserted('powers_of_attorney', A)).toEqual([])
    expect(inserted('authorization_scopes', A)).toEqual([])
    expect(inserted('powers_of_attorney', B)).toEqual([expect.objectContaining({ customer_id: B.customer, valid_from: '2026-12-19' })])
    expect(inserted('authorization_scopes', B)).toEqual([expect.objectContaining({
      customer_id: B.customer, valid_from: '2026-12-19', valid_to: '2027-12-18' })])
  })
})

describe('a new website fullmakt with a validity choice', () => {
  it('the scope carries the chosen start and last day, not the acceptance day', async () => {
    await storeNew(A, '2026-12-18T23:30:00Z', { starts: 'fixed_date', start_date: '2027-01-10', ends: 'months', months: 6 })

    expect(inserted('powers_of_attorney', A)).toEqual([expect.objectContaining({ valid_from: '2027-01-10', valid_to: '2027-07-09', valid_until: '2027-07-09' })])
    expect(inserted('authorization_scopes', A)).toEqual([expect.objectContaining({ valid_from: '2027-01-10', valid_to: '2027-07-09' })])
  })

  it('a choice starting on signing starts on the Stockholm day', async () => {
    await storeNew(A, '2026-12-18T23:30:00Z', { starts: 'on_signing', ends: 'months', months: 3 })

    expect(inserted('powers_of_attorney', A)).toEqual([expect.objectContaining({ valid_from: '2026-12-19', valid_to: '2027-03-18' })])
    expect(inserted('authorization_scopes', A)).toEqual([expect.objectContaining({ valid_from: '2026-12-19', valid_to: '2027-03-18' })])
  })
})

describe('a reused website fullmakt', () => {
  const existing = (tenant: Tenant, period: Row): Row => ({
    id: `existing-${tenant.company.slice(-2)}`, company_id: tenant.company, customer_id: tenant.customer, scope: 'supplier_switch',
    status: 'pending_verification', signer_name: 'Syntetisk Undertecknare', signer_identity_number: PERSON, method: 'bankid',
    legal_text_version_id: POA_DOC, signed_scope_snapshot: ['supplier_switch'], fullmakt_snapshot: {}, accepted_at: '2026-12-18T23:30:00Z',
    evidence_payload: { capture_type: 'structured_complete' }, metadata: {}, ...period,
  })

  it('passes the stored period to its scope; the other company is not read', async () => {
    io.rows.powers_of_attorney = [
      existing(A, { valid_from: '2026-12-19', valid_to: '2027-12-18' }),
      existing(B, { valid_from: '2026-06-01', valid_to: '2026-12-31' }),
    ]
    await storeNew(A, '2026-12-18T23:30:00Z')

    expect(inserted('powers_of_attorney', A)).toEqual([])
    expect(inserted('authorization_scopes', A)).toEqual([expect.objectContaining({
      customer_id: A.customer, valid_from: '2026-12-19', valid_to: '2027-12-18' })])
    expect(inserted('authorization_scopes', B)).toEqual([])
  })

  it('a stored row without a last day gets the default rule from its own Stockholm acceptance day', async () => {
    io.rows.powers_of_attorney = [existing(A, { valid_from: null, valid_to: null, valid_until: null })]
    await storeNew(A, '2026-12-18T23:30:00Z')

    expect(inserted('authorization_scopes', A)).toEqual([expect.objectContaining({ valid_from: '2026-12-19', valid_to: '2027-12-18' })])
  })
})

describe('the canonical website onboarding command', () => {
  const client = (tenant: Tenant): IntegrationApiClient => ({
    id: `client-${tenant.company.slice(-2)}`, company_id: tenant.company, name: 'Synthetic integration', status: 'active',
    key_prefix: 'test', secret_hash: 'test-placeholder', scopes: ['website:applications'], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null,
  })
  const offer = (tenant: Tenant): PublicContractOffer => ({
    id: 'offer-6', company_id: tenant.company, price_plan_id: '00000000-0000-4000-8000-0000000006e1',
    price_plan_version_id: '00000000-0000-4000-8000-0000000006e2', campaign_version_id: null, product_code: 'spot',
    public_name: 'Synthetic spot offer', public_description: null, contract_type: 'hourly_spot', billing_model: 'hourly_spot',
    energy_direction: 'consumption', customer_type: 'private', monthly_fee_sek: 0, invoice_fee_sek: 0, markup_ore_per_kwh: 0,
    spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 0, fixed_price_ore_per_kwh: null, green_fee_mode: null,
    green_fee_value: null, terms_version: 'synthetic-v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {},
    canonical_offer_reference: 'synthetic-offer-6',
  })
  async function onboard(tenant: Tenant, acceptedAt: string) {
    const body = ApplicationSchema.parse(normalizeRawApplication({
      customer: { email: 'application@example.test', customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON },
      metering_point: { site_facility_id: '735999225000000006', metering_point_id: 'mp-6-0001' },
      grid_area_code: 'ABC', price_area_code: 'SE3', grid_owner_id: OWNER, grid_owner_verification_status: 'verified',
      resolution_status: 'grid_area_master_validated', price_plan_id: offer(tenant).price_plan_id,
      consents: { terms: true, power_of_attorney: true }, requested_start_mode: 'earliest_possible', calculated_earliest_start_date: '2027-01-20',
      settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false,
        uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' },
    }))
    await onboardCanonicalWebsiteCustomerGraph({
      client: client(tenant), body, rawBody: {}, externalCustomerId: 'external-6', applicationRowId: 'application-6', applicationNumber: 'SYNTHETIC-APP-6',
      publicOffer: offer(tenant), offerReference: 'synthetic-offer-6', websiteQuote: null,
      readiness: assessWebsiteApplicationReadiness(body), legalVersions, structuredPoa: structuredPoa(acceptedAt) as never,
      agreementAcceptedAt: acceptedAt, idempotencyKey: `synthetic-6-${tenant.company.slice(-2)}`,
    })
    return io.commands.at(-1)!
  }

  it.each(MIDNIGHT_CASES)('%s', async (_label, acceptedAt, day) => {
    const command = await onboard(A, acceptedAt)

    expect(command.company_id).toBe(A.company)
    expect(command.power_of_attorney).toMatchObject({ accepted_at: acceptedAt, valid_from: day })
    expect(command.power_of_attorney).not.toHaveProperty('valid_to')
  })

  it('each company gets its own command', async () => {
    const commandB = await onboard(B, '2026-12-18T23:30:00Z')
    const commandA = await onboard(A, '2026-12-18T22:59:59Z')

    expect(commandB).toMatchObject({ company_id: B.company, power_of_attorney: { valid_from: '2026-12-19' } })
    expect(commandA).toMatchObject({ company_id: A.company, power_of_attorney: { valid_from: '2026-12-18' } })
  })
})
