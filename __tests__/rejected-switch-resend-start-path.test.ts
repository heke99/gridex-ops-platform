// Startvägen körs på riktigt: åtgärden, avtalskontrollen, beredskapen, startdagen och raden som sparas.
// Bara inloggning, databasens svar och själva utskicket är ersatta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'

type Row = Record<string, unknown>
const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`
const CO = id(1), CU = id(2), SI = id(3), MP = id(5), CT = id(6), PO = id(7), OTHER = id(8), OLD = id(9), NEW = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, saved: [] as Row[], started: vi.fn(), state: 'free', confirmed: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/server', () => ({ after: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw Object.assign(Error('REDIRECT ' + to), { redirect: true }) }, unstable_rethrow: (e: { redirect?: boolean }) => { if (e.redirect) throw e } }))
function client() { return { from: (table: string) => io.db.client.from(table), auth: { getUser: async () => ({ data: { user: { id: 'h' } }, error: null }) },
  rpc: async (name: string, args: Row) => {
    if (name === 'gridex_manual_supplier_start_floor_v1') return { data: null, error: null }
    if (name !== 'gridex_create_supplier_switch_v1') throw Error('okänt anrop ' + name)
    const saved = { id: NEW, ...(args.p_request as Row), company_id: args.p_company_id }
    io.saved.push(saved); io.db.tables.supplier_switch_requests.push(saved)
    return { data: { request: saved }, error: null }
  } } }
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (t: string) => client().from(t), rpc: (n: string, a: Row) => client().rpc(n, a) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => client() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'h' }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (c: string) => c, assertCustomerSiteTenant: async () => undefined, assertMeteringPointTenant: async () => undefined }))
vi.mock('@/lib/operations/db', async () => {
  const two = await import('@/lib/operations/db.part-2')
  return { ...two, getSupplierSwitchRequestById: async (_: unknown, key: string) => io.db.tables.supplier_switch_requests.find(r => r.id === key) ?? null,
    listPowersOfAttorneyByCustomerId: async () => io.db.tables.powers_of_attorney, syncOperationTasksFromReadiness: async () => undefined,
    findOpenSupplierSwitchRequestForSite: async () => io.db.tables.supplier_switch_requests.find(r => r.id === NEW) ?? null }
})
vi.mock('@/lib/operations/db.part-1', () => ({ getActorId: async () => 'h', getSupplierSwitchRequestById: async () => null, listPowersOfAttorneyByCustomerId: async () => [] }))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({ OPEN_SUPPLIER_SWITCH_STATUSES: ['queued'], findActiveSwitchLifecycleBlock: async () => null, assertNoActiveSwitchLifecycleBlock: async () => undefined }))
vi.mock('@/lib/masterdata/selfSupplier', () => ({ resolveOwnElectricitySupplier: async () => ({ supplier: { name: 'Provbolag', org_number: null }, resolution: 'own' }) }))
vi.mock('@/lib/operations/supplierSwitchScheduler', () => ({ loadSupplierSwitchPolicy: async () => ({ marketLeadDays: 14 }) }))
vi.mock('@/lib/legal/authorizationChain', () => ({ resolveAuthorizationDocumentIdForPowerOfAttorney: async () => null, verifyAuthorizationScopeCoverage: async () => ({ covered: true }) }))
vi.mock('@/lib/operations/businessActions/actionPreflight', () => ({ actionPreflight: async () => ({ ok: true, issues: [] }) }))
vi.mock('@/lib/operations/businessActions/startSupplierSwitch', () => ({ startSupplierSwitch: io.started }))
vi.mock('@/lib/legal/gridOwnerLegalPayload', () => ({ prepareLegalPayloadForGridOwner: async () => ({ ok: true }) }))
vi.mock('@/lib/onboarding/infoRequests', () => ({}))
vi.mock('@/lib/customer-operations/automation', () => ({}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({ readEarlyStartContracts: async () => new Set() }))
vi.mock('@/app/admin/customers/[id]/actions.part-1', () => ({ formValue: (f: FormData, k: string) => { const v = f.get(k); return typeof v === 'string' && v ? v : null },
  normalizeDateOrNull: (v: string | null) => v, normalizeSwitchRequestType: (v: string | null) => v ?? 'switch', messageCodeForBusinessProcess: () => null,
  auditRouteDecisionForCustomerAction: async () => ({ decisionStatus: 'ok' }), recordCustomerActionResult: async () => undefined, insertAuditLog: async () => undefined }))
vi.mock('@/app/admin/customers/[id]/actions.part-4', () => ({ requireCustomerMutationContext: async () => ({ companyId: CO }) }))
vi.mock('@/app/admin/customers/[id]/actions', async () => ({ createSupplierSwitchRequestAction: (await import('@/app/admin/customers/[id]/actions.part-2')).createSupplierSwitchRequestAction }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({ readFirstZ03ResendState: async () => io.state, confirmFirstZ03Resend: io.confirmed }))

import { createSupplierSwitchRequestAction } from '@/app/admin/customers/[id]/actions.part-2'
import { resendRejectedSwitchAction } from '@/app/admin/operations/switches/resend-rejected-action'

const first = calculateEarliestSwitchStartDate({ requestType: 'switch', marketLeadDays: 14 }).earliestValidStartDate
const today = calculateEarliestSwitchStartDate({ requestType: 'move_in' }).earliestValidStartDate
const plus = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const contract = (change: Row = {}): Row => ({ id: CT, company_id: CO, customer_id: CU, customer_site_id: SI, site_id: SI, metering_point_id: MP, status: 'signed',
  signed_at: '2026-10-01T10:00:00Z', requested_start_mode: 'earliest_possible', requested_start_date: '2026-11-01', expected_start_at: null, starts_at: null,
  calculated_earliest_start_date: null, is_distance_agreement: false, ...change })
/** Ett nekat byte för CT. Kunden har också ett nyare avtal på samma plats, som aldrig ska användas. */
function seed(type: 'switch' | 'move_in', change: Row = {}) {
  io.saved = []; io.state = 'free'
  io.db = createFakeDb({
    customer_sites: [{ id: SI, company_id: CO, customer_id: CU, move_in_date: type === 'move_in' ? today : null, grid_owner_id: 'g', grid_area_code: 'TES', price_area_code: 'SE3', street: 'Prov 1', postal_code: '11122', city: 'Ort',
      current_supplier_name: 'Annan', current_supplier_unknown: false, facility_id: '735999000000000001' }],
    metering_points: [{ id: MP, company_id: CO, customer_id: CU, site_id: SI, customer_site_id: SI, meter_point_id: '735999000000000001', grid_owner_id: 'g', grid_area_code: 'TES', price_area_code: 'SE3', status: 'active' }],
    powers_of_attorney: [CT, OTHER].map((key, i) => ({ id: i ? 'annan-fullmakt' : PO, company_id: CO, customer_id: CU, site_id: SI, customer_site_id: SI, metering_point_id: MP, contract_id: key, customer_contract_id: key,
      scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed', signed_at: '2026-10-01T10:00:00Z', accepted_at: '2026-10-01T10:00:00Z', created_at: `2026-10-0${i + 1}T10:00:00Z` })),
    customer_contracts: [contract(change), contract({ id: OTHER, signed_at: '2026-12-01T10:00:00Z' })],
    supplier_switch_requests: [{ id: OLD, company_id: CO, customer_id: CU, site_id: SI, metering_point_id: MP, contract_id: CT, customer_contract_id: CT, request_type: type, status: 'rejected',
      failure_reason: 'APERAK avvisade Ediel-meddelandet.', created_at: '2026-12-01T10:00:00Z', confirmed_start_date: null, lifecycle_blocked: false, paused_at: null }],
  })
}
const press = (start: string, extra: Row = {}) => { const f = new FormData(); f.set('switchRequestId', OLD); f.set('requested_start_date', start); for (const [k, v] of Object.entries(extra)) f.set(k, String(v)); return resendRejectedSwitchAction(null, f) }
beforeEach(() => { io.started.mockReset(); io.confirmed.mockReset() })

describe('ett nekat byte skickas igen med sitt eget avtal', () => {
  it.each(['switch', 'move_in'] as const)('%s: avtalet, fullmakten och den valda dagen följer med', async type => {
    seed(type)
    const day = plus(first, 3)
    await expect(press(day)).rejects.toThrow('REDIRECT /admin/operations/switches/' + NEW)
    expect(io.saved).toHaveLength(1)
    expect(io.saved[0]).toMatchObject({ contract_id: CT, customer_contract_id: CT, power_of_attorney_id: PO, requested_start_date: day, request_type: type, status: 'queued', company_id: CO })
    expect(io.started).toHaveBeenCalledOnce()
  })
  it.each(['switch', 'move_in'] as const)('%s: en dag som inte går att använda nekas med skälet och byts aldrig', async type => {
    seed(type)
    const early = plus(type === 'switch' ? first : today, -1)
    expect((await press(early))?.error).toBe(`Startdagen ${early} kan inte användas. Tidigaste startdag är ${type === 'switch' ? first : today}. Välj en senare dag.`)
    expect(io.saved).toEqual([]); expect(io.started).not.toHaveBeenCalled()
  })
  it.each(['completed', 'cancelled_before_start', 'rejected'])('ett senare ärende (%s) för anläggningen gör svaret gammalt', async status => {
    seed('switch')
    io.db.tables.supplier_switch_requests.push({ ...io.db.tables.supplier_switch_requests[0], id: OTHER, status, created_at: '2026-12-10T10:00:00Z' })
    expect((await press(plus(first, 3)))?.error).toContain('Det finns ett senare ärende för anläggningen')
    expect(io.saved).toEqual([]); expect(io.started).not.toHaveBeenCalled()
  })
  it('äldre ärenden och ärenden på andra anläggningar hindrar inte', async () => {
    seed('switch')
    const old = io.db.tables.supplier_switch_requests[0]
    io.db.tables.supplier_switch_requests.push({ ...old, id: OTHER, created_at: '2026-11-01T10:00:00Z' }, { ...old, id: PO, site_id: OTHER, created_at: '2026-12-10T10:00:00Z' })
    await expect(press(plus(first, 3))).rejects.toThrow('REDIRECT')
  })
  it('en avtalad fast startdag ändras inte utan att avtalet ändras', async () => {
    const agreed = plus(first, 5)
    seed('switch', { requested_start_mode: 'specific_date', requested_start_date: agreed })
    expect((await press(plus(first, 9)))?.error).toContain(`Kunden har avtalat startdagen ${agreed}`)
    expect(io.saved).toEqual([])
    await expect(press(agreed)).rejects.toThrow('REDIRECT')
    expect(io.saved[0].requested_start_date).toBe(agreed)
  })
})

describe('avtalets id från formuläret är opålitligt', () => {
  const direct = (key: string, type = 'move_in') => { const f = new FormData(); for (const [k, v] of Object.entries({ customer_id: CU, site_id: SI, request_type: type, requested_start_date: plus(first, 3), contract_id: key })) f.set(k, v); return createSupplierSwitchRequestAction(f) }
  it.each([['ett annat bolags avtal', { company_id: OTHER }], ['en annan kunds avtal', { customer_id: OTHER }], ['en annan anläggnings avtal', { customer_site_id: OTHER, site_id: OTHER }], ['en annan mätpunkts avtal', { metering_point_id: OTHER }]])('%s nekas', async (_, change) => {
    for (const type of ['switch', 'move_in']) {
      seed(type as 'switch', change)
      await expect(direct(CT, type)).rejects.toThrow('Avtalet hör inte till den här kunden och anläggningen. Inget har skickats.')
      expect(io.saved).toEqual([]); expect(io.started).not.toHaveBeenCalled()
    }
  })
  it('ett avslutat avtal nekas', async () => {
    seed('move_in', { status: 'cancelled' })
    await expect(direct(CT)).rejects.toThrow('Avtalet gäller inte längre')
    expect(io.saved).toEqual([])
  })
})

describe('bolagets första kund', () => {
  it('kräver ett uttryckligt ja före den nya anmälan', async () => {
    seed('switch'); io.state = 'confirm'
    expect((await press(plus(first, 3)))?.error).toContain('En superadmin måste bekräfta')
    expect(io.confirmed).not.toHaveBeenCalled(); expect(io.saved).toEqual([])
    await expect(press(plus(first, 3), { confirm_first_resend: 'yes' })).rejects.toThrow('REDIRECT')
    expect(io.confirmed).toHaveBeenCalledWith(CO, OLD)
  })
  it('skickar inget när bekräftelsen nekas eller redan är använd', async () => {
    seed('switch'); io.state = 'confirm'; io.confirmed.mockRejectedValue(Error('first_z03_confirmation_unverified'))
    expect((await press(plus(first, 3), { confirm_first_resend: 'yes' }))?.error).toContain('Bara en superadmin kan bekräfta')
    io.state = 'used'
    expect((await press(plus(first, 3), { confirm_first_resend: 'yes' }))?.error).toContain('redan skickats')
    expect(io.saved).toEqual([])
  })
})
