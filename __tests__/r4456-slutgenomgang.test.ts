// r4456: 25.18
// Anläggnings-id, bekräftade byten, automationskontot, hämtningens tidsbudget och slutfakturans sista dag.
// Alla id och namn är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { statedPointId } from '@/lib/ediel/prodat/productDirection'
import { finalInvoiceDeadline } from '@/lib/admin/supplyEndTaskReview'

const io = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>, account: vi.fn(), lookup: vi.fn(), selected: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: io.account }))
vi.mock('@/lib/customer-operations/facilityLookupEdifactDispatch', () => ({ dispatchFacilityLookupEdifact: io.lookup }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let status: unknown = null
  const result = () => ({ data: status === 'draft' ? [] : io.rows[table] ?? [], error: null })
  const query = {
    select: (columns: string) => { io.selected.push(columns); return query }, update: () => query,
    eq: (column: string, value: unknown) => { if (column === 'validation_status') status = value; return query }, is: () => query, in: () => query, or: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: io.rows[table]?.[0] ?? null, error: null }),
    then: (done: (value: unknown) => unknown) => Promise.resolve(result()).then(done),
  }
  return query
} } }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FACILITY = '735999000000000017', OTHER = '735999000000000024'
beforeEach(() => { io.rows = {}; io.selected = []; io.account.mockReset(); io.lookup.mockReset() })

describe('anläggnings-id', () => {
  it('läser aldrig bolagets egen referens som ett anläggnings-id', () => {
    expect(statedPointId({ ediel_reference: 'KUND-4711' })).toBe('')
    expect(statedPointId({ ediel_reference: 'KUND-4711', meter_point_id: FACILITY })).toBe(FACILITY)
    expect(statedPointId({ ediel_reference: OTHER, meter_point_id: FACILITY })).toBe(FACILITY)
    expect(statedPointId({ ediel_reference: OTHER })).toBe(OTHER)
    expect(statedPointId({ ediel_reference: OTHER, product_direction: 'production' })).toBe('')
  })

  it('en mätpunkt med bara en egen referens räcker inte för att anläggningen ska vara känd', async () => {
    const { evaluateSiteFacilityIdentity } = await import('@/lib/customer-operations/customerIntakeOrchestrator')
    const read = () => evaluateSiteFacilityIdentity({ companyId: id(1), customerId: id(2), siteId: id(3) })
    io.rows = { customer_sites: [{ id: id(3), facility_id: null }], metering_points: [{ id: id(4), ediel_reference: 'KUND-4711' }] }
    expect(await read()).toMatchObject({ siteExists: true, facilityReady: false, meteringPointIdentity: null })
    io.rows.metering_points = [{ id: id(4), ediel_reference: 'KUND-4711' }, { id: id(5), ediel_reference: 'KUND-4712', meter_point_id: FACILITY }]
    expect(await read()).toMatchObject({ facilityReady: true, meteringPointIdentity: FACILITY })
    // Produktionspunktens fält visar förbrukningens anläggning.
    io.rows.metering_points = [{ id: id(6), ediel_reference: OTHER, meter_point_id: FACILITY, product_direction: 'production' }]
    expect(await read()).toMatchObject({ meteringPointIdentity: FACILITY })
    expect(io.selected.at(-1)).toContain('product_direction')
  }, 30_000)
})

describe('återupptagna utskick', () => {
  const intent = (created: string | null) => ({ id: id(20), company_id: id(1), business_process: 'facility_lookup', message_code: 'Z01',
    grid_owner_information_request_id: id(21), created_by: created, updated_at: null, payload: {} })
  it('använder den som skapade raden och annars automationskontot, aldrig ordet system', async () => {
    const { resumeStuckEdielIntents } = await import('@/lib/ediel/intent/resumeStuckIntents')
    io.account.mockResolvedValue(id(90)); io.lookup.mockResolvedValue({ status: 'queued' })
    io.rows.ediel_message_intents = [intent(null)]
    expect(await resumeStuckEdielIntents()).toMatchObject({ resumed: 1, errors: [] })
    expect(io.lookup).toHaveBeenLastCalledWith({ companyId: id(1), requestId: id(21), actorUserId: id(90) })
    io.rows.ediel_message_intents = [intent(id(33))]
    await resumeStuckEdielIntents()
    expect(io.lookup).toHaveBeenLastCalledWith(expect.objectContaining({ actorUserId: id(33) }))
    expect(io.account).toHaveBeenCalledTimes(1)
  })
  it('lämnar raden orörd och visar felet när kontot saknas', async () => {
    const { resumeStuckEdielIntents } = await import('@/lib/ediel/intent/resumeStuckIntents')
    io.account.mockRejectedValue(new Error('Kontot saknas.'))
    io.rows.ediel_message_intents = [intent(null)]
    expect(await resumeStuckEdielIntents()).toMatchObject({ resumed: 0, blocked: 1, errors: [`${id(20)}: Kontot saknas.`] })
    expect(io.lookup).not.toHaveBeenCalled()
  })
})

it('visar slutfakturans sista dag, sex veckor efter leveransens slut', () => {
  // Leveransen slutar 2027-03-31. Uppgiften förfaller när 2027-05-13 börjar, svensk tid.
  const due = '2027-05-12T22:00:00+00:00'
  expect(finalInvoiceDeadline(due, new Date('2027-04-10T08:00:00Z'))).toEqual({ text: 'Slutfakturan ska lämnas senast 2027-05-12.', urgent: false })
  expect(finalInvoiceDeadline(due, new Date('2027-05-12T21:59:59Z'))).toEqual({ text: 'Slutfakturan ska lämnas senast 2027-05-12.', urgent: true })
  expect(finalInvoiceDeadline(due, new Date('2027-05-12T22:00:00Z'))).toEqual({ text: 'Slutfakturan skulle ha lämnats senast 2027-05-12. Den är försenad.', urgent: true })
  expect(finalInvoiceDeadline(null)).toBeNull()
})

it('ett pausat byte får tid för misslyckande bara om nätägaren inte har bekräftat det', async () => {
  const { pauseOpenSupplierSwitchesForLifecycleBlock } = await import('@/lib/operations/switchLifecycleBlocks')
  const rows = [{ id: 'bekraftat', status: 'accepted', confirmed_start_date: '2027-03-01' }, { id: 'vantar', status: 'submitted', confirmed_start_date: null },
    { id: 'foljs-upp', status: 'manual_followup_required', confirmed_start_date: '2027-03-01' }].map(row => ({ ...row, company_id: id(1) }))
  const query = { select: () => query, eq: () => query, in: () => Promise.resolve({ data: rows, error: null }) }
  const eq = { ...query, in: () => Object.assign(Promise.resolve({ data: rows, error: null }), { eq: () => Promise.resolve({ data: rows, error: null }) }) }
  const sent: Record<string, Record<string, unknown>> = {}
  const client = { from: (table: string) => table === 'supplier_switch_requests' ? { select: () => ({ eq: () => eq }) } : query,
    rpc: async (_name: string, args: { p_request_id: string; p_patch: Record<string, unknown> }) => { sent[args.p_request_id] = args.p_patch; return { data: null, error: null } } }
  await pauseOpenSupplierSwitchesForLifecycleBlock(client as never, { actorUserId: null,
    block: { companyId: id(1), customerId: id(2), decisionType: 'rejected', title: 'Prov', reason: 'Prov', source: 'prov', id: id(3) } as never })
  expect(Object.keys(sent).sort()).toEqual(['bekraftat', 'foljs-upp', 'vantar'])
  for (const patch of Object.values(sent)) expect(patch).toMatchObject({ status: 'manual_followup_required', lifecycle_blocked: true })
  expect(sent.vantar.failed_at).toEqual(expect.any(String))
  expect(sent.bekraftat).not.toHaveProperty('failed_at')
  expect(sent['foljs-upp']).not.toHaveProperty('failed_at')
})

describe('ett bekräftat byte i databasen', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await prepareServiceRole(db)
    await applyForwardMigration(db, '20270120655201_confirmed_switch_never_failed')
    await applyForwardMigration(db, '20270120655601_confirmed_switch_never_rejected')
    await db.exec(`set session_replication_role=replica;
      insert into gridex_correction_process.epochs(table_name) values('supplier_switch_requests');
      insert into companies(id,name,status,is_active) values('${id(1)}','Prov','active',true);
      insert into customers(id,company_id,name) values('${id(2)}','${id(1)}','Prov');
      set session_replication_role=origin;
      select pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',false),pg_catalog.set_config('request.jwt.claim.role','service_role',false)`)
  }, 600_000)
  afterAll(async () => { await db?.close() })
  const fail = async (status: string, next = 'failed', confirmed: string | null = null) => {
    await db.exec(`set session_replication_role=replica; delete from supplier_switch_requests where id='${id(5)}';
      insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,incoming_supplier_name,confirmed_start_date)
        values('${id(5)}','${id(1)}','${id(2)}','${id(3)}','${id(4)}','switch','${status}','Prov',${confirmed ? `'${confirmed}'` : 'null'});`)
    try { await db.query('select gridex_transition_supplier_switch_v1($1,$2,$3,null)', [id(1), id(5), { status: next }]) }
    catch (error) { return (error as Error).message } finally { await db.exec('set session_replication_role=origin') }
    return (await db.query<{ status: string }>('select status from supplier_switch_requests where id=$1', [id(5)])).rows[0].status
  }
  it.each([['accepted', 'failed', null], ['completed', 'failed', null], ['accepted', 'rejected', null], ['completed', 'rejected', null],
    ['manual_followup_required', 'failed', '2027-03-01'], ['manual_followup_required', 'rejected', '2027-03-01'],
  ] as const)('%s kan aldrig bli %s (bekräftat %s)', async (status, next, confirmed) => {
    expect(await fail(status, next, confirmed)).toBe('supplier_switch_already_confirmed')
    expect((await db.query('select status from supplier_switch_requests where id=$1', [id(5)])).rows).toEqual([{ status }])
  })
  it.each(['failed', 'rejected'])('ett byte som väntar på svar kan bli %s', async next => { expect(await fail('submitted', next)).toBe(next) })
  it('ett bekräftat byte kan fortfarande sättas till väntar på återtagande', async () => { expect(await fail('accepted', 'cancellation_requested', '2027-03-01')).toBe('cancellation_requested') })
})
