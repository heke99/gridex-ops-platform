// r4456: 24.3
// Sidhandlingar som är nya eller ändrade i samling 11–14 och som tar bolag eller id ur ett formulär.
// Bolag A:s administratör skickar bolag B:s bolag och id. De riktiga handlingarna och de riktiga
// behörighetskontrollerna körs. Databasen är en dubblett i minnet som lämnar ut alla rader och noterar
// varje skrivning och funktionsanrop, så att bara appens egen bolagskontroll kan stoppa försöket.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'

type Side = 'A' | 'B'
type Row = Record<string, unknown>
const USER = '00000000-0000-4000-8000-0000000000a1'
const id = (side: Side, kind: string) => `${side === 'A' ? 'a' : 'b'}0000000-0000-4000-8000-0000000000${kind}`
const company = (side: Side) => id(side, 'c1')
const io = vi.hoisted(() => ({ platform: false, permissions: [] as string[], rows: {} as Record<string, Record<string, unknown>[]>, calls: [] as string[], reads: [] as string[] }))

class RedirectSignal extends Error {
  constructor(readonly url: string) { super(`redirect:${url}`) }
}

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [] }), headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new RedirectSignal(url) },
  unstable_rethrow: (error: unknown) => { if (error instanceof RedirectSignal) throw error },
  notFound: () => { throw new Error('notFound') },
}))
function database() {
  const query = (table: string, mode = 'select', filters: Array<[string, unknown]> = [], values: unknown = null) => {
    const finish = (single: boolean) => {
      const rows = (io.rows[table] ?? []).filter(row => filters.every(([column, value]) => row[column] === value))
      if (mode === 'select') io.reads.push(table)
      else io.calls.push(`${mode} ${table} ${JSON.stringify([filters, values])}`)
      return { data: single ? rows[0] ?? null : rows, error: null, count: rows.length }
    }
    const builder: Row = new Proxy({}, {
      get: (_, key) => {
        if (key === 'then') return (resolve: (value: unknown) => unknown) => resolve(finish(false))
        if (key === 'single' || key === 'maybeSingle') return async () => finish(true)
        if (key === 'eq') return (column: string, value: unknown) => query(table, mode, [...filters, [column, value]], values)
        if (key === 'insert' || key === 'update' || key === 'upsert' || key === 'delete') return (input: unknown) => query(table, String(key), filters, input)
        return () => builder
      },
    })
    return builder
  }
  return {
    from: (table: string) => query(table),
    rpc: async (name: string, args: unknown) => {
      if (name === 'gridex_get_user_roles') return { data: io.platform ? ['super_admin'] : ['company_admin'], error: null }
      if (name === 'canonical_authenticated_tenant_context') {
        return { data: { authorized: true, user_id: USER, user_email: 'staff@example.invalid', is_platform_admin: io.platform, selected_company_id: company('A'),
          roles: [io.platform ? 'super_admin' : 'company_admin'], permissions: io.permissions }, error: null }
      }
      io.calls.push(`rpc ${name} ${JSON.stringify(args)}`)
      return { data: null, error: { code: 'P0001', message: 'prov_stopp' } }
    },
    auth: { getUser: async () => ({ data: { user: { id: USER, email: 'staff@example.invalid' } }, error: null }) },
    storage: { from: () => ({ upload: async () => { io.calls.push('upload'); return { data: null, error: { message: 'prov_stopp' } } } }) },
  }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: database() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => database() }))
// Bygget och sändningen av testmeddelanden noteras i stället för att köras. Allt före dem är på riktigt.
vi.mock('@/lib/ediel/testing/agtEngine', async importOriginal => ({
  ...(await importOriginal<Row>()),
  createEdielSupplierAgtRun: async (input: unknown) => { io.calls.push(`agt-körning ${JSON.stringify(input)}`) },
  createEdielSupplierAgtOutboundCommand: async (input: { companyId: string }) => {
    io.calls.push(`agt-utskick ${JSON.stringify(input)}`)
    return { id: id(input.companyId === company('A') ? 'A' : 'B', 'c5') }
  },
}))
vi.mock('@/lib/ediel/testing/startTestRun', () => ({ startThroughGate: async (_: unknown, create: () => Promise<unknown>) => create() }))
vi.mock('@/lib/ediel/orchestrator', async importOriginal => ({
  ...(await importOriginal<Row>()),
  sendQueuedEdielMessage: async (input: { edielMessageId: string }) => { io.calls.push(`sändning ${input.edielMessageId}`); return { id: input.edielMessageId } },
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...(await importOriginal<Row>()),
  listOperationalCompaniesForUser: async () => [{ companyId: company('A'), membershipRole: 'company_admin', companyStatus: 'active', companyName: 'Alfa', companySlug: null, orgNumber: null, status: 'active' }],
  requireOperationalCompanyId: async () => company('A'),
}))

function form(values: Record<string, string | File>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
type Attempt = (side: Side) => Promise<unknown>
const load = <T,>(path: () => Promise<T>, run: (actions: T, side: Side) => unknown): Attempt => async side => run(await path(), side)
const signature = () => import('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions')
const production = () => import('@/app/admin/billing/production/actions'), balance = () => import('@/app/admin/customers/[id]/production-balance-actions'), idle = { status: 'idle' as const, message: '' }
const customer = (side: Side) => ({ customer_id: id(side, 'c2'), company_id: company(side), expected_company_id: company(side) })
const contract = (side: Side) => ({ ...customer(side), contract_id: id(side, 'c3'), customer_contract_id: id(side, 'c3') })

const file = () => new File(['PROV'], 'prov.xlsx')
const bySwitch = (side: Side) => form({ id: id(side, 'c4'), switch_request_id: id(side, 'c4'), switchRequestId: id(side, 'c4'), messageCode: 'Z03', choice: 'use',
  date: '2027-01-15', previous: '2026-12-15', confirmed: 'on' })
const byMessage = (side: Side) => form({ messageId: id(side, 'c5'), edielMessageId: id(side, 'c5'), ediel_message_id: id(side, 'c5'), reason: 'Prov' })

/** Handlingar för bolagets egna handläggare. */
const MEMBER: Record<string, Attempt> = {
  registerReview: load(() => import('@/app/admin/ediel/transportkontroller/actions'), (actions, side) => actions.registerReview(company(side), null, form({ environment: 'test', reference: 'PROV-1' }))),
  inspectBi: load(() => import('@/app/admin/ediel/bi-list/actions'), (actions, side) => actions.inspectBi(company(side), null as never, form({ file: file() }))),
  approveAreaSeriesAction: load(() => import('@/app/admin/ediel/area-series-actions'), (actions, side) => actions.approveAreaSeriesAction(form({ companyId: company(side), sourceMessageId: id(side, 'c5'), transactionId: 'PROV', reason: 'Prov' }))),
  recordSelfBillingAgreementAction: load(() => import('@/app/admin/customers/[id]/self-billing-actions'), (actions, side) => actions.recordSelfBillingAgreementAction(null as never, form({ ...customer(side), choice: 'revoked', agreedOn: '2026-12-01', evidenceReference: 'PROV' }))),
  issueSelfBillingAction: load(() => import('@/app/admin/customers/[id]/self-billing-actions'), (actions, side) => actions.issueSelfBillingAction(null as never, form({ ...customer(side), statement_id: id(side, 'c6'), medium: 'paper' }))),
  recordSelfBillingResponseAction: load(() => import('@/app/admin/customers/[id]/self-billing-actions'), (actions, side) => actions.recordSelfBillingResponseAction(null as never, form({ ...customer(side), document_id: id(side, 'c6'), response: 'accepted', received_on: '2026-12-01', evidence_reference: 'PROV' }))),
  registerCustomerVatStatusAction: load(() => import('@/app/admin/customers/[id]/vat-status-actions'), (actions, side) => actions.registerCustomerVatStatusAction(null as never, form(customer(side)))),
  savePairReview: load(() => import('@/app/admin/ediel/energy-sharing/pair-review-actions'), (actions, side) => actions.savePairReview(form({ companyId: company(side), caseId: id(side, 'c6'), inputPointId: id(side, 'c7'), outputPointId: id(side, 'c8'), revoked: 'true' }))),
  savePointTest: load(() => import('@/app/admin/ediel/energy-sharing/point-test-actions'), (actions, side) => actions.savePointTest(form({ companyId: company(side), caseId: id(side, 'c6'), pointId: id(side, 'c7'), environment: 'test', mode: 'watch', scopeDecision: 'PROV' }))),
  registerBrpLossAction: load(() => import('@/app/admin/ediel/brp-bortfall/actions'), (actions, side) => actions.registerBrpLossAction(form({ companyId: company(side), meteringPointId: id(side, 'c7'), environment: 'test' }))),
  interruptBrpLossAction: load(() => import('@/app/admin/ediel/brp-bortfall/actions'), (actions, side) => actions.interruptBrpLossAction(form({ companyId: company(side), lossId: id(side, 'c6'), reason: 'Prov', occurredAt: '2026-12-01T10:00', evidenceReference: 'PROV' }))),
  chooseBilateralSwitchAction: load(() => import('@/app/admin/operations/switches/[id]/bilateral-actions'), (actions, side) => actions.chooseBilateralSwitchAction(null, bySwitch(side))),
  confirmSwitchStart: load(() => import('@/app/admin/operations/switches/[id]/start-actions'), (actions, side) => actions.confirmSwitchStart('', bySwitch(side))),
  prepareInitialSwitchEdielFromCustomerAction: load(() => import('@/app/admin/customers/[id]/switch-actions'), (actions, side) => actions.prepareInitialSwitchEdielFromCustomerAction(bySwitch(side))),
  createDynamicSupplierSwitchRequestAction: load(() => import('@/app/admin/customers/[id]/switch-create-actions'), (actions, side) => actions.createDynamicSupplierSwitchRequestAction(form({ ...customer(side), site_id: id(side, 'c9') }))),
  createProdatDraftAction: load(() => import('@/app/admin/ediel/actions'), (actions, side) => actions.createProdatDraftAction(bySwitch(side))),
  cancelEdielMessageAction: load(() => import('@/app/admin/ediel/actions'), (actions, side) => actions.cancelEdielMessageAction(byMessage(side))),
  approveEdielSafeApplyAction: load(() => import('@/app/admin/ediel/actions'), (actions, side) => actions.approveEdielSafeApplyAction(byMessage(side))),
  registerEarlyStartAction: load(signature, (actions, side) => actions.registerEarlyStartAction(form({ ...contract(side), version: '1', requested_on: '2026-12-01', reference: 'PROV' }))),
  sendContractSignatureLinkAction: load(signature, (actions, side) => actions.sendContractSignatureLinkAction(form(contract(side)))),
  registerCurrentSupplierResponseAction: load(() => import('@/app/admin/customers/[id]/actions'), (actions, side) => actions.registerCurrentSupplierResponseAction(form({ ...customer(side), customer_site_id: id(side, 'c9'), site_id: id(side, 'c9') }))),
  uploadCustomerAuthorizationDocumentAction: load(() => import('@/app/admin/customers/[id]/document-actions'), (actions, side) => actions.uploadCustomerAuthorizationDocumentAction(null as never, form({ ...customer(side), site_id: id(side, 'c9'), file: file() }))),
  registerProductionReceiptAction: load(() => import('@/app/admin/operations/tasks/productionReceiptAction'), (actions, side) => actions.registerProductionReceiptAction(null, form({ task_id: id(side, 'ca') }))),
  saveSettlementSettingsAction: load(production, (actions, side) => actions.saveSettlementSettingsAction(idle, form({ expected_company_id: company(side), mode: 'deduct', surplus: 'next_invoice', valid_from: '2027-01-01' }))),
  saveCompanyTermsAction: load(production, (actions, side) => actions.saveCompanyTermsAction(idle, form({ expected_company_id: company(side), kind: 'receipt_terms' }))),
  saveCompanyCompensationAction: load(production, (actions, side) => actions.saveCompanyCompensationAction(idle, form({ expected_company_id: company(side) }))),
  saveCompanySelfBillingAction: load(production, (actions, side) => actions.saveCompanySelfBillingAction(idle, form({ expected_company_id: company(side), termsText: 'Prov', approvalMethod: 'explicit', approvalInstructions: 'Prov' }))),
  proposePayoutsAction: load(production, (actions, side) => actions.proposePayoutsAction(idle, form({ expected_company_id: company(side) }))),
  sendSpecificationAction: load(production, (actions, side) => actions.sendSpecificationAction(idle, form({ expected_company_id: company(side), item_id: id(side, 'd4'), method: 'email' }))),
  bookProductionBalanceAction: load(balance, (actions, side) => actions.bookProductionBalanceAction(null as never, form({ ...customer(side), request_id: id(side, 'd1'), kind: 'correction', direction: 'add', amount: '1', reason: 'Prov' }))),
  proposeProductionPayoutAction: load(balance, (actions, side) => actions.proposeProductionPayoutAction(null as never, form({ ...customer(side), request_id: id(side, 'd1'), reason: 'final' }))),
  approveProductionPayoutAction: load(balance, (actions, side) => actions.approveProductionPayoutAction(null as never, form({ ...customer(side), payout_id: id(side, 'd2'), account_last_digits: '1234', account_checked: 'yes' }))),
  completeProductionPayoutAction: load(balance, (actions, side) => actions.completeProductionPayoutAction(null as never, form({ ...customer(side), payout_id: id(side, 'd2'), outcome: 'confirmed', reference: 'Prov' }))),
  approveProductionWithoutInvoiceAction: load(balance, (actions, side) => actions.approveProductionWithoutInvoiceAction(null as never, form({ ...customer(side), billing_month: '2026-12', sha256: 'a'.repeat(64) }))),
}
const verifyGridOwner = load(() => import('@/app/admin/customers/[id]/actions'), (actions, side) => actions.verifyCustomerSiteGridOwnerManually(
  form({ ...customer(side), customer_site_id: id(side, 'c9'), grid_owner_id: id(side, 'ce'), grid_area_code: 'TST' })))
const byCompany = (side: Side) => form({ company: company(side), company_id: company(side), companyId: company(side), environment: 'test', env: 'test', relation_id: id(side, 'cb'), enabled: 'on', kind: 'receipt_terms',
  codes: 'TST', notice_on: '2026-12-01', change_on: '2027-02-01', reason: 'Prov', note: 'Prov', type: 'supplier', recipient_type: 'supplier', terms: 'Prov', status: 'enabled', valid_to: '2027-02-01' })
/** Handlingar som bara plattformens administratör får köra, för vilket bolag som helst. */
const PLATFORM: Record<string, Attempt> = {
  registerOwnSupplierAction: load(() => import('@/app/admin/companies/[id]/own-supplier-actions'), (actions, side) => actions.registerOwnSupplierAction(byCompany(side))),
  setProductionOfferAction: load(() => import('@/app/admin/companies/[id]/production-actions'), (actions, side) => actions.setProductionOfferAction(byCompany(side))),
  saveProductionTermsAction: load(() => import('@/app/admin/companies/[id]/production-actions'), (actions, side) => actions.saveProductionTermsAction(byCompany(side))),
  saveCompensationSettingsAction: load(() => import('@/app/admin/companies/[id]/production-actions'), (actions, side) => actions.saveCompensationSettingsAction(byCompany(side))),
  saveSelfBillingSettingsAction: load(() => import('@/app/admin/companies/[id]/self-billing-actions'), (actions, side) => actions.saveSelfBillingSettingsAction(byCompany(side))),
  saveContact: load(() => import('@/app/admin/ediel/kontaktprofil/actions'), (actions, side) => actions.saveContact(byCompany(side))),
  saveAreasAction: load(() => import('@/app/admin/ediel/ny-elhandlare/area-actions'), (actions, side) => actions.saveAreasAction(byCompany(side))),
  transferAgent: load(() => import('@/app/admin/ediel/ny-elhandlare/transfer-action'), (actions, side) => actions.transferAgent(null, byCompany(side))),
  onboardSupplierAction: load(() => import('@/app/admin/ediel/ny-elhandlare/actions'), (actions, side) => actions.onboardSupplierAction(byCompany(side))),
  saveTransportAgentAgreementAction: load(() => import('@/app/admin/ediel/ombud/actions'), (actions, side) => actions.saveTransportAgentAgreementAction(byCompany(side))),
  setTransportAgentStatusAction: load(() => import('@/app/admin/ediel/ombud/actions'), (actions, side) => actions.setTransportAgentStatusAction(byCompany(side))),
  closeAgentMandateAction: load(() => import('@/app/admin/ediel/ombud/actions'), (actions, side) => actions.closeAgentMandateAction(byCompany(side))),
  closeWrongRecipientContrl: load(() => import('@/app/admin/ediel/unresolved/manualActions'), (actions, side) => actions.closeWrongRecipientContrl(form({ itemId: id(side, 'cc'), version: '2026-12-01T00:00:00Z', note: 'Prov' }))),
  releaseHeldPackagingContrlAction: load(() => import('@/app/admin/ediel/unresolved/actions'), (actions, side) => actions.releaseHeldPackagingContrlAction(form({ inboundEmailMessageId: id(side, 'cd'), planSha256: 'a'.repeat(64), decisionNote: 'Prov' }))),
}

beforeEach(() => {
  io.platform = false
  io.permissions = [...new Set([...getRoleProfilePermissions('admin'), ...getRoleProfilePermissions('company_admin'), 'contracts.create', 'communication.write', 'communication.send', 'communication.read'])]
  io.calls = []
  const both = (row: (side: Side) => Row) => (['A', 'B'] as const).map(row)
  io.rows = {
    companies: both(side => ({ id: company(side), status: 'active', name: `Prov ${side}`, operating_environment: 'test' })),
    company_memberships: [{ company_id: company('A'), user_id: USER, status: 'active', membership_role: 'company_admin', is_active: true, companies: { id: company('A'), status: 'active', name: 'Prov A' } }],
    supplier_switch_requests: both(side => ({ id: id(side, 'c4'), company_id: company(side), customer_id: id(side, 'c2'), site_id: id(side, 'c9'), metering_point_id: id(side, 'c7'), status: 'draft', request_type: 'switch' })),
    ediel_messages: both(side => ({ id: id(side, 'c5'), company_id: company(side), environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'draft' })),
    ediel_test_runs: both(side => ({ id: id(side, 'cf'), company_id: company(side), status: 'running' })),
    customer_sites: both(side => ({ id: id(side, 'c9'), company_id: company(side), customer_id: id(side, 'c2') })),
    metering_points: both(side => ({ id: id(side, 'c7'), company_id: company(side), customer_id: id(side, 'c2'), site_id: id(side, 'c9') })),
    customer_contracts: both(side => ({ id: id(side, 'c3'), company_id: company(side), customer_id: id(side, 'c2'), status: 'draft' })),
    customer_operation_tasks: both(side => ({ id: id(side, 'ca'), company_id: company(side), customer_id: id(side, 'c2'), task_type: 'ediel_supply_reception', metadata: { lastResortMessageId: id(side, 'c5') } })),
    grid_owners: both(side => ({ id: id(side, 'ce'), company_id: company(side), name: `Prov ${side}` })),
    customers: both(side => ({ id: id(side, 'c2'), company_id: company(side), status: 'active', email: 'kund@example.invalid' })),
  }
})
async function attempt(run: Attempt, side: Side) {
  io.calls = []
  io.reads = []
  let outcome: string
  try { outcome = `svar ${JSON.stringify(await run(side))}` } catch (error) { outcome = String((error as Error).message) }
  // Själva id:t ska inte räknas som en skillnad mellan bolagen.
  return { outcome: outcome.replace(/[ab](?=0000000-0000-4000-8000)/g, ''), calls: [...io.calls] }
}
const ofB = (text: string) => text.includes(id('B', '').slice(0, 24))

describe('handläggaren i bolag A skickar bolag B:s bolag och id', () => {
  it.each(Object.entries(MEMBER))('%s stoppas före skrivning och funktionsanrop', async (_, run) => {
    const foreign = await attempt(run, 'B')
    expect(foreign.calls).toEqual([])
    // Samma formulär med det egna bolaget kommer förbi bolagskontrollen.
    const own = await attempt(run, 'A')
    expect([own.outcome, own.calls]).not.toEqual([foreign.outcome, []])
    expect(own.calls.filter(ofB)).toEqual([])
  }, 60_000)

  it.each(Object.entries(PLATFORM))('%s kräver plattformens administratör', async (_, run) => {
    const foreign = await attempt(run, 'B')
    expect(foreign.calls).toEqual([])
    io.platform = true
    const platform = await attempt(run, 'B')
    expect([platform.outcome, platform.calls]).not.toEqual([foreign.outcome, []])
  }, 60_000)

  it('verifyCustomerSiteGridOwnerManually nekar före första läsning och skriver för det egna bolaget', async () => {
    const foreign = await attempt(verifyGridOwner, 'B')
    expect(foreign.outcome).toBe('Du saknar aktiv ändringsbehörighet för valt bolag.')
    expect([foreign.calls, io.reads]).toEqual([[], []])
    const own = await attempt(verifyGridOwner, 'A')
    expect(own.calls.some(call => call.startsWith('update customer_sites') && call.includes(company('A')))).toBe(true)
    expect(own.calls.filter(ofB)).toEqual([])
    io.permissions = io.permissions.filter(permission => permission !== 'masterdata.write')
    expect(await attempt(verifyGridOwner, 'A')).toEqual({ outcome: 'Forbidden', calls: [] })
  }, 60_000)

  const NOT_MEMBER = 'Du saknar aktiv ändringsbehörighet för valt bolag.'
  const testing = (side: Side, more: Record<string, string> = {}) => form({ companyId: company(side), testCaseCode: 'L1', testSuite: 'PRODAT', roleCode: 'supplier', rawReport: 'Steg 1 Godkänd', ...more })
  const ediel = () => import('@/app/admin/ediel/actions')
  const TESTING = {
    importPortalValidationFeedbackAction: { run: async (data: FormData) => (await import('@/app/admin/ediel/portal-feedback/actions')).importPortalValidationFeedbackAction(data), effect: 'insert ediel_portal_validation_feedback' },
    createEdielAgtRunAction: { run: async (data: FormData) => (await ediel()).createEdielAgtRunAction(data), effect: 'agt-körning' },
    createEdielAgtOutboundCommandAction: { run: async (data: FormData) => (await ediel()).createEdielAgtOutboundCommandAction(data), effect: 'agt-utskick' },
    createEdielAgtOutboundDraftAction: { run: async (data: FormData) => (await ediel()).createEdielAgtOutboundDraftAction(data), effect: 'agt-utskick' },
    createEdielTestRunAction: { run: async (data: FormData) => (await ediel()).createEdielTestRunAction(data), effect: 'rpc canonical_capture_ediel_configuration_snapshot' },
  }
  describe.each(Object.entries(TESTING))('%s', (name, { run, effect }) => {
    it('nekar bolag B före läsning, skrivning och sändning och går igenom för det egna bolaget', async () => {
      const foreign = await attempt(side => run(testing(side)), 'B')
      expect([foreign, io.reads]).toEqual([{ outcome: NOT_MEMBER, calls: [] }, []])
      for (const data of [testing('A'), form({ testCaseCode: 'L1', testSuite: 'PRODAT', roleCode: 'supplier', rawReport: 'Steg 1 Godkänd' })]) {
        const own = await attempt(() => run(data), 'A')
        expect(own.calls.some(call => call.startsWith(effect) && call.includes(company('A')))).toBe(true)
        expect(own.calls.filter(ofB)).toEqual([])
      }
    }, 60_000)

    it('nekar den som saknar rättigheten och släpper in var och en av dagens två rättigheter', async () => {
      const others = io.permissions.filter(permission => !['communication.write', 'ediel_testing.write'].includes(permission))
      io.permissions = others
      expect([await attempt(side => run(testing(side)), 'A'), io.reads]).toEqual([{ outcome: 'Forbidden', calls: [] }, []])
      for (const permission of ['communication.write', 'ediel_testing.write']) {
        io.permissions = [...others, permission]
        expect((await attempt(side => run(testing(side)), 'A')).calls.some(call => call.startsWith(effect))).toBe(true)
      }
    }, 60_000)

    it('låter plattformens administratör arbeta i det bolag som anges', async () => {
      io.platform = true
      const chosen = await attempt(side => run(testing(side)), 'B')
      expect(chosen.calls.some(call => call.startsWith(effect) && call.includes(company('B')))).toBe(true)
    }, 60_000)

    if (name === 'createEdielTestRunAction' || name === 'createEdielAgtRunAction') return
    const references = name === 'importPortalValidationFeedbackAction' ? [['edielMessageId', 'c5'], ['testRunId', 'cf']] : [['testRunId', 'cf']]
    it.each(references)('nekar %s från bolag B med samma svar som för ett okänt id', async (field, kind) => {
      const using = (value: string) => attempt(() => run(testing('A', { [field]: value })), 'A')
      const foreign = await using(id('B', kind))
      expect(foreign.calls).toEqual([])
      expect(foreign.outcome).toContain('hittades inte i valt bolag.')
      expect(await using(id('A', '00'))).toEqual(foreign)
      expect((await using(id('A', kind))).calls.some(call => call.startsWith(effect))).toBe(true)
    }, 60_000)
  })

  it('aktörstestets knappar kräver testbehörighet, som databasen', async () => {
    const actions = await import('@/lib/ediel/actionAccess')
    const others = io.permissions.filter(permission => permission !== 'ediel_testing.write')
    io.permissions = [...new Set([...others, 'communication.write'])]
    const start = await import('@/app/admin/platform/actor-testing/actions')
    expect((await attempt(() => start.syncActorTestsAction(form({ company_id: company('A') })), 'A'))).toEqual({ outcome: 'Forbidden', calls: [] })
    await expect(actions.requireEdielWriteActionAccess()).resolves.toBeTruthy()
    io.permissions = [...io.permissions, 'ediel_testing.write']
    await expect(actions.requireEdielTestingWriteActionAccess()).resolves.toBeTruthy()
  }, 60_000)

  it('ett utskick kräver sändbehörighet, inte bara skrivbehörighet', async () => {
    const { run } = TESTING.createEdielAgtOutboundCommandAction
    const others = io.permissions.filter(permission => !['communication.send', 'ediel.send'].includes(permission))
    io.permissions = [...new Set([...others, 'communication.write', 'ediel_testing.write'])]
    expect((await attempt(side => run(testing(side)), 'A')).calls).toEqual([])
    io.permissions = [...io.permissions, 'ediel.send']
    expect((await attempt(side => run(testing(side)), 'A')).calls.some(call => call.startsWith('agt-utskick'))).toBe(true)
  }, 60_000)

  it('plattformens administratör kan låta testkörningen avgöra bolaget, men inte blanda två bolag', async () => {
    io.platform = true
    const { run } = TESTING.createEdielAgtOutboundCommandAction
    const byRun = await attempt(side => run(form({ testCaseCode: 'L1', testRunId: id(side, 'cf') })), 'B')
    expect(byRun.calls.some(call => call.startsWith('agt-utskick') && call.includes(company('B')))).toBe(true)
    expect((await attempt(() => run(testing('A', { testRunId: id('B', 'cf') })), 'A')).calls).toEqual([])
  }, 60_000)
})
