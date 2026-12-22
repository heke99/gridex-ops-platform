// Several customers and facilities at once: the company's own supplier row, a
// chosen customer that matches itself, and when an application review is done.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: vi.fn() } }))

import { matchesBesidesChosenCustomer, type IntakeDuplicateMatch } from '@/app/admin/customers/actions.part-2'
import { poaDocumentReuseProblem } from '@/lib/customers/poaDocumentReuse'
import { registerOwnElectricitySupplierFromCompany } from '@/lib/masterdata/selfSupplier'
import { closeAnsweredApplicationReviews } from '@/lib/operations/applicationReviewTask'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), CUSTOMER = id(2), SITE = id(3), CONTRACT = id(4), APPLICATION = id(5), TASK = id(6), POINT = id(7)

describe('the company\'s own supplier', () => {
  const company = { id: COMPANY, name: 'Synt El', legal_name: 'Synt El AB', org_number: '5560000000' }
  const refused = (own: Record<string, unknown>[]) => {
    const db = createFakeDb({ companies: [company], electricity_suppliers: [] })
    // Another switch in the same run stored the row between the lookup and the insert.
    db.hooks.push(({ table, op }) => {
      if (table !== 'electricity_suppliers' || op !== 'insert') return null
      db.tables.electricity_suppliers.push(...own)
      return { code: '23505', message: 'electricity_suppliers_one_own_per_company_uk' }
    })
    return db.client as never
  }
  it('two first switches at the same time use the one that was stored', async () => {
    const stored = { id: id(20), company_id: COMPANY, is_active: true, is_own_supplier: true }
    expect(await registerOwnElectricitySupplierFromCompany(refused([stored]), COMPANY)).toMatchObject({ id: id(20) })
  })
  it('never uses another company\'s row or one that staff has closed', async () => {
    const wrong = [{ id: id(21), company_id: id(9), is_active: true, is_own_supplier: true }, { id: id(22), company_id: COMPANY, is_active: false, is_own_supplier: true }]
    await expect(registerOwnElectricitySupplierFromCompany(refused(wrong), COMPANY)).rejects.toMatchObject({ code: '23505' })
  })
})

describe('a chosen existing customer', () => {
  const match = (more: Partial<IntakeDuplicateMatch>): IntakeDuplicateMatch => ({ field: 'personalNumber', severity: 'critical', customerId: CUSTOMER, matchType: 'personal_number', message: 'x', ...more })
  const itself = match({}), other = match({ customerId: id(8) }), facility = match({ field: 'facilityId', siteId: SITE })
  it('is no duplicate of itself, but another customer and a registered facility still are', () => {
    expect(matchesBesidesChosenCustomer([itself, other, facility], CUSTOMER.toUpperCase())).toEqual([other, facility])
  })
  it('without a choice every match is reviewed', () => {
    expect(matchesBesidesChosenCustomer([itself, other], null)).toEqual([itself, other])
  })
})

describe('the same fullmakt again', () => {
  const problem = (poa: Record<string, unknown>) => {
    io.db = createFakeDb({ powers_of_attorney: [{ id: id(30), company_id: COMPANY, customer_id: CUSTOMER, document_hash: 'a', status: 'signed', customer_site_id: SITE, ...poa }] })
    return poaDocumentReuseProblem({ companyId: COMPANY, customerId: CUSTOMER, sha256: 'a' })
  }
  it('is allowed for another facility, and stopped before saving when it has ended or covers everything', async () => {
    expect(await problem({})).toBeNull()
    expect(await problem({ status: 'revoked' })).toContain('upphört')
    expect(await problem({ customer_site_id: null })).toContain('alla anläggningar')
    expect(await problem({ status: 'revoked', company_id: id(9) })).toBeNull()
  })
})

describe('Granska webbansökan', () => {
  const review = async (fields: string[], more: { site?: object; contract?: object; application?: object; point?: string | null } = {}) => {
    const task = { id: TASK, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, task_type: 'customer_data_review', status: 'open', metadata: { website_application_id: APPLICATION } }
    io.db = createFakeDb({
      customer_operation_tasks: [task],
      website_customer_applications: [{ id: APPLICATION, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE, contract_id: CONTRACT, blocking_reasons: fields.map((field) => ({ field })), response_payload: {}, ...more.application }],
      customers: [{ id: CUSTOMER, company_id: COMPANY, email: 'a@example.invalid', full_name: 'Synt Kund', personal_number: '191212121212' }],
      customer_sites: [{ id: SITE, company_id: COMPANY, customer_id: CUSTOMER, street: 'Gatan 1', postal_code: '11122', city: 'Stockholm', grid_area_code: 'TES', price_area_code: 'SE3', grid_owner_id: id(40), ...more.site }],
      customer_contracts: [{ id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, status: 'signed', ...more.contract }],
    })
    await closeAnsweredApplicationReviews({ companyId: COMPANY, readiness: { customerId: CUSTOMER, siteId: SITE, candidateMeteringPointId: more.point === undefined ? POINT : more.point }, tasks: [task], actorUserId: null })
    return io.db.tables.customer_operation_tasks[0].status
  }
  const LISTED = ['grid_owner', 'grid_area_code', 'metering_point_id', 'facility_verified', 'power_of_attorney', 'terms_accepted']
  beforeEach(() => { vi.clearAllMocks() })
  it('is done when everything it listed is in place', async () => { expect(await review(LISTED)).toBe('done') })
  it.each([
    ['the grid owner is missing', LISTED, { site: { grid_owner_id: null } }],
    ['the contract is not signed', LISTED, { contract: { status: 'pending_signature' } }],
    ['there is no metering point', LISTED, { point: null }],
    ['the identity is protected', [...LISTED, 'protected_identity'], {}],
    ['it lists something the system cannot check', [...LISTED, 'constructor'], {}],
    ['the application belongs to another facility', LISTED, { application: { customer_site_id: id(50) } }],
    ['nothing is listed', [], {}],
  ])('stays open when %s', async (_why, fields, more) => { expect(await review(fields, more)).toBe('open') })
})
