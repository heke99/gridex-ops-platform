// One flow per entry (registrering, kundkort, webbansökan, uppladdat avtal,
// signeringslänk): the entry's own code saves the customer, then the real worker,
// the real preparation and both real readiness checks run. Only the database, the
// address lookup service, file storage and the Ediel dispatch are simulated.
// All identities are synthetic.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemorySupabase, type MemoryRow } from './helpers/memorySupabase'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/memorySupabase').createMemorySupabase>, z03: vi.fn(), energy: vi.fn(), autoLink: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock('next/server', async (original) => ({ ...await original<Record<string, unknown>>(), after: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_target, key) => (io.db.client as unknown as Record<PropertyKey, unknown>)[key] }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.db.client }))
vi.mock('@/lib/ediel/orchestrator', () => ({ prepareAndQueueEdielZ03: io.z03 }))
vi.mock('@/lib/energy/resolver', async (original) => ({ ...await original<Record<string, unknown>>(), resolveEnergyContext: io.energy }))
vi.mock('@/lib/routes/routeDecisionEngine', async (original) => ({ ...await original<Record<string, unknown>>(), decideCommunicationRoute: async () => ({ decisionStatus: 'allowed', blockingReasons: [], warnings: [] }) }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: io.autoLink }))
vi.mock('@/lib/admin/guards', async (original) => ({ ...await original<Record<string, unknown>>(), requireAdminActionAccess: async () => ({ userId: ACTOR, activeCompanyId: COMPANY, companyId: COMPANY, isPlatformAdmin: false, permissions: [] }) }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), ACTOR = id(2), GRID_OWNER = id(3)
const FACILITY = '735999100000000010'
const TODAY = new Date('2026-12-22T09:00:00Z')

import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'
import { buildCreateCustomerParams, createValidationErrorFromFieldErrors, validateCreateCustomerParams } from '@/app/admin/customers/actions.part-1'
import { CanonicalOnboardingError } from '@/lib/customers/canonicalOnboarding'
import { createCustomerGraph, mapUnknownErrorToIntakeState } from '@/app/admin/customers/actions.part-2'
import { createSupplierSwitchRequestAction, requestSupplierSwitchAutomationAction } from '@/app/admin/customers/[id]/actions.part-2'
import { evaluateCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'
import { ensureSupplierSwitchForReadyCustomer, reconcileSupplierSwitchAfterCustomerDataChange } from '@/lib/customer-operations/supplierSwitchOrchestration'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'
import { saveCustomerSiteAction } from '@/app/admin/customers/[id]/actions.part-1'
import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { resolveManualMailboxEnvironment } from '@/lib/email/manualOperationsMailbox'
import { intakeNextStep } from '@/lib/customers/intakeNextStep'
import type { PublicContractOffer } from '@/lib/website/publicContracts'
import { isValidSwedishFacilityId } from '@/lib/identity/swedish'

const ADDRESS_ANSWER = { gridOwnerId: GRID_OWNER, gridOwnerName: 'Syntetiskt Nät AB', gridAreaCode: 'SYN', gridAreaName: 'Syntetiskt nät', priceArea: 'SE3',
  priceAreaAssurance: { status: 'verified', priceArea: 'SE3', confidence: 1, source: 'grid_area', candidateCount: 1, uniquePriceAreaCount: 1, sourceVersion: null, evidence: {} },
  resolutionStatus: 'facility_verified', confidence: 1, sourceChain: ['address'], automationAllowed: true, nextRequiredAction: '', lookupKey: 'syn', warnings: [], gridOwnerVerificationStatus: 'verified', gridOwnerVerificationIssues: [] }

/** What canonical_onboard_customer_graph writes: the command's own rows, linked. */
function onboard(args: MemoryRow) {
  const command = args.p_command as Record<string, MemoryRow | null | undefined> & { company_id: string; correlation_id: string }
  const base = { company_id: command.company_id }
  const add = (table: string, row: MemoryRow | null | undefined, extra: MemoryRow = {}) => {
    if (!row) return null
    const saved = JSON.parse(JSON.stringify({ id: randomUUID(), created_at: TODAY.toISOString(), ...row, ...base, ...extra })) as MemoryRow
    io.db.rows(table).push(saved)
    return saved.id as string
  }
  const customer_id = add('customers', command.customer, { customer_number: 'SYN-1' })
  const site_id = add('customer_sites', command.site, { customer_id })
  const metering_point_id = add('metering_points', command.metering_point, { customer_id, site_id, customer_site_id: site_id })
  const links = { customer_id, site_id, customer_site_id: site_id, metering_point_id }
  const contract_id = add('customer_contracts', command.contract, links)
  add('contract_price_snapshots', command.price_snapshot, links)
  const poa = command.power_of_attorney
  const power_of_attorney_id = add('powers_of_attorney', poa, { ...links, contract_id, customer_contract_id: contract_id, signed_scope_snapshot: poa?.signed_scopes ?? [] })
  const authorization_document_id = add('customer_authorization_documents', command.authorization_document, { ...links, power_of_attorney_id })
  return { ok: true, code: 'customer_onboarding_committed', operation_id: randomUUID(), correlation_id: command.correlation_id, customer_number: 'SYN-1',
    created_new_customer: true, customer_id, site_id, metering_point_id, contract_id, power_of_attorney_id, authorization_document_id, price_snapshot_id: null }
}

/** gridex_create_supplier_switch_v1 and the trigger gridex_materialize_supplier_switch_process_variant. */
function createSwitchRow(args: MemoryRow) {
  const request = args.p_request as MemoryRow
  const variant = request.request_type === 'switch' ? { prodat_variant: 'L', prodat_reason: 'Z22' }
    : request.request_type === 'move_in' ? { prodat_variant: 'LK', prodat_reason: 'Z23' } : {}
  const row = { id: randomUUID(), created_at: new Date().toISOString(), ...request, ...variant, company_id: args.p_company_id }
  io.db.rows('supplier_switch_requests').push(row)
  return { request: row, existing: false }
}

/** gridex_apply_waiting_facility_claims_v1: the claim is met when the other customer's supply has ended. */
let otherSupplyEnded = false
/** gridex_supply_start_after_other_customer_v1 */
let afterOtherCustomer: MemoryRow = {}
function applyClaim(args: MemoryRow) {
  const row = io.db.rows('customer_sites').find((candidate) => candidate.id === args.p_site_id && candidate.company_id === args.p_company_id)
  if (row && otherSupplyEnded) Object.assign(row, { facility_id: row.claimed_facility_id, claimed_facility_id: null })
  return { applied: [] }
}

/** gridex_commit_customer_site_address for an address that is unchanged. */
function commitAddress(args: MemoryRow) {
  const row = io.db.rows('customer_sites').find((candidate) => candidate.id === args.p_site_id && candidate.company_id === args.p_company_id)
  Object.assign(row!, { street: args.p_street, postal_code: args.p_postal_code, city: args.p_city, address_hash: args.p_address_hash, metadata: { ...(row!.metadata as MemoryRow), ...(args.p_metadata as MemoryRow) } })
  return null
}

/** The worker takes the jobs that the customer card queued. */
async function runQueuedAgain() {
  const job = io.db.rows('customer_operation_jobs').at(-1)!
  return processSupplierSwitch(Object.assign(job, { status: 'running', locked_at: new Date().toISOString() }) as unknown as JobRow)
}
async function runQueuedSwitchJobs() {
  const jobs = io.db.rows('customer_operation_jobs').filter((job) => job.job_type === 'start_supplier_switch' && job.status === 'queued')
  expect(jobs).toHaveLength(1)
  return processSupplierSwitch(Object.assign(jobs[0], { status: 'running', attempts: 1, max_attempts: 5, locked_at: TODAY.toISOString(), locked_by: 'worker', lock_token: randomUUID() }) as unknown as JobRow)
}

beforeEach(() => {
  afterOtherCustomer = { open: false, earliestStartDate: null }
  vi.useFakeTimers({ now: TODAY, toFake: ['Date'] })
  vi.clearAllMocks()
  io.db = createMemorySupabase({ rpc: { canonical_onboard_customer_graph: onboard, gridex_actor_has_company_permission: () => true, gridex_refresh_customer_process_summary: () => null,
    gridex_create_supplier_switch_v1: createSwitchRow, gridex_commit_customer_site_address: commitAddress, gridex_can_write_company: () => true, gridex_register_contract_sales_channel_v1: () => ({ id: id(95), customer_kind: 'consumer' }),
    gridex_new_public_resource_reference: (args: MemoryRow) => `${args.p_prefix}_${randomUUID()}`, gridex_assert_contract_permission: () => null, gridex_manual_supplier_start_floor_v1: () => null, gridex_apply_waiting_facility_claims_v1: applyClaim, gridex_supply_start_after_other_customer_v1: () => afterOtherCustomer } })
  io.db.client.auth.getUser = (async () => ({ data: { user: { id: ACTOR } }, error: null })) as never
  const row = (table: string, values: MemoryRow) => io.db.rows(table).push(values)
  row('companies', { id: COMPANY, name: 'Syntetisk Elhandel AB', org_number: '556036-0793', status: 'active', is_active: true })
  row('company_memberships', { company_id: COMPANY, user_id: ACTOR, status: 'active', is_active: true, accepted_at: '2026-01-01T00:00:00Z', membership_role: 'admin', companies: { id: COMPANY, name: 'Syntetisk Elhandel AB', status: 'active' } })
  row('user_profiles', { id: ACTOR, user_status: 'active' })
  const owner = { id: GRID_OWNER, grid_owner_id: GRID_OWNER, name: 'Syntetiskt Nät AB', verification_status: 'verified', verified_for_customer_flow: true, can_start_supplier_switch: true, supplier_switch_ready: true, can_use_for_prodat: true, is_active: true }
  row('grid_owners', { ...owner, company_id: COMPANY })
  row('gridex_verified_grid_owners_v', owner)
  row('gridex_company_route_readiness_v', { company_id: COMPANY, grid_owner_id: GRID_OWNER, grid_owner_name: 'Syntetiskt Nät AB', message_family: 'PRODAT', message_code: 'Z03', environment: 'production', send_ready: true, blocker_code: null })
  row('electricity_suppliers', { id: id(5), company_id: COMPANY, name: 'Syntetisk Elhandel AB', org_number: '556036-0793', is_active: true, is_own_supplier: true })
  io.z03.mockResolvedValue({ id: 'queued' })
  io.autoLink.mockResolvedValue({ status: 'sent', message: 'Skickad' })
  // The address lookup service answers with the owner, the grid area and the price area.
  io.energy.mockResolvedValue(ADDRESS_ANSWER)
})

/** The effect of the signed contract in the database: status, evidence and the trigger's job. */
async function contractIsSigned() {
  const contract = io.db.rows('customer_contracts')[0]
  Object.assign(contract, { status: 'signed', signed_at: '2026-12-22T08:00:00Z' })
  io.db.rows('customer_contract_lifecycle_readiness_v').push({ company_id: COMPANY, customer_id: contract.customer_id, customer_site_id: contract.site_id,
    customer_contract_id: contract.id, accepted_document_count: 4, blockers: [], switch_ready: true, agreement_ready: true, agreement_signed: true })
  const job = { id: randomUUID(), company_id: COMPANY, customer_id: contract.customer_id, customer_site_id: contract.site_id, metering_point_id: contract.metering_point_id ?? null,
    job_type: 'start_supplier_switch', status: 'running', priority: 25, idempotency_key: `contract-signed:${contract.id}`,
    payload: { trigger: 'contract_signed', contract_id: contract.id, requested_start_date: contract.requested_start_date ?? contract.expected_start_at ?? null },
    result: {}, attempts: 1, max_attempts: 5, run_after: TODAY.toISOString(), locked_at: TODAY.toISOString(), locked_by: 'worker', lock_token: randomUUID(),
    last_error: null, created_by: ACTOR, operation_id: null } as unknown as JobRow
  io.db.rows('customer_operation_jobs').push(job as unknown as MemoryRow)
  return processSupplierSwitch(job)
}

const requests = () => io.db.rows('supplier_switch_requests')
const site = () => io.db.rows('customer_sites')[0]

function form(values: Record<string, string>, files: Record<string, File> = {}) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  for (const [key, value] of Object.entries(files)) data.set(key, value)
  return data
}
let pdfBytes: Uint8Array
beforeAll(async () => { const document = await PDFDocument.create(); document.addPage(); pdfBytes = await document.save() })
const pdf = (name: string) => new File([pdfBytes as BlobPart], name, { type: 'application/pdf' })
const REGISTRATION = {
  customerType: 'private', firstName: 'Syntetisk', lastName: 'Kund', email: 'kund@example.test', phone: '0701234567', personalNumber: '19811218-9876',
  intakeFlowType: 'switch', moveInDate: '2027-02-01', facilityId: FACILITY, street: 'Exempelgatan 1', postalCode: '12345', city: 'Exempelstad', country: 'SE',
  siteType: 'consumption', currentSupplierName: 'Nuvarande Elbolag', contractTypeOverride: 'variable_monthly', spotMarkupOrePerKwh: '5', monthlyFeeSek: '49',
  overrideReason: 'Syntetiskt avtal', sales_channel: 'company_premises', contractSigningMethod: 'draft', signedPowerOfAttorneyCoverage: 'supplier_switch', signedPowerOfAttorneySignerName: 'Syntetisk Kund', signedPowerOfAttorneySignedDate: '2026-12-20', postCreateRequestTarget: 'both',
}
async function register(values: Record<string, string> = {}, files: Record<string, File> = { signedPowerOfAttorneyFile: pdf('fullmakt.pdf') }) {
  const params = await buildCreateCustomerParams(form({ ...REGISTRATION, ...values }, files), ACTOR, COMPANY)
  expect(validateCreateCustomerParams(params)).toEqual({})
  return createCustomerGraph(params)
}

function expectSwitchSent(type: 'switch' | 'move_in', date: string | null) {
  expect(requests()).toHaveLength(1)
  expect(requests()[0].prodat_reason).toBe(type === 'switch' ? 'Z22' : 'Z23')
  expect(requests()[0]).toMatchObject({ company_id: COMPANY, request_type: type, requested_start_date: date, metering_point_id: io.db.rows('metering_points')[0].id })
  expect(io.z03).toHaveBeenCalledTimes(1)
  expect(io.z03.mock.calls[0][0]).toMatchObject({ switchRequestId: requests()[0].id })
}

it('the synthetic anläggnings-ID has a valid check digit', () => expect(isValidSwedishFacilityId(FACILITY)).toBe(true))

const switchPoa = ['grid_owner_data', 'current_supplier_contract', 'metering_data', 'supplier_switch', 'facility_information_lookup']

describe('registrering', () => {
  it('starts the switch when everything is there: type, metering point and grid data are filled in', async () => {
    await register()
    expect(site()).toMatchObject({ move_in_date: null, metadata: { process_type: 'supplier_switch_existing_site', requested_start_date: '2027-02-01' } })
    expect(io.db.rows('powers_of_attorney')[0].signed_scope_snapshot).toEqual(switchPoa)
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expect(site()).toMatchObject({ grid_owner_id: GRID_OWNER, grid_area_code: 'SYN', price_area_code: 'SE3' })
    expect(io.db.rows('metering_points')).toMatchObject([{ meter_point_id: FACILITY, site_id: site().id, company_id: COMPANY }])
    expectSwitchSent('switch', '2027-02-01')
  })

  it('sends a move-in only when move-in was chosen', async () => {
    await register({ intakeFlowType: 'move_in' })
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('move_in', '2027-02-01')
  })

  it('refuses a registration without a chosen type and a fullmakt without a stated coverage', () => {
    const errors = (values: Record<string, string>) => {
      const params = buildCreateCustomerParams(form({ ...REGISTRATION, ...values }, { signedPowerOfAttorneyFile: pdf('fullmakt.pdf') }), ACTOR, COMPANY)
      return validateCreateCustomerParams(params)
    }
    expect(errors({ intakeFlowType: '' })).toHaveProperty('intakeFlowType')
    expect(errors({ signedPowerOfAttorneyCoverage: '' })).toHaveProperty('signedPowerOfAttorneyCoverage')
    expect(errors({ signedPowerOfAttorneySignerName: '' })).toHaveProperty('signedPowerOfAttorneySignerName')
    expect(errors({ signedPowerOfAttorneySignedDate: '2026-12-23' })).toHaveProperty('signedPowerOfAttorneySignedDate')
    expect(errors({})).toEqual({})
  })

  it('a fullmakt that only covers information never starts the switch, and staff are told why at once', async () => {
    const customer = await register({ signedPowerOfAttorneyCoverage: 'information' })
    expect(intakeNextStep(customer.__intakeDecision)).toMatchObject({ status: 'action_needed' })
    const outcome = await contractIsSigned()
    expect(outcome.status).not.toBe('completed')
    expect(io.z03).not.toHaveBeenCalled()
  })

  it('a changed catalog price needs a reason and is frozen as the price of the contract', async () => {
    const price = (component_code: string, amount: number, unit: string) => ({ component_code, component_type: component_code, name: component_code, amount, unit, calculation_type: unit === 'sek_month' ? 'per_month' : 'fixed_once' })
    const ready = { ready: true, blockers: [] }
    io.db.rows('canonical_internal_contract_offers_v').push({
      ...Object.fromEntries(['slug', 'offer_status', 'lifecycle_status', 'assignment_status', 'internal_channel_status', 'website_channel_status', 'api_channel_status'].map((name) => [name, 'active'])),
      ...Object.fromEntries(['assignment_id', 'internal_channel_valid_from', 'internal_channel_valid_to', 'website_channel_valid_from', 'website_channel_valid_to', 'api_channel_valid_from', 'api_channel_valid_to'].map((name) => [name, null])),
      ...Object.fromEntries(['internal_sales_allowed', 'website_publication_allowed', 'api_publication_allowed', 'currently_sellable', 'internally_sellable_now', 'website_available_now', 'api_available_now'].map((name) => [name, true])),
      active_publication_version_count: 1, internal_readiness: ready, website_readiness: ready, api_readiness: ready, contract_offer_id: id(70),
      id: id(70), company_id: COMPANY, name: 'Syntetiskt avtal', status: 'active', is_active: true, contract_type: 'variable_monthly', monthly_fee_sek: 49, start_fee_sek: null,
      spot_markup_ore_per_kwh: null, green_fee_mode: 'none', green_fee_value: null, optional_fee_lines: [{ label: 'Elbil', amount: 20, unit: 'sek_month' }],
      commercial_snapshot: { base_components: [{ source_type: 'spot', weight_percent: 100 }], price_components: [price('monthly_fee', 49, 'sek_month'), { ...price('elbil', 20, 'sek_month'), component_type: 'optional_fee', name: 'Elbil' }] },
    })
    const values = { contractOfferId: id(70), spotMarkupOrePerKwh: '', optionalFeeLinesOfferId: id(70), optionalFeeLines: 'Elbil | 20 | kr/mån' }
    for (const change of [{ monthlyFeeSek: '59' }, { startFeeSek: '100' }, { greenFeeMode: 'sek_month', greenFeeValue: '15' }, { optionalFeeLines: '' }] as Record<string, string>[]) {
      await expect(register({ ...values, ...change, overrideReason: '' }), JSON.stringify(change)).rejects.toThrow('Ange orsak när katalogpriser ändras.')
    }
    expect(io.db.rows('customer_contracts')).toEqual([])
    await register({ ...values, monthlyFeeSek: '59', startFeeSek: '100', overrideReason: 'Överenskommet med kunden' })
    expect(io.db.rows('customer_contracts')[0]).toMatchObject({ monthly_fee_sek: 59, start_fee_sek: 100 })
    const rows = io.db.rows('contract_price_snapshots')[0].price_components_snapshot as MemoryRow[]
    expect(rows.map((row) => [row.component_code, row.amount])).toEqual([['monthly_fee', 59], ['elbil', 20], ['start_fee', 100]])
  })

  it('a takeover is held for staff and never sent as another type', async () => {
    await register({ intakeFlowType: 'move_out_takeover' })
    expect(await contractIsSigned()).toMatchObject({ status: 'needs_review' })
    expect(requests()).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })
})

describe('kundformuläret', () => {
  it('H49: a customer saved as blocked gets a status the database accepts, and nothing is started or sent', async () => {
    const customer = await register({ intakeCreateMode: 'create_blocked', contractSigningMethod: 'send_for_signing' })
    const status = io.db.rows('customers')[0].status as string
    const constraint = readFileSync('supabase/schema.sql', 'utf8').match(/CONSTRAINT customers_status_check CHECK .*/)![0].replace(/,$/, '')
    const database = new PGlite()
    await database.exec(`create table customers(status text, ${constraint})`)
    await expect(database.query('insert into customers values ($1)', ['pending_review'])).rejects.toThrow('customers_status_check')
    await database.query('insert into customers values ($1)', [status])
    await database.close()
    // The customer list's filter "Blockerad" reads this value.
    expect(status).toBe('blocked')
    expect(customer.__intakeDecision?.adminMessage).toContain('sparad som blockerad')
    expect(io.autoLink).not.toHaveBeenCalled()
    // Not even a signed contract starts the switch before staff have released the customer.
    expect((await contractIsSigned()).status).not.toBe('completed')
    expect(io.z03).not.toHaveBeenCalled()
    io.db.rows('customers')[0].status = 'active'
    expect(await runQueuedAgain()).toMatchObject({ status: 'completed' })
    expect(io.z03).toHaveBeenCalledTimes(1)
  })

  it('H44: whom the data is asked from never changes what the uploaded fullmakt covers', async () => {
    for (const postCreateRequestTarget of ['grid_owner', 'current_supplier', 'both']) {
      const before = io.db.rows('powers_of_attorney').length
      await register({ postCreateRequestTarget, email: `${postCreateRequestTarget}@example.test`, personalNumber: '' })
      expect(io.db.rows('powers_of_attorney')[before].signed_scope_snapshot, postCreateRequestTarget).toEqual(switchPoa)
    }
  })

  it('H43: the two fields that were never saved are gone', () => {
    const formSource = readFileSync('components/admin/customers/CustomerIntakeForm.tsx', 'utf8')
    for (const name of ['customerConfirmationStatus', 'authorizationStatus']) expect(formSource).not.toContain(name)
  })

  it.each([
    ['a missing choice', () => validationError(), 'Kontrollera uppgifterna i formuläret', /Hur ska leveransen starta|Välj/, false],
    ['a business stop', () => new Error('Det valda avtalet finns inte för bolaget. Välj avtal igen.'), 'Kunden har inte sparats', /^Det valda avtalet finns inte för bolaget\. Välj avtal igen\.$/, false],
    ['a taken facility id', () => new CanonicalOnboardingError({ code: 'facility_identity_conflict', message: 'facility_id_owned_by_another_customer Referens: x.', correlationId: 'x' }), 'Kunden har inte sparats', /finns hos en annan kund.*registrera utflytt eller avslut på den andra kunden/, false],
    ['missing permission', () => ({ code: '42501', message: 'permission denied for table customers' }), 'Du saknar behörighet', /behörighet/, false],
    ['no answer', () => new TypeError('fetch failed'), 'Ingen kontakt med systemet', /Kontrollera kundlistan.*Referens: /, true],
    ['a database error', () => ({ code: '23514', message: 'new row violates check constraint "customers_status_check"' }), 'Tekniskt fel', /Felet ligger inte i det du har fyllt i.*Referens: /, true],
    ['an unknown onboarding error', () => new CanonicalOnboardingError({ code: '23514', message: 'new row violates check constraint. Referens: x.', correlationId: 'x' }), 'Tekniskt fel', /Referens: /, true],
  ])('H46: the error box names the cause for %s', (_label, error, title, message, technical) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const state = mapUnknownErrorToIntakeState(error())
    expect(state).toMatchObject({ status: 'error', errorTitle: title })
    expect(state.message).toMatch(message)
    expect(state.message).not.toMatch(/violates|permission denied|fetch failed|_owned_by_/)
    expect(log).toHaveBeenCalledTimes(technical ? 1 : 0)
    log.mockRestore()
  })
  const validationError = () => {
    const errors = validateCreateCustomerParams(buildCreateCustomerParams(form({ ...REGISTRATION, intakeFlowType: '' }), ACTOR, COMPANY))
    return createValidationErrorFromFieldErrors(errors)
  }
})

// Nothing leaves the test: the outbox is a row in the simulated database.
const gridOwnerCanBeAsked = () => {
  vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', 'production')
  io.db.rows('grid_owner_contact_channels').push({ id: id(6), company_id: null, grid_owner_id: GRID_OWNER, channel_type: 'facility_information_request', email: 'nat@example.test', is_enabled: true, is_verified: true, verified_at: '2026-01-01T00:00:00Z', source: 'manual_admin' })
  io.db.rows('manual_communication_mailboxes').push({ id: id(7), company_id: COMPANY, environment: resolveManualMailboxEnvironment(), is_active: true, is_verified: true, from_email: 'drift@example.test', reply_to_email: 'drift@example.test', mailbox_type: 'general_manual_operations' })
}

describe('anläggningen har en annan kunds leverans', () => {
  // The database stores the ID as a claim and opens the review task (facility-takeover-previous-customer-sql.test.ts).
  const occupied = async () => {
    otherSupplyEnded = false
    gridOwnerCanBeAsked()
    await register()
    Object.assign(site(), { facility_id: null, claimed_facility_id: FACILITY })
    io.db.rows('metering_points').length = 0
  }
  afterEach(() => vi.unstubAllEnvs())

  it('the switch waits without using up its attempts, nobody is asked for the ID, and it is sent when the supply has ended', async () => {
    await occupied()
    const waiting = await contractIsSigned()
    expect(waiting).toMatchObject({ status: 'queued', resetAttempts: true, result: { reason_code: 'facility_waiting_for_previous_customer' } })
    expect(Date.parse(String(waiting.runAfter))).toBeGreaterThan(Date.now())
    expect(io.db.rows('grid_owner_information_requests')).toEqual([])
    expect(io.db.rows('manual_email_outbox')).toEqual([])
    expect(requests()).toEqual([])

    otherSupplyEnded = true
    expect(await runQueuedAgain()).toMatchObject({ status: 'completed' })
    expect(site()).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expectSwitchSent('switch', '2027-02-01')
  })

  it('a confirmed end that has not come: the switch is sent now and starts the day after it', async () => {
    afterOtherCustomer = { open: false, earliestStartDate: '2027-02-15' }
    await register()
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-15')
  })

  it('without a confirmed end the switch is held and never sent, and its text does not mention another customer', async () => {
    afterOtherCustomer = { open: true, earliestStartDate: null }
    await register()
    await contractIsSigned()
    expect(requests()).toMatchObject([{ status: 'manual_followup_required', lifecycle_blocked: true, lifecycle_block_source: 'facility_waiting_for_previous_customer' }])
    expect(JSON.stringify(requests()[0])).not.toContain('annan kund')
    expect(io.z03).not.toHaveBeenCalled()

    // The end is confirmed: the same switch is released with the first free day.
    afterOtherCustomer = { open: false, earliestStartDate: '2027-02-15' }
    expect(await runQueuedAgain()).toMatchObject({ status: 'completed' })
    expect(requests()).toMatchObject([{ lifecycle_blocked: false, requested_start_date: '2027-02-15' }])
    expect(io.z03).toHaveBeenCalledTimes(1)
  })

  it('every other entry stops with the same advice', async () => {
    await occupied()
    await contractIsSigned()
    const customerId = String(io.db.rows('customers')[0].id), siteId = String(site().id)
    const contractId = String(io.db.rows('customer_contracts')[0].id)
    const intake = await evaluateCustomerIntake({ companyId: COMPANY, customerId, siteId, contractId, actorUserId: ACTOR, apply: true })
    expect(intake).toMatchObject({ state: 'needs_admin_review', blockers: [{ code: 'facility_waiting_for_previous_customer' }] })
    expect(intake.adminMessage).toContain('registrera utflytt eller avslut på den andra kunden')
    // The applicant is never told about the other customer.
    expect(intake.customerMessage).not.toContain('annan kund')
    expect(await ensureSupplierSwitchForReadyCustomer({ companyId: COMPANY, customerId, siteId, applicationId: id(64), actorUserId: ACTOR, source: 'test', context: { contractId } } as never)).toMatchObject({ ok: false, blockers: [{ code: 'facility_waiting_for_previous_customer' }] })
    await createSupplierSwitchRequestAction(form({ customer_id: customerId, site_id: siteId, request_type: 'switch', requested_start_date: '2027-02-01' }))
    expect(JSON.stringify(io.db.rows('customer_operation_events'))).toContain('registrera utflytt eller avslut på den andra kunden')
    expect(io.db.rows('grid_owner_information_requests')).toEqual([])
    expect(requests()).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })
})

describe('saknade uppgifter', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('without a facility id the grid owner is asked with the uploaded fullmakt, and nothing goes to the market', async () => {
    gridOwnerCanBeAsked()
    await register({ facilityId: '' })
    expect(await contractIsSigned()).toMatchObject({ status: 'waiting_response' })
    expect(io.db.rows('grid_owner_information_requests')).toMatchObject([{ company_id: COMPANY, customer_site_id: site().id, grid_owner_id: GRID_OWNER, poa_id: io.db.rows('powers_of_attorney')[0].id, status: 'manual_email_queued' }])
    expect(io.db.rows('metering_points')).toEqual([])
    expect(requests()).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })

  it('with a facility id but no price area the grid owner is asked for it', async () => {
    gridOwnerCanBeAsked()
    io.energy.mockResolvedValue({ ...ADDRESS_ANSWER, priceArea: null, priceAreaAssurance: { ...ADDRESS_ANSWER.priceAreaAssurance, status: 'unresolved', priceArea: null } })
    await register()
    expect(await contractIsSigned()).toMatchObject({ status: 'waiting_response' })
    expect(io.db.rows('manual_email_outbox')).toMatchObject([{ status: 'queued', to_email: 'nat@example.test', company_id: COMPANY }])
    expect(io.db.rows('grid_owner_information_requests')).toMatchObject([{ grid_owner_id: GRID_OWNER, status: 'manual_email_queued' }])
    expect(io.z03).not.toHaveBeenCalled()
  })

  it('without any answer from the address lookup nothing is guessed and staff are told that the grid owner is missing', async () => {
    io.energy.mockResolvedValue({ ...ADDRESS_ANSWER, gridOwnerId: null, gridOwnerName: null, gridAreaCode: null, priceArea: null, resolutionStatus: 'unresolved', confidence: 0, automationAllowed: false,
      priceAreaAssurance: { ...ADDRESS_ANSWER.priceAreaAssurance, status: 'unresolved', priceArea: null }, gridOwnerVerificationStatus: 'unverified' })
    await register()
    expect(await contractIsSigned()).toMatchObject({ status: 'needs_review', result: { blockers: [{ code: 'grid_owner_missing' }] } })
    expect(site().price_area_code ?? null).toBeNull()
    expect(io.z03).not.toHaveBeenCalled()
  })
})

describe('uppladdat avtal', () => {
  it('starts the switch when the uploaded contract is signed', async () => {
    await register({ contractSigningMethod: 'uploaded_signed', contractSignedDate: '2026-12-21', earlyStart: 'on' },
      { signedPowerOfAttorneyFile: pdf('fullmakt.pdf'), signedAgreementFile: pdf('avtal.pdf') })
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-01')
  })
})

describe('fullmakten i det uppladdade avtalet', () => {
  const upload = (values: Record<string, string> = {}) => register({ contractSigningMethod: 'uploaded_signed', contractSignedDate: '2026-12-21', earlyStart: 'on',
    signedPowerOfAttorneyCoverage: '', ...values }, { signedAgreementFile: pdf('avtal.pdf') })
  const SWITCH = { poa_in_agreement_switch: 'yes', poa_in_agreement_signer: 'Syntetisk Kund' }
  const attachment = () => (io.db.rows('manual_email_outbox')[0].attachments as MemoryRow[])[0]
  const attached = () => Buffer.from(attachment().content as string, 'base64')

  it('a ticked switch fullmakt (1.2) and a known facility id: the switch goes out', async () => {
    const customer = await upload(SWITCH)
    expect(customer.__agreementPoa).toEqual({ message: expect.stringContaining('till och med 2027-12-20'), problem: null, registered: true })
    expect(io.db.rows('powers_of_attorney')).toMatchObject([{ company_id: COMPANY, customer_contract_id: io.db.rows('customer_contracts')[0].id,
      signed_scope_snapshot: ['supplier_switch'], signer_name: 'Syntetisk Kund', valid_from: '2026-12-21', valid_to: '2027-12-20' }])
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-01')
  })

  it.each([['nothing ticked', {}], ['only information (1.1)', { poa_in_agreement_information: 'yes', poa_in_agreement_signer: 'Syntetisk Kund' }]])(
    '%s: the agreement is kept, the switch is stopped and staff are told what to do', async (_label, values) => {
      const customer = await upload(values as Record<string, string>)
      expect(customer.__agreementPoa?.problem).toContain('leverantörsbytet kan inte starta utan kundens fullmakt att byta elleverantör')
      expect(io.db.rows('customer_authorization_documents').filter((row) => row.document_type === 'complete_agreement')).toHaveLength(1)
      expect((await contractIsSigned()).status).not.toBe('completed')
      expect(requests()).toEqual([])
      expect(io.z03).not.toHaveBeenCalled()
    })

  it('the values are checked before anything is saved', () => {
    const errors = (values: Record<string, string>) => validateCreateCustomerParams(buildCreateCustomerParams(form({ ...REGISTRATION, contractSigningMethod: 'uploaded_signed',
      contractSignedDate: '2026-12-21', signedPowerOfAttorneyCoverage: '', ...values }, { signedAgreementFile: pdf('avtal.pdf') }), ACTOR, COMPANY))
    expect(errors({ poa_in_agreement_switch: 'yes' })).toHaveProperty('poa_in_agreement_signer')
    expect(errors({ facilityId: '' })).toHaveProperty('facilityId')
    expect(errors({ facilityId: '', ...SWITCH })).toHaveProperty('facilityId')
    expect(errors({ facilityId: '', ...SWITCH, poa_in_agreement_information: 'yes' })).toEqual({})
    // Another signing method never reads them.
    expect(errors({ contractSigningMethod: 'draft', poa_in_agreement_switch: 'yes' })).not.toHaveProperty('poa_in_agreement_signer')
  })

  it('a separate fullmakt that does not cover the switch is never stored as a switch fullmakt', async () => {
    await register({ signedPowerOfAttorneyCoverage: 'information' })
    expect(io.db.rows('powers_of_attorney')).toMatchObject([{ scope: 'facility_information_lookup' }])
    expect(io.db.rows('powers_of_attorney')[0].signed_scope_snapshot).not.toContain('supplier_switch')
  })

  it('the validity of the fullmakt on a signing link is read and checked before anything is saved', () => {
    const params = (values: Record<string, string>) => buildCreateCustomerParams(form({ ...REGISTRATION, signedPowerOfAttorneyCoverage: '',
      poa_validity_starts: 'on_signing', poa_validity_ends: 'months', poa_validity_months: '24', ...values }), ACTOR, COMPANY)
    const errors = (values: Record<string, string>) => validateCreateCustomerParams(params(values))
    expect(params({}).poaValidity).toMatchObject({ starts: 'on_signing', ends: 'months', months: '24' })
    expect(errors({ contractSigningMethod: 'send_for_signing' })).not.toHaveProperty('poa_validity_starts')
    expect(errors({ contractSigningMethod: 'send_for_signing', poa_validity_months: '37' })).toHaveProperty('poa_validity_starts')
    expect(errors({ contractSigningMethod: 'draft', poa_validity_months: '37' })).not.toHaveProperty('poa_validity_starts')
  })

  describe('the mail to the grid owner', () => {
    beforeEach(gridOwnerCanBeAsked)
    afterEach(() => vi.unstubAllEnvs())
    const BOTH = { ...SWITCH, facilityId: '', poa_in_agreement_information: 'yes' }
    const agreementSha = () => createHash('sha256').update(pdfBytes).digest('hex')

    it('carries a generated certificate, never the agreement with its price', async () => {
      await upload(BOTH)
      expect(await contractIsSigned()).toMatchObject({ status: 'waiting_response' })
      expect(io.db.rows('manual_email_outbox')).toHaveLength(1)
      expect(io.db.rows('manual_email_outbox')[0].attachments).toHaveLength(1)
      const text = [...attached().toString('latin1').matchAll(/\((.*)\) Tj/g)].map((match) => match[1]).join(' ').replace(/\s+/g, ' ')
      expect(createHash('sha256').update(attached()).digest('hex')).not.toBe(agreementSha())
      for (const part of ['Fullmaktsintyg', 'Syntetisk Kund', '19811218-9876', 'Exempelgatan 1', 'Syntetisk Elhandel AB', '556036-0793', 'Byta elleverantör', 'Hämta dina kunduppgifter',
        'Signeringsdatum: 2026-12-21', 'Sista giltighetsdag: 2027-12-20', 'skrivit under fullmakten i ett avtal', agreementSha()]) expect(text, part).toContain(part)
      expect(text.replace(agreementSha(), '')).not.toMatch(/49 |SEK|öre\/kWh|kr\/mån|pdf_upload|admin_manual/)
      expect(io.db.rows('powers_of_attorney')[0]).toMatchObject({ document_path: attachment().poa_document_path, scope_summary: { grid_owner_document: 'certificate', agreement_sha256: agreementSha() } })
    })

    it('carries the whole agreement only when staff expressly chose it', async () => {
      await upload({ ...BOTH, poa_in_agreement_send_whole: 'yes' })
      expect(await contractIsSigned()).toMatchObject({ status: 'waiting_response' })
      expect(createHash('sha256').update(attached()).digest('hex')).toBe(agreementSha())
    })
  })
})

describe('signeringslänk', () => {
  it('starts the switch when the customer has signed the contract and its fullmakt with the link', async () => {
    await register({ contractSigningMethod: 'send_for_signing', signedPowerOfAttorneyCoverage: '' }, {})
    const contract = io.db.rows('customer_contracts')[0]
    // What the signing transaction stores with the signature: the contract's own fullmakt.
    io.db.rows('powers_of_attorney').push({ id: id(50), company_id: COMPANY, customer_id: contract.customer_id, site_id: contract.site_id, customer_site_id: contract.site_id,
      contract_id: contract.id, customer_contract_id: contract.id, metering_point_id: null, scope: 'supplier_switch', signed_scope_snapshot: switchPoa,
      status: 'signed', signed_at: '2026-12-22T08:00:00Z', valid_from: '2026-12-22', valid_to: '2027-12-22', created_at: '2026-12-22T08:00:00Z' })
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-01')
  })
})

describe('kundkort', () => {
  it('an older row with only a move-in date is held until staff choose the type on the card, then the switch goes out', async () => {
    await register()
    // As registrations saved it before the choice existed.
    Object.assign(site(), { move_in_date: '2027-02-01', metadata: { billing: { kept: true } } })
    expect(await contractIsSigned()).toMatchObject({ status: 'needs_review', result: { blockers: ['Välj byte, inflyttning eller övertagande'] } })
    expect(io.z03).not.toHaveBeenCalled()

    const row = site()
    await saveCustomerSiteAction(form({ id: row.id as string, customer_id: row.customer_id as string, site_flow_type: 'switch', move_in_date: '2027-02-01',
      site_name: 'Bostad', facility_id: FACILITY, site_type: 'consumption', status: 'draft', current_supplier_name: 'Nuvarande Elbolag',
      street: 'Exempelgatan 1', postal_code: '12345', city: 'Exempelstad', country: 'SE' }))
    expect(site()).toMatchObject({ move_in_date: null, metadata: { billing: { kept: true }, process_type: 'supplier_switch_existing_site', requested_start_date: '2027-02-01' } })
    expect(await runQueuedSwitchJobs()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-01')
  })
})

describe('webbansökan', () => {
  const offer = { id: id(60), company_id: COMPANY, price_plan_id: id(61), price_plan_version_id: id(62), campaign_version_id: null, product_code: 'spot',
    public_name: 'Syntetiskt spotavtal', public_description: null, contract_type: 'hourly_spot', billing_model: 'hourly_spot', energy_direction: 'consumption', customer_type: 'private',
    monthly_fee_sek: 0, invoice_fee_sek: 0, markup_ore_per_kwh: 0, spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 0, fixed_price_ore_per_kwh: null, green_fee_mode: null,
    green_fee_value: null, terms_version: 'v1', valid_from: null, valid_to: null, sort_order: 1, metadata: {}, canonical_offer_reference: 'syn-offer' } as unknown as PublicContractOffer
  async function apply(siteValues: MemoryRow) {
    const body = ApplicationSchema.parse(normalizeRawApplication({
      customer: { customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: '19811218-9876', email: 'kund@example.test' },
      site: { street: 'Exempelgatan 1', postal_code: '12345', city: 'Exempelstad', facility_id: FACILITY, current_supplier_name: 'Nuvarande Elbolag', ...siteValues },
      contract: { requested_start_mode: 'specific_date', requested_start_date: '2027-02-01' }, price_plan_id: offer.price_plan_id,
      consents: { terms: true, power_of_attorney: true },
      settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false, uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' },
    }))
    await onboardCanonicalWebsiteCustomerGraph({
      client: { id: id(63), company_id: COMPANY, name: 'Syntetisk webb', status: 'active', key_prefix: 't', secret_hash: 'x', scopes: [], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null },
      body, rawBody: {}, externalCustomerId: 'ext-1', applicationRowId: id(64), applicationNumber: 'SYN-APP', publicOffer: offer, offerReference: 'syn-offer', websiteQuote: null,
      readiness: assessWebsiteApplicationReadiness(body), agreementAcceptedAt: '2026-12-01T10:00:00.000Z', idempotencyKey: 'syn-app',
      legalVersions: [{ id: id(65), type: 'power_of_attorney', module_key: 'power_of_attorney', version: 'v1', title: 'Fullmakt', body: 'text', published_at: '2026-10-01T00:00:00Z' }],
      structuredPoa: { accepted: true, scope: ['supplier_switch'], signerName: 'Syntetisk Kund', signerIdentityNumber: '19811218-9876', method: 'bankid', acceptedAt: '2026-12-01T10:00:00.000Z', textVersionId: null, ipAddress: null, userAgent: null },
    })
    // Staff has verified the website's fullmakt.
    Object.assign(io.db.rows('powers_of_attorney')[0], { status: 'signed', signed_at: '2026-12-01T10:00:00Z', signed_scope_snapshot: switchPoa })
    Object.assign(io.db.rows('customer_authorization_documents')[0], { status: 'active' })
  }

  it.each([
    ['a stated switch', { start_type: 'switch' }],
    ['a wished start alone', {}],
  ])('%s starts as a switch and never as a move-in', async (_label, values) => {
    await apply(values)
    expect(site().move_in_date ?? null).toBeNull()
    expect(site().metadata).toMatchObject({ requested_start_date: '2027-02-01' })
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('switch', '2027-02-01')
  })

  it('a stated move-in is sent as a move-in', async () => {
    await apply({ start_type: 'move_in', move_in_date: '2027-02-01' })
    expect(await contractIsSigned()).toMatchObject({ status: 'completed' })
    expectSwitchSent('move_in', '2027-02-01')
  })

  it('a move-in date without a stated type waits for staff', async () => {
    await apply({ move_in_date: '2027-02-01' })
    expect(await contractIsSigned()).toMatchObject({ status: 'needs_review' })
    expect(requests()).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })
})

// N7: the company already supplies the customer at the facility. The new contract
// takes over the supply; a switch would ask the grid owner to move the customer
// from the company to itself.
describe('pågående egen leverans', () => {
  const OLD_CONTRACT = id(80), CHANGE = id(81)
  const planned = { status: 'planned', change_id: CHANGE, effective_on: '2027-02-01', earliest_on: '2027-02-01', code: null, message: null }
  const newContract = () => io.db.rows('customer_contracts').find((row) => row.id !== OLD_CONTRACT)!
  const scope = () => ({ companyId: COMPANY, customerId: site().customer_id as string, siteId: site().id as string })
  const plans = () => io.db.rpcCalls.filter((call) => call.name === 'gridex_plan_supply_contract_change_v1')

  /** The registered contract is signed at a facility with this supply. */
  async function signedAtSupplied(supply: MemoryRow = {}, values: Record<string, string> = {}, files?: Record<string, File>) {
    await register(values, files)
    const contract = newContract()
    Object.assign(contract, { status: 'signed', signed_at: '2026-12-22T08:00:00Z' })
    // A supplied facility has its metering point.
    if (io.db.rows('metering_points').length === 0) io.db.rows('metering_points').push({ id: id(83), company_id: COMPANY, customer_id: contract.customer_id, site_id: contract.site_id,
      customer_site_id: contract.site_id, meter_point_id: FACILITY, status: 'active', is_settlement_relevant: true, created_at: '2025-01-01T08:00:00Z' })
    const point = contract.metering_point_id ??= io.db.rows('metering_points')[0].id
    const base = { company_id: COMPANY, customer_id: contract.customer_id, metering_point_id: point }
    io.db.rows('customer_contracts').push({ ...contract, id: OLD_CONTRACT, status: 'active', signed_at: '2025-01-01T08:00:00Z' })
    io.db.rows('customer_supply_periods').push({ id: id(82), ...base, contract_id: OLD_CONTRACT, status: 'active', start_date: '2025-02-01', end_date: null, actual_end_date: null, market_end_at: null, source_end_message_id: null, ...supply })
    // 20261222980000: the signature's trigger has asked for the change.
    io.db.rows('customer_supply_contract_changes').push({ id: CHANGE, company_id: COMPANY, customer_id: contract.customer_id, old_contract_id: OLD_CONTRACT, new_contract_id: contract.id, origin: 'contract_signed', status: 'requested', effective_on: null, result_code: null, result_message: null })
    io.db.rows('customer_contract_lifecycle_readiness_v').push({ company_id: COMPANY, customer_id: contract.customer_id, customer_site_id: contract.site_id,
      customer_contract_id: contract.id, accepted_document_count: 4, blockers: [], switch_ready: true, agreement_ready: true, agreement_signed: true })
    io.db.rows('customer_legal_acceptances').push({ id: id(84), company_id: COMPANY, customer_id: contract.customer_id, accepted_at: '2026-12-22T08:00:00Z' })
  }
  const work = () => {
    const contract = newContract()
    const job = { id: randomUUID(), company_id: COMPANY, customer_id: contract.customer_id, customer_site_id: contract.site_id, metering_point_id: contract.metering_point_id,
      job_type: 'start_supplier_switch', status: 'running', payload: { trigger: 'contract_signed', contract_id: contract.id, requested_start_date: '2027-02-01' }, result: {}, attempts: 1, max_attempts: 5,
      run_after: TODAY.toISOString(), locked_at: TODAY.toISOString(), locked_by: 'worker', lock_token: randomUUID(), created_by: ACTOR, operation_id: null }
    io.db.rows('customer_operation_jobs').push(job)
    return processSupplierSwitch(job as unknown as JobRow)
  }
  const manual = () => form({ customer_id: scope().customerId, site_id: scope().siteId, request_type: 'switch', requested_start_date: '2027-02-01' })
  const paths: Array<[string, () => Promise<unknown>]> = [
    ['signerat avtal (bakgrundsjobbet)', work],
    ['ändrade kunduppgifter', () => reconcileSupplierSwitchAfterCustomerDataChange({ ...scope(), actorUserId: ACTOR, source: 'test' })],
    ['webbansökan', () => ensureSupplierSwitchForReadyCustomer({ ...scope(), applicationId: id(64), context: { contractId: newContract().id as string } })],
    ['personalens manuella byte', () => createSupplierSwitchRequestAction(manual())],
    ['personalens start av automatiken', () => requestSupplierSwitchAutomationAction({} as never, manual())],
  ]

  beforeEach(() => {
    const rpc = io.db.client.rpc
    io.db.client.rpc = ((name: string, args?: MemoryRow) => {
      const answer = rpc(name, args)
      return name === 'gridex_plan_supply_contract_change_v1' ? Promise.resolve({ data: planned, error: null }) : answer
    }) as typeof rpc
  })

  it.each(paths)('%s: the contract change is requested and no switch exists', async (_label, start) => {
    await signedAtSupplied()
    await start()
    expect(plans()).toHaveLength(1)
    expect(plans()[0].args).toMatchObject({ p_company_id: COMPANY, p_new_contract_id: newContract().id })
    expect(requests()).toEqual([])
    expect(io.db.rows('customer_operation_jobs').filter((job) => job.job_type === 'start_supplier_switch' && job.status === 'queued')).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })

  it.each(paths)('%s: a supply that has ended starts again with an ordinary switch', async (label, start) => {
    await signedAtSupplied({ status: 'ended', end_date: '2026-10-31', actual_end_date: '2026-10-31' })
    await start()
    if (label.includes('automatiken')) expect(await runQueuedSwitchJobs()).toMatchObject({ status: 'completed' })
    expect(plans()).toEqual([])
    expect(requests()).toMatchObject([{ request_type: 'switch' }])
  })

  it('uppladdat signerat avtal: the contract takes over the supply', async () => {
    await signedAtSupplied({}, { contractSigningMethod: 'uploaded_signed', contractSignedDate: '2026-12-21', earlyStart: 'on' }, { signedPowerOfAttorneyFile: pdf('fullmakt.pdf'), signedAgreementFile: pdf('avtal.pdf') })
    expect(await work()).toMatchObject({ status: 'completed', result: { supplier_switch_created: false, supply_contract_change_id: CHANGE } })
    expect(requests()).toEqual([])
    expect(io.z03).not.toHaveBeenCalled()
  })

  it('kundregistreringens beslut: supply continues, and after an ended supply the switch is next', async () => {
    await signedAtSupplied()
    const input = { ...scope(), contractId: newContract().id as string, actorUserId: ACTOR }
    const decision = await evaluateCustomerIntake({ ...input, apply: true })
    expect(decision).toMatchObject({ state: 'active_supply', nextAction: 'none' })
    expect(intakeNextStep(decision)).toMatchObject({ status: 'ready' })
    expect(plans()).toHaveLength(1)
    // A preview asks for nothing.
    expect(await evaluateCustomerIntake({ ...input, apply: false })).toMatchObject({ state: 'active_supply' })
    expect(plans()).toHaveLength(1)
    Object.assign(io.db.rows('customer_supply_periods')[0], { status: 'ended', end_date: '2026-10-31' })
    expect(await evaluateCustomerIntake({ ...input, apply: true })).toMatchObject({ nextAction: 'start_supplier_switch' })
  })

  it('a request that already exists is stopped before it is sent, and an unreadable supply stops it too', async () => {
    await signedAtSupplied()
    const check = () => checkSupplierSwitchReadiness({ ...scope(), meteringPointId: newContract().metering_point_id as string, contractId: newContract().id as string } as never)
    expect((await check()).blockers.map((item) => item.code)).toContain('supply_already_ongoing')
    const from = io.db.client.from
    io.db.client.from = ((table: string) => { if (table === 'customer_supply_periods') throw new Error('down'); return from(table) }) as typeof from
    expect((await check()).blockers.map((item) => item.code)).toContain('ongoing_supply_check_unavailable')
  })

  it.each([
    ['another customer', { customer_id: id(90) }],
    ['another company', { company_id: id(91) }],
    ['another facility', { metering_point_id: id(92) }],
  ])('the supply of %s never holds the switch', async (_label, supply) => {
    await signedAtSupplied(supply)
    expect(await work()).toMatchObject({ status: 'completed' })
    expect(plans()).toEqual([])
    expectSwitchSent('switch', '2027-02-01')
  })

  it('a change that staff cancelled is not asked for again by the system', async () => {
    await signedAtSupplied()
    Object.assign(io.db.rows('customer_supply_contract_changes')[0], { status: 'cancelled' })
    expect(await work()).toMatchObject({ status: 'needs_review' })
    expect(plans()).toEqual([])
    expect(requests()).toEqual([])
  })
})
