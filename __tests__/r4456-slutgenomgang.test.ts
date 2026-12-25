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

describe('ett bekräftat byte i databasen', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await prepareServiceRole(db)
    await applyForwardMigration(db, '20270120657001_confirmed_switch_never_failed')
    await db.exec(`set session_replication_role=replica;
      insert into gridex_correction_process.epochs(table_name) values('supplier_switch_requests');
      insert into companies(id,name,status,is_active) values('${id(1)}','Prov','active',true);
      insert into customers(id,company_id,name) values('${id(2)}','${id(1)}','Prov');
      set session_replication_role=origin;
      select pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',false),pg_catalog.set_config('request.jwt.claim.role','service_role',false)`)
  }, 600_000)
  afterAll(async () => { await db?.close() })
  const fail = async (status: string) => {
    await db.exec(`set session_replication_role=replica; delete from supplier_switch_requests where id='${id(5)}';
      insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,request_type,status,incoming_supplier_name)
        values('${id(5)}','${id(1)}','${id(2)}','${id(3)}','${id(4)}','switch','${status}','Prov');`)
    try { await db.query('select gridex_transition_supplier_switch_v1($1,$2,$3,null)', [id(1), id(5), { status: 'failed' }]) }
    catch (error) { return (error as Error).message } finally { await db.exec('set session_replication_role=origin') }
    return (await db.query<{ status: string }>('select status from supplier_switch_requests where id=$1', [id(5)])).rows[0].status
  }
  it.each(['accepted', 'completed'])('%s kan aldrig bli misslyckat', async status => {
    expect(await fail(status)).toBe('supplier_switch_already_confirmed')
    expect((await db.query('select status from supplier_switch_requests where id=$1', [id(5)])).rows).toEqual([{ status }])
  })
  it('ett byte som väntar på svar kan misslyckas', async () => { expect(await fail('submitted')).toBe('failed') })
})
