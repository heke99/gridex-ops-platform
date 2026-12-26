// r4456: D27, D43.2, D43.5 (25.21 G4)
// Uteblivet svar på en begäran om energidelning, och delning som lades in före den 1 april men aldrig hann begäras.
// Hela databasen, två bolag, båda miljöerna. Alla id och namn är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { runSharingWatchTasks } from '@/lib/ediel/energySharing/sModeEndWatch'
import { operationTaskLabel, taskTarget } from '@/lib/operations/taskGuide'

vi.mock('server-only', () => ({}))
const id = (n: number) => `d3300000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = { company: id(1), customer: id(2) }, B = { company: id(3), customer: id(4) }
const BEFORE = '2027-03-31T21:59:59.999Z', ON = '2027-03-31T22:00:00Z', AFTER = '2027-04-01T12:00:00Z'
let db: PGlite, serial = 100

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyForwardMigration(db, '20270120659101_sharing_watch_tasks')
  await db.exec(`create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable set search_path to '' as
    $$ select pg_catalog.current_setting('prov.now')::timestamptz $$;
    set session_replication_role=replica;
    insert into gridex_correction_process.epochs(table_name) values('customer_operation_tasks');
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture');
    insert into companies(id,name,status,is_active) values('${A.company}','A','active',true),('${B.company}','B','active',true);
    insert into customers(id,company_id,name) values('${A.customer}','${A.company}','A'),('${B.customer}','${B.company}','B');
    set session_replication_role=origin`)
}, 600_000)
afterAll(async () => { await db?.close() })
const TABLES = ['customer_operation_tasks', 'energy_sharing_service_links', 'energy_sharing_cases', 'ediel_service_assignments', 'ediel_energy_sharing_s_requests',
  'ediel_energy_sharing_s_relations', 'ediel_energy_sharing_s_inbound', 'ediel_messages', 'gridex_service_permission.origins']
beforeEach(async () => { await seed(TABLES.map(table => `delete from ${table};`).join('')) })

/** Bara fixturrader: utan främmande nycklar och triggrar. Funktionen som prövas körs med dem på, som service_role. */
async function seed(sql: string) {
  await db.exec('set session_replication_role=replica')
  try { await db.exec(sql) } finally { await db.exec('set session_replication_role=origin') }
}
const insert = async (table: string, row: Record<string, unknown>) => {
  const text = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? `array[${value.map(v => `'${v}'`).join(',')}]::text[]` : typeof value === 'object' ? `'${JSON.stringify(value)}'` : `'${value}'`
  await seed(`insert into ${table}(${Object.keys(row).join(',')}) values(${Object.values(row).map(text).join(',')})`)
}
const watch = async (now: string, environment: 'test' | 'production' = 'production') => {
  await db.query("select set_config('prov.now',$1,false)", [now])
  const client = pgliteServiceClient(() => db)
  const [run] = await runSharingWatchTasks({ now: () => new Date(now), rpc: async (fn, args) => client.rpc(fn, args) as never }, [environment])
  return run
}
const tasks = async () => (await db.query<{ company_id: string, customer_id: string, task_type: string, status: string, source: string, resolved: boolean }>(
  "select company_id,customer_id,task_type,status,metadata->>'sourceId' source,resolved_at is not null resolved from customer_operation_tasks order by company_id,task_type")).rows

type Own = { tenant?: typeof A, environment?: string, status?: string, sentAt?: string | null, acknowledgedAt?: string | null, ack?: string | null, caseId?: string }
async function request(own: Own = {}) {
  const t = own.tenant ?? A, request = id(++serial), message = id(++serial), status = own.status ?? 'sent', reference = `REF-${serial}`, environment = own.environment ?? 'production'
  await insert('ediel_messages', { id: message, company_id: t.company, environment, direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z13',
    status: 'sent', message_sent_at: own.sentAt === undefined ? '2027-04-02T08:00:00Z' : own.sentAt, acknowledged_at: own.acknowledgedAt ?? null, ack_outcome: own.ack ?? null })
  await insert('ediel_energy_sharing_s_requests', { id: request, company_id: t.company, environment, case_id: own.caseId ?? id(++serial), activation_id: id(++serial), reference, principal: '12345', counterpart: '54321',
    customer_id: t.customer, agreement: 'AVTAL', requested_start: '202704020000', fixed_end: '202804020000', frequency: 'D', product: '8716867000030', direction: 'E17', measurement_method: 'Z04',
    fields: {}, queue_key: `smode-z13s-${String(serial).padStart(64, '0')}`, status, prepared_at: '2027-04-02T07:00:00Z', prepared_by: id(9), sent_at: ['sent', 'approved', 'denied'].includes(status) ? '2027-04-02T08:00:00Z' : null,
    decided_at: ['approved', 'denied'].includes(status) ? '2027-04-02T09:00:00Z' : null, outbox_message_id: message, outbox_item_id: id(++serial), handed_off_at: '2027-04-02T07:30:00Z', reserved_at: '2027-04-02T07:20:00Z' })
  return { request, message, reference, tenant: t }
}
const answer = (own: { reference: string, tenant: typeof A }, profile: string, fields: Record<string, string>) => insert('ediel_energy_sharing_s_inbound', { company_id: own.tenant.company, environment: 'production',
  ediel_message_id: id(++serial), line_no: 0, profile, source_reference: `inbound:${serial}`, fields, hold_reason: 'awaiting_person', created_by: id(9) })
async function link(own: { tenant?: typeof A, created?: string, environment?: string, caseStatus?: string, assignment?: string, end?: string | null } = {}) {
  const t = own.tenant ?? A, link = id(++serial), caseId = id(++serial), assignment = id(++serial)
  await insert('energy_sharing_cases', { id: caseId, company_id: t.company, customer_id: t.customer, metering_point_id: '735999000000000017', status: own.caseStatus ?? 'bekraftad', notified_at: '2027-03-01T08:00:00Z',
    confirmed_at: '2027-03-02T08:00:00Z', created_by: id(9) })
  await insert('ediel_service_assignments', { id: assignment, company_id: t.company, beneficiary_company_id: id(90), provider_actor_id: id(91), actor_profile_id: id(92), customer_id: t.customer, dso_actor_id: id(93),
    environment: own.environment ?? 'production', mode: 'V', purpose: 'energy_sharing', object_ids: ['735999000000000017'], product_ids: ['8716867000030'], field_sets: ['quantity'], data_start: '2027-03-31T23:00:00Z', data_end: own.end ?? null,
    valid_from: '2027-03-01T00:00:00Z', status: own.assignment ?? 'active' })
  await insert('energy_sharing_service_links', { id: link, company_id: t.company, case_id: caseId, assignment_id: assignment, created_by: id(9), created_at: own.created ?? '2027-03-20T08:00:00Z' })
  return { link, caseId, assignment, tenant: t }
}

describe('uteblivet svar på begäran om energidelning', () => {
  // Handboken 26B: svar inom 21 dagar, även när kunden inte har godkänt (11.3.5). Sänd 2 april, sista dagen är 23 april.
  it('när 21 dagar har gått blir det en uppgift, en gång, och den stängs när svaret kommer', async () => {
    const own = await request({ acknowledgedAt: '2027-04-02T08:20:00Z' })
    expect(await watch('2027-04-03T08:20:00Z')).toMatchObject({ ok: true, created: 0 })
    expect(await watch('2027-04-23T21:59:59.999Z')).toMatchObject({ created: 0 })
    expect(await watch('2027-04-23T22:00:00Z')).toMatchObject({ created: 1, closed: 0 })
    expect(await watch('2027-04-24T08:20:00Z')).toMatchObject({ created: 0, closed: 0 })
    expect(await tasks()).toEqual([{ company_id: A.company, customer_id: A.customer, task_type: 'energy_sharing_request_unanswered', status: 'open', source: own.request, resolved: false }])
    await answer(own, 'Z14S', { 226: own.reference })
    expect(await watch('2027-04-24T09:00:00Z')).toMatchObject({ created: 0, closed: 1 })
    expect(await tasks()).toMatchObject([{ status: 'done', resolved: true }])
  })
  it.each([
    ['nekad kvittens har sin egen uppgift', { ack: 'negative' }], ['inte sänd ännu', { status: 'ready', sentAt: null }],
    ['godkänd', { status: 'approved' }], ['nekad', { status: 'denied' }], ['annan miljö', { environment: 'test' }],
  ] as [string, Own][])('ingen uppgift: %s', async (_name, own) => {
    await request(own)
    expect(await watch('2027-05-10T08:00:00Z')).toMatchObject({ created: 0 })
    expect(await tasks()).toEqual([])
  })
  it('två bolag: var sin uppgift, och det ena bolagets svar stänger inte det andras', async () => {
    const a = await request(), b = await request({ tenant: B })
    expect(await watch('2027-04-25T08:00:00Z')).toMatchObject({ created: 2 })
    // Svaret i A bär B:s referens. Det får inte räknas som B:s svar.
    await answer({ reference: b.reference, tenant: A }, 'Z14S', { 226: b.reference })
    await answer(a, 'Z14N', { 226: a.reference })
    expect(await watch('2027-04-25T09:00:00Z')).toMatchObject({ closed: 1 })
    expect(await tasks()).toMatchObject([{ company_id: A.company, status: 'done' }, { company_id: B.company, customer_id: B.customer, status: 'open' }])
  })
  it('eget avslut: uppgift när dygnet för slutet har passerat, stängd när bekräftelsen är registrerad', async () => {
    const own = await request({ status: 'approved' }), relation = id(++serial)
    await insert('ediel_energy_sharing_s_relations', { id: relation, company_id: A.company, environment: 'production', request_id: own.request, permission_ref: 'TILLSTAND', metering_point_id: '735999000000000017', grid_area: 'TES',
      relation_start: '202704020000', start_at: '2027-04-01T23:00:00Z', decision_time: '202704020900', approved_at: '2027-04-02T08:00:00Z', end_source: 'Z18S', end_reason: 'B79', end_time: '202705010000',
      end_at: '2027-04-30T23:00:00Z', end_reference: 'SLUT', end_queue_key: `smode-z18s-${'0'.repeat(64)}`, end_requested_at: '2027-04-20T08:00:00Z' })
    expect(await watch('2027-05-01T21:59:59.999Z')).toMatchObject({ created: 0 })
    expect(await watch('2027-05-01T22:00:00Z')).toMatchObject({ created: 1 })
    expect(await tasks()).toMatchObject([{ task_type: 'energy_sharing_end_unanswered', source: relation, status: 'open' }])
    await seed(`update ediel_energy_sharing_s_relations set end_confirmed_at='2027-05-02T08:00:00Z' where id='${relation}'`)
    expect(await watch('2027-05-02T09:00:00Z')).toMatchObject({ created: 0, closed: 1 })
  })
})

it('en bekräftelse som väntar på en person räknas som svar, bara med rätt tillstånd', async () => {
  const relation = async (ref: string) => { const own = await request({ status: 'approved' })
    await insert('ediel_energy_sharing_s_relations', { company_id: A.company, environment: 'production', request_id: own.request, permission_ref: ref, metering_point_id: '735999000000000017', grid_area: 'TES',
      relation_start: '202704020000', start_at: '2027-04-01T22:00:00Z', decision_time: '202704020900', approved_at: '2027-04-02T08:00:00Z', end_source: 'Z18S', end_reason: 'B79', end_time: '202705010000',
      end_at: '2027-04-30T22:00:00Z', end_reference: ref, end_queue_key: `smode-z18s-${String(serial).padStart(64, '0')}`, end_requested_at: '2027-04-20T08:00:00Z' })
    return own }
  const a = await relation('TILLSTAND-1'); await relation('TILLSTAND-2')
  await answer(a, 'Z15S', { 325: 'TILLSTAND-1', 260: 'TES' })
  expect(await watch('2027-05-03T08:00:00Z')).toMatchObject({ created: 1 })
})

describe('delning från före april som aldrig hann begäras', () => {
  it.each([[ON, 1], [AFTER, 1]])('%s blir den en uppgift', async (now, created) => {
    const own = await link()
    expect(await watch(now)).toMatchObject({ created })
    expect(await watch(now)).toMatchObject({ created: 0, closed: 0 })
    expect(await tasks()).toEqual([{ company_id: A.company, customer_id: A.customer, task_type: 'energy_sharing_request_again', status: 'open', source: own.link, resolved: false }])
  })
  it('före midnatt händer ingenting, varken i koden eller i databasen', async () => {
    await link(); await request()
    expect(await watch(BEFORE)).toBeUndefined()
    await db.query("select set_config('prov.now',$1,false)", [BEFORE])
    expect((await db.query("select gridex_energy_sharing_watch_tasks_v1('production') r")).rows).toEqual([{ r: { created: 0, closed: 0 } }])
    expect(await tasks()).toEqual([])
  })
  it.each([
    ['inlagd efter gränsen', { created: ON }], ['ärendet är inte bekräftat', { caseStatus: 'granskning' }], ['uppdraget är inte aktivt', { assignment: 'held' }],
    ['delningen har redan slutat', { end: '2027-03-31T23:30:00Z' }], ['annan miljö', { environment: 'test' }],
  ] as [string, Parameters<typeof link>[0]][])('ingen uppgift: %s', async (_name, own) => {
    await link(own)
    expect(await watch(AFTER)).toMatchObject({ created: 0 })
  })
  it('en begäran som sändes i mars räknas som begärd', async () => {
    const own = await link(), message = id(++serial)
    await insert('ediel_messages', { id: message, company_id: A.company, environment: 'production', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z13', status: 'sent' })
    await insert('gridex_service_permission.origins', { intent_id: id(++serial), company_id: A.company, assignment_id: own.assignment, permission_id: id(++serial), actor_user_id: id(9), message_code: 'Z13',
      command_key: 'prov', basis: {}, message_id: message })
    expect(await watch(AFTER)).toMatchObject({ created: 0 })
  })
  it('uppgiften stängs när bolaget har gjort en ny begäran, men inte av ett annat bolags', async () => {
    const a = await link(), b = await link({ tenant: B })
    expect(await watch(AFTER)).toMatchObject({ created: 2 })
    await request({ caseId: a.caseId, sentAt: null, status: 'ready' })
    await request({ caseId: b.caseId, sentAt: null, status: 'ready' })
    expect(await watch(AFTER)).toMatchObject({ created: 0, closed: 1 })
    expect(await tasks()).toMatchObject([{ company_id: A.company, status: 'done' }, { company_id: B.company, status: 'open' }])
  })
})

it('bara tjänsten får köra bevakningen, och handläggaren ser vad uppgiften gäller', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`)
    await expect(db.query("select gridex_energy_sharing_watch_tasks_v1('production')")).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
  }
  for (const type of ['energy_sharing_request_unanswered', 'energy_sharing_request_again', 'energy_sharing_end_unanswered']) {
    expect(operationTaskLabel(type)).toBeTruthy()
    expect(taskTarget({ task_type: type, metadata: {}, customer_id: A.customer })).toMatchObject({ href: '/admin/ediel/energy-sharing' })
  }
})
it('ett fel i den ena miljön döljer inte den andra', async () => {
  const rpc = async (_fn: string, args: Record<string, unknown>) => args.p_environment === 'test' ? { data: null, error: { message: 'fel' } } : { data: { created: 2, closed: 1 }, error: null }
  expect(await runSharingWatchTasks({ now: () => new Date(ON), rpc: rpc as never }, ['test', 'production', 'test'])).toEqual([
    { environment: 'test', ok: false, error: 'fel' }, { environment: 'production', ok: true, created: 2, closed: 1 }])
})
