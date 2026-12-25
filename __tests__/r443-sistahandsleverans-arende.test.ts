// r4456: NY.50, NY.51, NY.52, J05, J06, J07, J08
// r443: B05, J06, J07, J08, PROV.A25, G19, R11, R23, R24, Sak.S06
//
// Sistahandsleverans som sparat ärende. Proven kör de riktiga serveråtgärderna och sidorna
// mot de riktiga SQL-funktionerna i PGlite (hela supabase/schema.sql plus migreringen).
// Inloggning, Nexts omdirigering, klockan och uppslag av 5.1-rollen ersätts i fixturen.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `44300000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(0xa), B = id(0xb), handlerA = id(0xa1), reviewerA = id(0xa2), readerA = id(0xa3), handlerB = id(0xb1)
const customerA = id(0xc1), customerB = id(0xc2), gridA = id(0xd1), otherGridA = id(0xd2), gridB = id(0xd3)
const pointA = id(0xe1), producerA = id(0xe2), pointB = id(0xe3), blankPoint = id(0xe4), siteA = id(0x5a1), siteB = id(0x5b1)
const offerSpot = id(0xf1), offerFixed = id(0xf2), contractA = id(0xf3), messageA = id(0xf4), newCustomer = id(0xc3), juneMessage = id(0xf5)
const ref = { pointA: '735999000000000011', producerA: '735999000000000028', pointB: '735999000000000035', blank: '735999000000000042' }
const READ = ['switching.read', 'metering.read', 'customers.read'], WRITE = [...READ, 'switching.write', 'metering.write']

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  session: { userId: '', companyId: '', permissions: [] as string[] },
  failure: '',
}))

type Failure = { code?: string; message: string }
// PGlite har en anslutning. Sidorna läser parallellt, så transaktionerna köas.
let queue: Promise<unknown> = Promise.resolve()
function serialized<R>(work: () => Promise<R>): Promise<R> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}
const rpc = (name: string, args: Record<string, unknown>) => serialized(() => callRpc(name, args))
async function callRpc(name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args)
  const values = keys.map(key => args[key] !== null && typeof args[key] === 'object' ? JSON.stringify(args[key]) : args[key])
  const casts: Record<string, string> = { p_grid_area: 'text', p_environment: 'text', p_day: 'date', p_urgent: 'boolean', p_refresh: 'boolean', p_case: 'jsonb', p_change: 'jsonb', p_source: 'jsonb', p_expected_revision: 'integer', p_decision: 'text', p_note: 'text', p_point_reference: 'text',
    p_title: 'text', p_description: 'text', p_due_at: 'timestamptz' }
  await io.db.exec('begin; set local role service_role')
  try {
    const rows = (await io.db.query<{ result: unknown }>(
      `select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}::${casts[key] ?? 'uuid'}`).join(', ')}) as result`, values)).rows
    await io.db.exec('commit')
    return { data: rows[0].result, error: null }
  } catch (error) {
    await io.db.exec('rollback')
    const { code, message } = error as Failure
    io.failure = `${name}: ${message}`
    return { data: null, error: { code, message } }
  }
}
/** Läsning som den inloggade användaren, med radskyddet på. */
function from(table: string) {
  const where: string[] = [], values: unknown[] = []
  let columns = '*'
  const path = (expression: string) => {
    const [first, ...rest] = expression.split(/(->>|->)/)
    return first + rest.map((part, i) => i % 2 ? `'${part}'` : part).join('')
  }
  const query = {
    select: (list: string) => { columns = list.split(',').map(c => c.includes(':') ? `${path(c.split(':')[1])} as ${c.split(':')[0]}` : c).join(','); return query },
    eq: (column: string, value: unknown) => { values.push(value); where.push(`${column}::text = $${values.length}`); return query },
    order: () => query, limit: () => query,
    then: (resolve: (value: unknown) => void) => serialized(async () => {
      await io.db.exec('begin; set local role authenticated; set local row_security = on')
      try {
        await io.db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: io.session.userId })])
        resolve({ data: (await io.db.query(`select ${columns} from public.${table} where ${where.join(' and ')}`, values)).rows, error: null })
      } catch (error) { resolve({ data: null, error }) } finally { await io.db.exec('rollback') }
    }),
  }
  return query
}

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`) },
  notFound: () => { throw new Error('not-found') },
  usePathname: () => '/admin/ediel/last-resort',
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Record<string, unknown>) => rpc(name, args) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => io.session.companyId }))
vi.mock('@/lib/admin/guards', () => {
  const guard = async (requirement: PermissionRequirement) => {
    if (!hasPermissionRequirement(io.session.permissions, requirement)) throw new Error('Forbidden')
    return { ...io.session, isPlatformAdmin: false, roles: ['operations_agent'] }
  }
  return { requireAdminActionAccess: guard, requireAdminPageAccess: guard }
})

import {
  closeLastResortCaseAction, openLastResortCaseAction, recordLastResortChoiceAction, recordLastResortStepAction,
  registerLastResortAreaSourceAction, reviewLastResortAreaSourceAction, reviewLastResortCaseAction,
} from '@/app/admin/ediel/last-resort/actions'
import CasePage from '@/app/admin/ediel/last-resort/[caseId]/page'
import AreasPage from '@/app/admin/ediel/last-resort/areas/page'
import ListPage from '@/app/admin/ediel/last-resort/page'
import { LAST_RESORT_RULE_EDITION, type LastResortState } from '@/lib/ediel/lastResort/caseModel'
import { recordSupplyReception } from '@/lib/ediel/lastResort/noticeTask'
import { stockholmDayEndUtc } from '@/lib/time/stockholm'
import { applyForwardMigration } from './helpers/forwardMigration'
import { clientA as noticeReceiver, noticeWire } from './helpers/supplyReceptionStack'

const as = (userId: string, companyId = A, permissions = WRITE) => { io.session = { userId, companyId, permissions } }
const at = (day: string, time = 'T12:00:00+02:00') => vi.setSystemTime(new Date(`${day}${time}`))
async function submit(action: (form: FormData) => Promise<void>, fields: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  const thrown = await action(form).then(() => null, (error: Error) => error.message)
  const url = new URL(String(thrown).replace(/^redirect:/, ''), 'https://ops.example.test')
  if (!String(thrown).startsWith('redirect:')) throw new Error(`ingen omdirigering: ${thrown}`)
  // Ett okänt fel ska synas i provet, inte döljas bakom det allmänna felmeddelandet.
  if (url.searchParams.get('error') === 'last_resort_failed') throw new Error(`oväntat fel: ${io.failure}`)
  return { path: url.pathname, ok: url.searchParams.get('ok'), error: url.searchParams.get('error'), caseId: url.pathname.split('/')[4] }
}
const all = async <T>(sql: string, values: unknown[] = []) => (await io.db.query<T>(sql, values)).rows
type CaseRow = { id: string; status: string; priority: string; assigned_to: string; closed_at: string | null; customer_contract_id: string | null; state: LastResortState & { revision: number } }
const stored = async (caseId: string) => (await all<CaseRow>(`select id,status,priority,assigned_to,closed_at,customer_contract_id,metadata->'lastResort' as state from public.customer_cases where id=$1`, [caseId]))[0]
type TaskRow = { task_type: string; status: string; assigned_to: string; due: string; priority: string; draft: string | null; description: string }
const tasks = (caseId: string) => all<TaskRow>(`select task_type,status,assigned_to,priority,description,metadata->>'draft' as draft,
  to_char(due_at at time zone 'Europe/Stockholm','YYYY-MM-DD HH24:MI') as due from public.customer_operation_tasks where metadata->>'lastResortCaseId'=$1 order by task_type`, [caseId])
const events = (caseId: string) => all<{ event_type: string; created_by: string; payload: { state: LastResortState; sources: { id: string; areaVersion: string }[] } }>(
  `select event_type,created_by,payload from public.customer_case_events where customer_case_id=$1 order by (payload->'state'->>'revision')::int`, [caseId])

// SV.08, NY.51: startdatumet i originalet avgör, inte mottagningsdagen. Junimeddelandet tas emot den 1 juli.
const wire = { [messageA]: noticeWire({ ...noticeReceiver, ediel:'11111' }, { subtype: 'A', document: '202707010800', start: '202707010000', point:ref.pointA })
    .replaceAll('61001','33333').replace('Z05:TES','Z05:ABC'),
  [juneMessage]: noticeWire(noticeReceiver, { subtype: 'A', document: '202706301000', start: '202706300000' }) }
const quoted = (messageId: string) => `'${wire[messageId].replaceAll("'", "''")}'`

const link = (patch: Record<string, string> = {}) => ({ kind: 'area_link', point_reference: ref.pointA, grid_area_code: 'ABC', area_code: 'RAM-1', area_version: 'v2',
  grid_owner_id: gridA, valid_from: '2027-07-01', open_ended: 'yes', source_reference: 'https://nat.example.test/karta', publisher: 'Nätbolaget AB', ...patch })
const publication = (patch: Record<string, string> = {}) => ({ kind: 'publication', supplier_name: 'Elbolaget A', supplier_org_number: '556016-0680', supplier_ediel_id: '11111',
  area_code: 'RAM-1', area_version: 'v2', grid_owner_id: gridA, valid_from: '2027-07-01', valid_until: '2028-07-01', published_on: '2027-06-28', retrieved_on: '2027-06-30',
  source_reference: 'https://nat.example.test/sistahand', publisher: 'Nätbolaget AB', ...patch })
/** Registrerar som handläggare och granskar som en annan person. */
async function evidence(fields: Record<string, string>) {
  as(handlerA)
  expect(await submit(registerLastResortAreaSourceAction, fields)).toMatchObject({ error: null, ok: 'source_created' })
  const [{ source }] = await all<{ source: string }>(`select id as source from public.last_resort_area_sources where reviewed_at is null and withdrawn_at is null`)
  as(reviewerA)
  expect(await submit(reviewLastResortAreaSourceAction, { source_id: source, decision: 'approve', note: 'Kontrollerad mot nätbolagets webbplats' })).toMatchObject({ error: null, ok: 'source_reviewed' })
  as(handlerA)
  return source
}
const request = (patch: Record<string, string> = {}) => ({ event: 'request', grid_agreement_reference:'Nätavtal A', day: '2027-07-01', point_reference: ref.pointA, basis_source: 'email', basis_reference: 'mejl 17',
  forecast_kwh: '99999', forecast_source: 'Nätägarens uppgift', forecast_reference: 'prognos 4', compensation_reference: 'Avtalsvillkor 2027', responsible_user_id: reviewerA, due_on: '2027-07-05', ...patch })
const takeover = (patch: Record<string, string> = {}) => ({ ...request({ event: 'takeover_26', notifying_grid_owner_id: gridA, basis_source: 'letter', basis_reference: 'anmälan 3' }), ...patch })
const revision = async (caseId: string) => String((await stored(caseId)).state.revision)
const target = async (caseId: string) => ({ case_id: caseId, revision: await revision(caseId) })

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  at('2027-07-02')
  io.db = await createFullCanonicalDatabase()
  await applyForwardMigration(io.db, '20261223100000_last_resort_supply_cases')
  const before = await all(`select oid::text, proname, proacl::text from pg_proc where proname like 'gridex_last_resort_%' order by oid`)
  await applyForwardMigration(io.db, '20261223110000_last_resort_due_day_end')
  // Den senare migreringen ersätter funktionerna utan att röra signaturer eller körrättigheter.
  expect(await all(`select oid::text, proname, proacl::text from pg_proc where proname like 'gridex_last_resort_%' order by oid`)).toEqual(before)
  await applyForwardMigration(io.db, '20261227000000_ediel_supply_reception')
  await applyForwardMigration(io.db, '20270110130000_last_resort_takeover')
  // Rollen prövas med den riktiga 5.1-migreringen i ett separat integrationsprov.
  await applyForwardMigration(io.db, '20270110140000_last_resort_request')
  await applyForwardMigration(io.db, '20270110164000_preserve_offer_choice')
  await applyForwardMigration(io.db, '20270120520000_last_resort_area_hold')
  // Ett rollbeslut per bolag, miljö och nätområde till den sista juni.
  await io.db.exec(`
    CREATE OR REPLACE FUNCTION public.gridex_last_resort_lookup_v1(p_company_id uuid,p_environment text,p_grid_area text,
      p_day date,p_dso_ediel_id text,p_supplier_ediel_id text) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
      SELECT jsonb_build_object('companyId',$1,'environment',$2,'gridArea',$3,'day',$4,'decision','own',
        'enabled',$1='${A}' AND $3='ABC' AND $4>='2027-07-01' AND $4<'2028-07-01' AND $5='33333' AND (($2='production' AND $6='11111') OR ($2='test' AND $6='99999')))
    $$;
    REVOKE ALL ON FUNCTION public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text) FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text) TO service_role;
  `)
  // Regelutgåvans rader ingår inte i schemaexporten. Svarstiden läses därifrån.
  await io.db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
  await io.db.exec('alter role service_role with bypassrls')
  // Migreringsdata som inte ingår i schemaexporten: tabellerna vars ändringar bokförs.
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture')`)
  await seedTwoTenants(io.db, { companyA: A, companyB: B, adminA: handlerA, adminB: handlerB }, WRITE)
  await io.db.exec('set session_replication_role = replica')
  for (const [user, granted] of [[reviewerA, WRITE], [readerA, READ]] as const) {
    await io.db.query(`insert into auth.users(id,email_confirmed_at) values ($1,now())`, [user])
    await io.db.query(`insert into public.user_profiles(id,full_name,user_status) values ($1,$2,'active')`, [user, `Person ${user.slice(-2)}`])
    await io.db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ($1,$2,'operations','active',true,now())`, [A, user])
    await io.db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,p.id,p.key,'allow','active',true from public.permissions p where p.key = any($3::text[])`, [user, A, granted])
  }
  await io.db.exec(`
    update public.companies set org_number='556016-0680', production_ediel_id='11111', test_ediel_id='99999', operating_environment='production' where id='${A}';
    update public.companies set org_number='556036-0793', production_ediel_id='22222', operating_environment='production' where id='${B}';
    insert into public.grid_owners(id,company_id,name,ediel_id,owner_code) values ('${gridA}','${A}','Nätbolaget AB','33333','33333'),('${otherGridA}','${A}','Grannätet AB','44444','44444'),('${gridB}','${B}','Nät B','33333','33333');
    insert into public.customers(id,company_id,customer_type,full_name) values ('${customerA}','${A}','private','Kund A'),('${newCustomer}','${A}','private','Ny kund'),('${customerB}','${B}','private','Kund B');
    -- Mätpunkten hör till kundens anläggning och bär sitt mätpunkts-id (NOT NULL i produktionen).
    insert into public.customer_sites(id,company_id,customer_id,site_name) values ('${siteA}','${A}','${customerA}','Anläggning A'),('${siteB}','${B}','${customerB}','Anläggning B');
    insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,grid_area_code,grid_owner_id,product_direction) values
      ('${pointA}','${A}','${customerA}','${siteA}','${ref.pointA}','${ref.pointA}','ABC','${gridA}','consumption'),
      ('${producerA}','${A}','${customerA}','${siteA}','${ref.producerA}','${ref.producerA}','ABC','${gridA}','production'),
      ('${blankPoint}','${A}','${customerA}','${siteA}','${ref.blank}','${ref.blank}','ABC','${gridA}',null),
      ('${pointB}','${B}','${customerB}','${siteB}','${ref.pointB}','${ref.pointB}','ABC','${gridB}','consumption');
    insert into public.public_contract_offers(id,company_id,public_name,contract_type,energy_direction,is_public,published_at,valid_from,notice_months) values
      ('${offerSpot}','${A}','Rörligt','variable','consumption',true,'2027-06-01T10:00:00Z','2027-06-01',null),
      ('${offerFixed}','${A}','Fast 1 år','fixed','consumption',true,'2027-06-01T10:00:00Z','2027-06-01',null);
    insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,contract_number,status,contract_type,public_contract_offer_id) values ('${contractA}','${A}','${customerA}','${pointA}','A-1','signed','variable','${offerSpot}');
    insert into public.ediel_messages(id,company_id,direction,message_family,message_code,customer_id,metering_point_id,message_received_at,raw_payload) values
      ('${messageA}','${A}','inbound','PRODAT','Z04','${customerA}','${pointA}','2027-07-01T08:00:00Z',${quoted(messageA)}),('${juneMessage}','${A}','inbound','PRODAT','Z04',null,null,'2027-07-01T08:00:00Z',${quoted(juneMessage)});
    update public.ediel_messages set environment='production',sender_ediel_id='33333',receiver_ediel_id='11111' where id='${messageA}';
    set session_replication_role = origin;`)
}, 300_000)
afterAll(async () => { vi.useRealTimers(); await io.db?.close() })

beforeEach(async () => {
  as(handlerA)
  at('2027-07-02')
  await io.db.exec(`set session_replication_role = replica;
    delete from public.customer_operation_tasks; delete from public.customer_case_events; delete from public.customer_cases; delete from public.last_resort_area_sources;
    set session_replication_role = origin;`)
})
const T = 30_000

describe('B05 och J06: övertagande med balansdag, information och avtalsuppmaning', () => {
  it.each([['26', '100001'], ['27', ''], ['26', '99999']])('sparar anmälan enligt 11 kap. %s § vid prognosen "%s" och ger ansvarig två tidsatta uppgifter', async (section, kwh) => {
    const area = await evidence(link())
    const published = await evidence(publication())
    const unknown: Record<string, string> = kwh ? {} : { forecast_source: '', forecast_reference: '' }
    const { caseId, ok } = await submit(openLastResortCaseAction, takeover({ event: `takeover_${section}`, forecast_kwh: kwh, ...unknown }))
    expect(ok).toBe('created')
    const row = await stored(caseId)
    expect(row).toMatchObject({ status: 'action_required', assigned_to: reviewerA, state: {
      kind: 'takeover', section: Number(section), day: '2027-07-01', direction: 'withdrawal', notifyingGridOwnerId: gridA,
      basis: { source: 'letter', reference: 'anmälan 3' }, dueOn: '2027-07-05',
      review: { effect: 'takeover', linkSourceId: area, publicationSourceId: published, edition: { id: LAST_RESORT_RULE_EDITION.id },
        decision: { status: 'takeover_review', balanceFrom: '2027-07-01', inform: 'user', urgency: 'as_soon_as_possible', marketMessage: null, supplier: { operator: gridA, ediel: '11111' } } } } })
    expect(await tasks(caseId)).toMatchObject([
      { task_type: 'last_resort_information', status: 'open', assigned_to: reviewerA, due: '2027-07-05 23:59' },
      { task_type: 'last_resort_takeover', status: 'open', assigned_to: reviewerA, due: '2027-07-05 23:59' }])
  }, T)

  it('sparar måldagens slut i svensk tid och avvisar en tid på en annan dag', async () => {
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    const end = stockholmDayEndUtc('2027-07-05').toISOString()
    const [saved] = await all<{ task: Date; action: Date }>(`select t.due_at as task, c.next_action_due_at as action from public.customer_cases c
      join public.customer_operation_tasks t on t.metadata->>'lastResortCaseId' = c.id::text where c.id=$1`, [caseId])
    expect([saved.task.toISOString(), saved.action.toISOString()]).toEqual([end, end])
    const { revision: current, ...state } = (await stored(caseId)).state
    const change = (tasks: unknown[], nextActionDueAt: string) => rpc('gridex_last_resort_update_case_v1', { p_company_id: A, p_actor_user_id: handlerA, p_case_id: caseId,
      p_expected_revision: current, p_change: { state, tasks, event: 'last_resort_reviewed', message: 'x', nextActionDueAt } })
    const other = '2027-07-05T22:00:00.000Z' // 6 juli svensk tid
    const task = { type: 'last_resort_urgent_review', title: 't', dueOn: '2027-07-05' }
    expect((await change([], other)).error?.message).toContain('last_resort_state_invalid')
    expect((await change([{ ...task, dueAt: other }], end)).error?.message).toContain('last_resort_tasks_invalid')
    expect((await change([{ ...task, dueAt: end }], end)).error).toBeNull()
  }, T)

  it('kräver villkor enligt 11 kap. 30 § och en sista dag, följer upp uppmaningen och avslutar först när allt är registrerat', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    const information = { step: 'information', on: '2027-07-02', reference: 'brev 9', channel: 'Brev', terms_offer_id: offerSpot, notice_days: '14', price_fixed: 'no', contract_by: '2027-07-20' }
    for (const [patch, error] of [
      [{ notice_days: '15' }, 'last_resort_terms_notice_too_long'], [{ price_fixed: 'yes' }, 'last_resort_terms_fixed_price'],
      [{ terms_offer_id: offerFixed }, 'last_resort_terms_fixed_price'], [{ terms_offer_id: id(1) }, 'last_resort_terms_not_marketed'],
      [{ contract_by: '' }, 'last_resort_contract_deadline_invalid'], [{ contract_by: '2027-07-02' }, 'last_resort_contract_deadline_invalid'],
      [{ on: '2027-07-03' }, 'last_resort_step_day_invalid']] as [Record<string, string>, string][]) {
      expect(await submit(recordLastResortStepAction, { ...await target(caseId), ...information, ...patch })).toMatchObject({ error, caseId })
    }
    expect((await stored(caseId)).state).toMatchObject({ steps: {}, revision: 1 })
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'takeover_completed', note: 'klar' })).toMatchObject({ error: 'last_resort_close_not_allowed' })

    expect(await submit(recordLastResortStepAction, { ...await target(caseId), step: 'takeover', brp_reference: 'Besked till balansansvarig', on: '2027-07-02', reference: 'balanskvitto 1' })).toMatchObject({ ok: 'step' })
    expect(await submit(recordLastResortStepAction, { ...await target(caseId), ...information })).toMatchObject({ ok: 'step' })
    expect(await tasks(caseId)).toMatchObject([
      { task_type: 'last_resort_contract_followup', status: 'open', due: '2027-07-20 23:59', assigned_to: reviewerA },
      { task_type: 'last_resort_information', status: 'done' }, { task_type: 'last_resort_takeover', status: 'done' }])
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'takeover_completed', note: 'klar' })).toMatchObject({ error: 'last_resort_close_not_allowed' })
    at('2027-07-21')
    expect(await submit(recordLastResortStepAction, { ...await target(caseId), step: 'contractFollowUp', on: '2027-07-21', result: 'remains_on_terms', reference: 'samtal' })).toMatchObject({ ok: 'step' })
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'takeover_completed', note: 'klar' })).toMatchObject({ ok: 'closed' })
    expect(await stored(caseId)).toMatchObject({ status: 'resolved', state: { close: { outcome: 'takeover_completed' }, steps: { information: { contractBy: '2027-07-20', noticeDays: 14, priceFixedForPeriod: false } } } })
    expect((await tasks(caseId)).every(task => task.status === 'done')).toBe(true)
    expect((await events(caseId)).map(event => event.event_type)).toEqual(['last_resort_opened', 'last_resort_step', 'last_resort_step', 'last_resort_step', 'last_resort_closed'])
    expect(await submit(reviewLastResortCaseAction, { ...await target(caseId), responsible_user_id: reviewerA, due_on: '2027-07-22', notifying_grid_owner_id: gridA })).toMatchObject({ error: 'last_resort_case_closed' })
  }, T)

  it('gör kundinformationen till ett utkast för en person och skickar ingenting', async () => {
    const outbound = () => all(`select (select count(*) from public.customer_operation_jobs) jobs, (select count(*) from public.ediel_messages) messages,
      (select count(*) from public.outbound_requests) requests, (select count(*) from public.event_outbox) outbox, (select count(*) from public.communication_log_events) log`)
    const before = await outbound()
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    const draft = (await tasks(caseId)).find(task => task.task_type === 'last_resort_information')?.draft
    expect(draft).toContain('från och med den 2027-07-01')
    expect(draft).toContain('senast den [FYLL I sista dag], ett nytt leveransavtal med en valfri elleverantör')
    expect(draft).toContain('fritt välja ett avtal ur det utbud')
    const page = renderToStaticMarkup(await CasePage({ params: Promise.resolve({ caseId }), searchParams: Promise.resolve({}) }))
    expect(page).toContain('Utkast till information')
    expect(page).toContain('Systemet skickar inte utkastet')
    expect(await outbound()).toEqual(before)
  }, T)
})

describe('J07, PROV.A25 och R24: begäran, mängdvillkoret och valet', () => {
  it('NY.50 en publicering utan aktiv roll ger en uppgift', async () => {
    at('2028-07-01')
    await evidence(link()); await evidence(publication({ valid_until:'2029-01-01' }))
    const { caseId } = await submit(openLastResortCaseAction, request({ day:'2028-07-01', due_on:'2028-07-01' }))
    expect((await stored(caseId)).state.review).toMatchObject({ effect:'urgent', reasons:['request_role_inactive'] })
    expect(await tasks(caseId)).toMatchObject([{ task_type:'last_resort_urgent_review' }])
  }, T)

  it('NY.50 saknat nätavtal ger utredning och aldrig avslag', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request({ grid_agreement_reference:'' }))
    expect((await stored(caseId)).state.review).toMatchObject({ effect:'urgent', reasons:['grid_agreement_missing'] })
  }, T)

  it.each(['advance','security'])('NY.50 betalningsvillkor %s ändrar varken skyldigheten eller utbudet', async condition => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request({ credit_condition:condition }))
    expect((await stored(caseId)).state).toMatchObject({ creditCondition:condition, review:{ effect:'deliver_on_request' } })
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome:'declined_no_duty', note:'Kreditprövning' }))
      .toMatchObject({ error:'last_resort_close_not_allowed' })
    expect(await submit(recordLastResortChoiceAction, { ...await target(caseId), offer_id:offerFixed, selected_on:'2027-07-02', reference:'Beslut' }))
      .toMatchObject({ ok:'choice' })
    const choice = (await stored(caseId)).state.choice
    expect(choice?.offeredIds?.slice().sort()).toEqual([offerFixed,offerSpot].sort())
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome:'contract_started', contract_id:contractA, note:'Fel avtal' }))
      .toMatchObject({ error:'last_resort_contract_offer_mismatch' })
  }, T)

  it.each([offerSpot, offerFixed])('NY.50 avslutar med sparat val när erbjudande %s har arkiverats tio dagar senare', async archived => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request())
    expect(await submit(recordLastResortChoiceAction, { ...await target(caseId), offer_id:offerSpot, selected_on:'2027-07-02', reference:'Beslut' }))
      .toMatchObject({ ok:'choice' })
    const original = (await stored(caseId)).state.choice
    expect(original?.offeredIds?.slice().sort()).toEqual([offerFixed,offerSpot].sort())
    at('2027-07-12')
    const setOffer = async (active:boolean) => {
      await io.db.exec('set session_replication_role = replica')
      try {
        await io.db.query("update public.public_contract_offers set is_public=$3, archived_at=case when $3 then null else timestamptz '2027-07-12T08:00:00Z' end where company_id=$1 and id=$2", [A, archived, active])
      } finally { await io.db.exec('set session_replication_role = origin') }
    }
    await setOffer(false)
    try {
      expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome:'contract_started', contract_id:contractA, note:'Avtal A-1' }))
        .toMatchObject({ ok:'closed' })
      expect(await stored(caseId)).toMatchObject({ status:'resolved',customer_contract_id:contractA,state:{choice:original,
        review:{decision:{agreementChoice:{status:'matched',catalogueReference:offerSpot,choiceReference:'Beslut'}}}} })
    } finally {
      await setOffer(true)
    }
  }, T)

  it('sparar beslutet med prognos, område, betalning och kundval och avslutar med kundens avtal', async () => {
    const area = await evidence(link()); const published = await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request())
    expect((await stored(caseId)).state).toMatchObject({ forecast: { kwh: '99999', source: 'Nätägarens uppgift', reference: 'prognos 4' }, compensationReference: 'Avtalsvillkor 2027',
      review: { effect: 'deliver_on_request', linkSourceId: area, publicationSourceId: published, decision: { rule: 'J07', status: 'request_conditions_met', agreementChoice: { status: 'awaiting_choice' } } } })
    expect(await tasks(caseId)).toMatchObject([{ task_type: 'last_resort_request', status: 'open' }])
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'contract_started', contract_id: contractA, note: 'x' })).toMatchObject({ error: 'last_resort_close_not_allowed' })
    for (const [patch, error] of [[{ offer_id: id(1) }, 'last_resort_choice_not_marketed'], [{ selected_on: '2027-06-30' }, 'last_resort_choice_day_invalid'], [{ selected_on: '2027-07-03' }, 'last_resort_choice_day_invalid']] as [Record<string, string>, string][]) {
      expect(await submit(recordLastResortChoiceAction, { ...await target(caseId), offer_id: offerSpot, selected_on: '2027-07-02', reference: 'val 1', ...patch })).toMatchObject({ error })
    }
    expect(await submit(recordLastResortChoiceAction, { ...await target(caseId), offer_id: offerSpot, selected_on: '2027-07-02', reference: 'val 1' })).toMatchObject({ ok: 'choice' })
    expect((await stored(caseId)).state.review.decision).toMatchObject({ agreementChoice: { status: 'matched', catalogueReference: offerSpot, choiceReference: 'val 1' } })
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'contract_started', contract_id: id(2), note: 'x' })).toMatchObject({ error: 'last_resort_contract_not_in_case' })
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'contract_started', contract_id: contractA, note: 'Avtal A-1' })).toMatchObject({ ok: 'closed' })
    expect(await stored(caseId)).toMatchObject({ status: 'resolved', customer_contract_id: contractA })
  }, T)

  it.each([['99999,999', 'deliver_on_request', 'request_conditions_met'], ['100000', 'no_duty', 'outside_request_threshold'], ['100001', 'no_duty', 'outside_request_threshold']])(
    'begäran vid %s kWh ger %s, och övertagandet prövas separat', async (kwh, effect, status) => {
      await evidence(link()); await evidence(publication())
      const asked = await submit(openLastResortCaseAction, request({ forecast_kwh: kwh }))
      expect((await stored(asked.caseId)).state.review).toMatchObject({ effect, decision: { status } })
      const notified = await submit(openLastResortCaseAction, takeover({ forecast_kwh: kwh }))
      expect(notified.caseId).not.toBe(asked.caseId)
      expect((await stored(notified.caseId)).state.review).toMatchObject({ effect: 'takeover', decision: { status: 'takeover_review', balanceFrom: '2027-07-01',
        choiceQuantityMet: effect === 'deliver_on_request', agreementChoice: { status: effect === 'deliver_on_request' ? 'awaiting_choice' : 'outside_choice_threshold' } } })
      if (effect === 'no_duty') {
        expect(await submit(closeLastResortCaseAction, { ...await target(asked.caseId), outcome: 'declined_no_duty', note: 'Svar lämnat' })).toMatchObject({ ok: 'closed' })
      }
    }, T)

  it('låter databasen avvisa ett utfall som strider mot prognosen', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request({ forecast_kwh: '100000' }))
    const { state } = await stored(caseId)
    const { revision: current, ...rest } = state
    const forged = { ...rest, review: { ...rest.review, effect: 'deliver_on_request', decision: { ...rest.review.decision, status: 'request_conditions_met' } } }
    const result = await rpc('gridex_last_resort_update_case_v1', { p_company_id: A, p_actor_user_id: handlerA, p_case_id: caseId, p_expected_revision: current,
      p_change: { state: forged, tasks: [], event: 'last_resort_reviewed', message: 'x' } })
    expect(result.error?.message).toContain('last_resort_outcome_invalid')
  }, T)

  it('håller en begäran utan prognos eller betalningsunderlag och prövar den när underlaget kommer', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, request({ forecast_kwh: '', forecast_source: '', forecast_reference: '', compensation_reference: '' }))
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['forecast_missing', 'compensation_missing'], decision: { supplier: null } })
    for (const forecast_kwh of ['100.000', '1e5', '-1']) {
      expect(await submit(reviewLastResortCaseAction, { ...await target(caseId), forecast_kwh, forecast_source: 'k', forecast_reference: 'r', responsible_user_id: reviewerA, due_on: '2027-07-05' })).toMatchObject({ error: 'last_resort_forecast_invalid' })
    }
    expect(await submit(reviewLastResortCaseAction, { ...await target(caseId), forecast_kwh: '4200,5', forecast_source: 'Nätägaren', forecast_reference: 'p1', compensation_reference: 'villkor', responsible_user_id: reviewerA, due_on: '2027-07-06' })).toMatchObject({ ok: 'reviewed' })
    expect((await stored(caseId)).state).toMatchObject({ forecast: { kwh: '4200.5' }, review: { effect: 'deliver_on_request', reasons: [] } })
    expect(await tasks(caseId)).toMatchObject([{ task_type: 'last_resort_request', status: 'open', due: '2027-07-06 23:59' }, { task_type: 'last_resort_urgent_review', status: 'done' }])
  }, T)
})

describe('G19 och R23: skyndsam prövning som uppgift och ny prövning mot periodens koppling', () => {
  it('ger ansvarig en uppgift utan leverantör och prövar igen mot kopplingen som gällde händelsedagen', async () => {
    const { caseId, ok } = await submit(openLastResortCaseAction, takeover())
    expect(ok).toBe('created')
    expect(await stored(caseId)).toMatchObject({ status: 'action_required', priority: 'urgent', state: { review: { effect: 'urgent', reasons: ['area_link_missing'], decision: { status: 'urgent_review', supplier: null, marketMessage: null } } } })
    expect(await tasks(caseId)).toMatchObject([{ task_type: 'last_resort_urgent_review', status: 'open', priority: 'critical', assigned_to: reviewerA }])

    // Augusti gäller ett annat område med en annan leverantör. Juli avgör.
    at('2027-08-10')
    await evidence(link({ valid_from: '2027-08-01', area_code: 'RAM-2', area_version: 'v3' }))
    await evidence(publication({ valid_from: '2027-08-01', area_code: 'RAM-2', area_version: 'v3', supplier_name: 'Annat', supplier_org_number: '556036-0793', supplier_ediel_id: '22222' }))
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['area_link_missing'] })
    const july = await evidence({ ...link(), open_ended: '', valid_until: '2027-08-01' })
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['publication_missing'] })
    const published = await evidence(publication({ valid_until: '2027-08-01' }))
    const row = await stored(caseId)
    expect(row).toMatchObject({ status: 'action_required', priority: 'high', state: { review: { effect: 'takeover', reviewedOn: '2027-08-10', linkSourceId: july, publicationSourceId: published, decision: { balanceFrom: '2027-07-01' } } } })
    expect((await tasks(caseId)).map(task => [task.task_type, task.status])).toEqual([['last_resort_information', 'open'], ['last_resort_takeover', 'open'], ['last_resort_urgent_review', 'done']])
    const history = await events(caseId)
    expect(history.at(-1)?.payload.sources.map(source => [source.id, source.areaVersion])).toEqual([[july, 'v2'], [published, 'v2']])
    expect(history[0].payload.state.review.effect).toBe('urgent')
  }, T)

  it('behåller händelsens nätområde och kund när anläggningen ändras senare, men tar med en rättelse', async () => {
    const point = (grid: string, customer = customerA) => io.db.exec(`set session_replication_role = replica;
      update public.metering_points set grid_area_code='${grid}', customer_id='${customer}' where id='${pointA}'; set session_replication_role = origin;`)
    const again = async (caseId: string) => submit(reviewLastResortCaseAction, { ...await target(caseId), forecast_kwh: '99999', forecast_source: 'k', forecast_reference: 'r', notifying_grid_owner_id: gridA, responsible_user_id: reviewerA, due_on: '2027-07-05' })
    try {
      await point('FEL')
      await evidence(link()); await evidence(publication())
      const { caseId } = await submit(openLastResortCaseAction, takeover())
      expect((await stored(caseId)).state).toMatchObject({ gridAreaCode: 'FEL', review: { effect: 'urgent', reasons: ['grid_area_mismatch'] } })
      await point('ABC')
      expect(await again(caseId)).toMatchObject({ ok: 'reviewed' })
      expect((await stored(caseId)).state).toMatchObject({ gridAreaCode: 'ABC', review: { effect: 'takeover' } })
      await point('NYT', newCustomer)
      expect(await again(caseId)).toMatchObject({ ok: 'reviewed' })
      expect((await stored(caseId)).state).toMatchObject({ gridAreaCode: 'ABC', review: { effect: 'takeover', decision: { party: customerA } } })
    } finally { await point('ABC') }
  }, T)

  it('går tillbaka till skyndsam prövning när en använd uppgift återtas', async () => {
    await evidence(link()); const published = await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    as(reviewerA)
    expect(await submit(reviewLastResortAreaSourceAction, { source_id: published, decision: 'withdraw', note: 'Fel område' })).toMatchObject({ ok: 'source_reviewed' })
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['publication_missing'], publicationSourceId: null })
    expect((await tasks(caseId)).map(task => [task.task_type, task.status])).toEqual([['last_resort_information', 'cancelled'], ['last_resort_takeover', 'cancelled'], ['last_resort_urgent_review', 'open']])
  }, T)

  it('väljer aldrig mellan motstridiga publiceringar, också när den ena är ogranskad', async () => {
    await evidence(link()); await evidence(publication())
    expect(await submit(registerLastResortAreaSourceAction, publication({ supplier_name: 'Annat', supplier_org_number: '556036-0793', supplier_ediel_id: '22222' }))).toMatchObject({ ok: 'source_created' })
    const { caseId } = await submit(openLastResortCaseAction, request())
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['publication_ambiguous'], decision: { supplier: null } })
  }, T)

  it('ger ett enda ärende, en uppgift och en händelse vid dubbel inskickning och samtidiga anrop', async () => {
    const [first, twin] = await Promise.all([submit(openLastResortCaseAction, takeover()), submit(openLastResortCaseAction, takeover())])
    expect([first.ok, twin.ok].sort()).toEqual(['created', 'existing'])
    expect(twin.caseId).toBe(first.caseId)
    const second = await submit(openLastResortCaseAction, takeover({ forecast_kwh: '5' }))
    expect(second).toMatchObject({ ok: 'existing', caseId: first.caseId })
    expect(await all(`select count(*)::int n from public.customer_cases`)).toEqual([{ n: 1 }])
    expect(await tasks(first.caseId)).toHaveLength(1)
    expect(await events(first.caseId)).toHaveLength(1)
    // Ett återtaget ärende hindrar inte en ny registrering.
    expect(await submit(closeLastResortCaseAction, { ...await target(first.caseId), outcome: 'withdrawn', note: 'Fel anläggning' })).toMatchObject({ ok: 'closed' })
    expect(await stored(first.caseId)).toMatchObject({ status: 'cancelled' })
    expect(await submit(openLastResortCaseAction, takeover())).toMatchObject({ ok: 'created' })
  }, T)

  it('registrerar ett steg en gång när formuläret skickas två gånger', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    const form = { ...await target(caseId), step: 'takeover', brp_reference: 'Besked till balansansvarig', on: '2027-07-02', reference: 'kvitto' }
    expect(await submit(recordLastResortStepAction, form)).toMatchObject({ ok: 'step' })
    expect(await submit(recordLastResortStepAction, form)).toMatchObject({ error: 'last_resort_revision_conflict' })
    expect((await events(caseId)).filter(event => event.event_type === 'last_resort_step')).toHaveLength(1)
  }, T)
})

describe('R11: övertagande av inmatning', () => {
  it('informerar producenten utan mängdvillkor, avtalsuppmaning eller vald PRODAT-kod', async () => {
    await evidence(link({ point_reference: ref.producerA })); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover({ event: 'takeover_27', point_reference: ref.producerA, forecast_kwh: '', forecast_source: '', forecast_reference: '' }))
    expect((await stored(caseId)).state).toMatchObject({ direction: 'injection', review: { effect: 'takeover', decision: { rule: 'J06', section: 27, inform: 'producer', balanceFrom: '2027-07-01', marketMessage: null, route: 'manual', choiceQuantityMet: null, agreementChoice: null } } })
    const [information, transfer] = await tasks(caseId)
    expect(information).toMatchObject({ task_type: 'last_resort_information', status: 'open', due: '2027-07-05 23:59', assigned_to: reviewerA })
    expect(information.draft).toContain('mottagandet av el i din inmatningspunkt')
    expect(information.draft).not.toContain('leveransavtal')
    expect(transfer.description).toContain('Systemet väljer ingen PRODAT-kod')
    expect(await submit(recordLastResortStepAction, { ...await target(caseId), step: 'takeover', brp_reference: 'Besked till balansansvarig', on: '2027-07-02', reference: 'k1' })).toMatchObject({ ok: 'step' })
    expect(await submit(recordLastResortStepAction, { ...await target(caseId), step: 'information', on: '2027-07-02', channel: 'Brev', reference: 'b1' })).toMatchObject({ ok: 'step' })
    expect((await tasks(caseId)).map(task => task.status)).toEqual(['done', 'done'])
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'takeover_completed', note: 'klart' })).toMatchObject({ ok: 'closed' })
  }, T)

  it('avvisar en begäran enligt 12 kap. 4 § för en inmatningspunkt och en punkt utan riktning', async () => {
    expect(await submit(openLastResortCaseAction, request({ point_reference: ref.producerA }))).toMatchObject({ error: 'last_resort_request_requires_consumption' })
    expect(await submit(openLastResortCaseAction, takeover({ point_reference: ref.blank }))).toMatchObject({ error: 'last_resort_direction_unknown' })
    expect(await all(`select count(*)::int n from public.customer_cases`)).toEqual([{ n: 0 }])
  }, T)
})

describe('J08 och Sak.S06: område, utgivare, miljö och juridisk part', () => {
  it('binder ärendet till exakt en områdesversion och sparar publicering, utgivare och datum', async () => {
    await evidence(link()); await evidence(publication({ area_version: 'v1' }))
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['area_version_mismatch'] })
    expect(await all(`select area_version, publisher, published_on::text, valid_from::text, valid_until::text, environment, reviewed_by from public.last_resort_area_sources where kind='publication'`))
      .toEqual([{ area_version: 'v1', publisher: 'Nätbolaget AB', published_on: '2027-06-28', valid_from: '2027-07-01', valid_until: '2028-07-01', environment: 'production', reviewed_by: reviewerA }])
  }, T)

  it.each([
    ['kopplingen har fel nätområde', { grid_area_code: 'XYZ' }, {}, {}, 'grid_area_mismatch'],
    ['publiceringen kom efter händelsen', {}, { published_on: '2027-07-02', retrieved_on: '2027-07-02' }, {}, 'publication_after_event'],
    ['publiceringen anger en annan systemansvarig', {}, { grid_owner_id: otherGridA }, {}, 'operator_mismatch'],
    ['anmälan kommer från en annan systemansvarig', {}, {}, { notifying_grid_owner_id: otherGridA }, 'notifier_mismatch'],
    ['en annan leverantör är publicerad', {}, { supplier_org_number: '556036-0793', supplier_ediel_id: '22222' }, {}, 'takeover_names_other_supplier'],
    ['organisationsnummer och Ediel-id pekar isär', {}, { supplier_ediel_id: '22222' }, {}, 'company_identity_conflict'],
  ])('tar inte över när %s', async (_name, linkPatch, publicationPatch, casePatch, reason) => {
    await evidence(link(linkPatch)); await evidence(publication(publicationPatch))
    const { caseId } = await submit(openLastResortCaseAction, takeover(casePatch))
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: [reason] })
    expect((await tasks(caseId)).map(task => task.task_type)).toEqual(['last_resort_urgent_review'])
  }, T)

  it('hänvisar en begäran till den publicerade leverantören när bolaget inte är leveransskyldigt', async () => {
    await evidence(link()); await evidence(publication({ supplier_name: 'Annat', supplier_org_number: '556036-0793', supplier_ediel_id: '22222' }))
    const { caseId } = await submit(openLastResortCaseAction, request())
    expect((await stored(caseId)).state.review.effect).toBe('other_supplier')
    expect(await submit(closeLastResortCaseAction, { ...await target(caseId), outcome: 'referred_other_supplier', note: 'Hänvisad' })).toMatchObject({ ok: 'closed' })
  }, T)

  it('stannar för prövning när rollen upphört även om publiceringen fortsätter', async () => {
    at('2028-07-01')
    await evidence(link()); await evidence(publication({ valid_until: '2029-01-01' }))
    const { caseId } = await submit(openLastResortCaseAction, takeover({ day: '2028-07-01', due_on: '2028-07-01' }))
    expect((await stored(caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['role_inactive'] })
    expect(await tasks(caseId)).toMatchObject([{ task_type: 'last_resort_urgent_review', status: 'open' }])
  }, T)

  it('blandar inte testuppgifter med produktion', async () => {
    await io.db.exec(`update public.grid_owners set environment='test' where id='${gridA}'; update public.companies set operating_environment='test' where id='${A}'`)
    await evidence(link()); await evidence(publication({ supplier_ediel_id: '99999' }))
    const test = await submit(openLastResortCaseAction, takeover())
    expect((await stored(test.caseId)).state).toMatchObject({ environment: 'test', review: { effect: 'takeover', decision: { environment: 'test' } } })
    await io.db.exec(`update public.grid_owners set environment='production' where id='${gridA}'; update public.companies set operating_environment='production' where id='${A}'`)
    const live = await submit(openLastResortCaseAction, takeover())
    expect(live.caseId).not.toBe(test.caseId)
    expect((await stored(live.caseId)).state).toMatchObject({ environment: 'production', review: { effect: 'urgent', reasons: ['area_link_missing'] } })
    await evidence(link()); await evidence(publication())
    expect((await stored(live.caseId)).state.review).toMatchObject({ effect: 'takeover', decision: { environment: 'live' } })
  }, T)

  it('kräver en annan person för granskning och slår ihop dubbla registreringar', async () => {
    expect(await submit(registerLastResortAreaSourceAction, link())).toMatchObject({ ok: 'source_created' })
    expect(await submit(registerLastResortAreaSourceAction, link())).toMatchObject({ ok: 'source_existing' })
    const [{ source }] = await all<{ source: string }>(`select id as source from public.last_resort_area_sources`)
    expect(await submit(reviewLastResortAreaSourceAction, { source_id: source, decision: 'approve', note: 'x' })).toMatchObject({ error: 'last_resort_separate_reviewer_required' })
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    expect((await stored(caseId)).state.review.reasons).toEqual(['area_link_unreviewed', 'publication_missing'])
    for (const patch of [{ open_ended: '' }, { valid_until: '2027-09-01' }, { publisher: '' }, { area_version: '' }] as Record<string, string>[]) {
      expect(await submit(registerLastResortAreaSourceAction, link(patch))).toMatchObject({ error: 'last_resort_source_invalid' })
    }
    for (const patch of [{ supplier_org_number: '556016-0681' }, { supplier_ediel_id: '1234' }, { published_on: '' }] as Record<string, string>[]) {
      expect(await submit(registerLastResortAreaSourceAction, publication(patch))).toMatchObject({ error: 'last_resort_source_invalid' })
    }
  }, T)
})

describe('Reglerna gäller från 2027-07-01 efter dagen i ärendet', () => {
  it('sparar ett ärende från 2027-06-30 utan utfall, leverantör eller uppgift', async () => {
    await evidence(link({ valid_from: '2027-06-01' })); await evidence(publication({ valid_from: '2027-06-01', published_on: '2027-06-01' }))
    const { caseId, ok } = await submit(openLastResortCaseAction, takeover({ day: '2027-06-30' }))
    expect(ok).toBe('created')
    expect(await stored(caseId)).toMatchObject({ status: 'closed', state: { review: { effect: 'none', reasons: ['before_effective_date'], linkSourceId: null, decision: { status: 'outside_period', supplier: null, marketMessage: null } } } })
    expect(await tasks(caseId)).toEqual([])
    expect(await submit(reviewLastResortCaseAction, { ...await target(caseId), responsible_user_id: reviewerA, due_on: '2027-07-05', notifying_grid_owner_id: gridA })).toMatchObject({ error: 'last_resort_case_closed' })
    const july = await submit(openLastResortCaseAction, takeover({ day: '2027-07-01' }))
    expect((await stored(july.caseId)).state.review.effect).toBe('takeover')
  }, T)

  it('godtar inte en händelsedag som ännu inte har inträffat', async () => {
    vi.setSystemTime(new Date('2026-12-21T12:00:00+01:00'))
    expect(await submit(openLastResortCaseAction, takeover({ due_on: '2027-07-05' }))).toMatchObject({ error: 'last_resort_day_in_future' })
    // Svensk midnatt avgör, också när UTC fortfarande visar 30 juni.
    vi.setSystemTime(new Date('2027-06-30T23:59:59+02:00'))
    expect(await submit(openLastResortCaseAction, takeover())).toMatchObject({ error: 'last_resort_day_in_future' })
    vi.setSystemTime(new Date('2027-07-01T00:00:01+02:00'))
    expect(await submit(openLastResortCaseAction, takeover())).toMatchObject({ ok: 'created' })
  }, T)

  it('låter databasen stoppa ett utfall före ikraftträdandet även om servern skulle skicka det', async () => {
    await evidence(link({ valid_from: '2027-06-01' })); await evidence(publication({ valid_from: '2027-06-01', published_on: '2027-06-01' }))
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    const { state } = await stored(caseId)
    const forged = { ...state, day: '2027-06-30', review: { ...state.review, decision: { ...state.review.decision, balanceFrom: '2027-06-30' } } }
    const result = await rpc('gridex_last_resort_open_case_v1', { p_company_id: A, p_actor_user_id: handlerA, p_case: { caseId: id(99), meteringPointId: pointA, state: forged, tasks: [] } })
    expect(result.error?.message).toContain('last_resort_before_effective_date')
  }, T)
})

describe('Bolag och behörighet', () => {
  it('nekar ett annat bolag punkt, ärende, områdesuppgift och nätägare', async () => {
    const area = await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    as(handlerB, B)
    expect(await submit(openLastResortCaseAction, { ...takeover({ notifying_grid_owner_id: gridB, responsible_user_id: handlerB }), company_id: A })).toMatchObject({ error: 'last_resort_point_not_found' })
    expect(await submit(openLastResortCaseAction, takeover({ point_reference: ref.pointB, notifying_grid_owner_id: gridA, responsible_user_id: handlerB }))).toMatchObject({ error: 'last_resort_grid_owner_not_in_company' })
    expect(await submit(openLastResortCaseAction, takeover({ point_reference: ref.pointB, notifying_grid_owner_id: gridB, responsible_user_id: reviewerA }))).toMatchObject({ error: 'last_resort_responsible_invalid' })
    expect(await submit(recordLastResortStepAction, { case_id: caseId, revision: '1', step: 'takeover', brp_reference: 'Besked till balansansvarig', on: '2027-07-02', reference: 'x' })).toMatchObject({ error: 'last_resort_case_not_found' })
    expect(await submit(reviewLastResortAreaSourceAction, { source_id: area, decision: 'withdraw', note: 'x' })).toMatchObject({ error: 'last_resort_source_not_found' })
    await expect(CasePage({ params: Promise.resolve({ caseId }), searchParams: Promise.resolve({}) })).rejects.toThrow('not-found')
    // Samma punkt i eget bolag påverkas inte av bolag A:s områdesuppgifter.
    const own = await submit(openLastResortCaseAction, takeover({ point_reference: ref.pointB, notifying_grid_owner_id: gridB, responsible_user_id: handlerB }))
    expect((await stored(own.caseId)).state.review).toMatchObject({ effect: 'urgent', reasons: ['area_link_missing'] })
    expect(renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }))).not.toContain(caseId)
    expect(renderToStaticMarkup(await AreasPage({ searchParams: Promise.resolve({}) }))).not.toContain('RAM-1')
    // Även om servern skulle ange fel bolag nekar databasen aktören.
    expect((await rpc('gridex_last_resort_read_v1', { p_company_id: A, p_actor_user_id: handlerB, p_case_id: caseId })).error?.message).toContain('last_resort_forbidden')
    expect((await stored(caseId)).state.revision).toBe(1)
  }, T)

  it('låter en läsare följa ärendet men inte ändra det', async () => {
    await evidence(link()); await evidence(publication())
    const { caseId } = await submit(openLastResortCaseAction, takeover())
    as(readerA, A, READ)
    await expect(submit(openLastResortCaseAction, takeover())).rejects.toThrow('Forbidden')
    expect((await rpc('gridex_last_resort_open_case_v1', { p_company_id: A, p_actor_user_id: readerA, p_case: {} })).error?.message).toContain('last_resort_forbidden')
    const page = renderToStaticMarkup(await CasePage({ params: Promise.resolve({ caseId }), searchParams: Promise.resolve({}) }))
    expect(page).toContain('Övertagande med informationsskyldighet')
    expect(page).toContain('RAM-1 · version v2')
    expect(page).toContain('Nätbolaget AB, publicerad 2027-06-28')
    expect(page).not.toContain('<form')
    const list = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }))
    expect(list).toContain(`/admin/ediel/last-resort/${caseId}`)
    expect(list).toContain('Sistahandsleverans: övertagande av uttag · 2027-07-01')
    expect(renderToStaticMarkup(await AreasPage({ searchParams: Promise.resolve({}) }))).toContain('granskad')
    as(handlerA)
    const form = renderToStaticMarkup(await CasePage({ params: Promise.resolve({ caseId }), searchParams: Promise.resolve({ ok: 'created' }) }))
    expect(form).toContain('Registrera genomfört övertagande')
    expect(form).toContain('Ärendet är registrerat och prövat.')
    // En ansvarig som inte får handlägga godtas inte.
    expect(await submit(openLastResortCaseAction, takeover({ responsible_user_id: readerA, day: '2027-07-02' }))).toMatchObject({ error: 'last_resort_responsible_invalid' })
  }, T)

  it('ger inga direkta skrivrättigheter och ingen körrätt utanför servern', async () => {
    const signatures = await all<{ name: string; config: string[] | null; definer: boolean; anon: boolean; authenticated: boolean; service: boolean }>(`select p.proname as name, p.proconfig as config, p.prosecdef as definer,
      has_function_privilege('anon',p.oid,'execute') as anon, has_function_privilege('authenticated',p.oid,'execute') as authenticated, has_function_privilege('service_role',p.oid,'execute') as service
      from pg_proc p where p.proname like 'gridex_last_resort_%' order by 1`)
    const combined = signatures.some(row => row.name === 'gridex_last_resort_roles_v1')
    expect(signatures).toHaveLength(combined ? 18 : 15)
    if (combined) expect(signatures.some(row => row.name === 'gridex_last_resort_agent_v1')).toBe(true)
    for (const row of signatures) expect(row).toMatchObject({ definer: true, anon: false, authenticated: false, config: ['search_path=pg_catalog, pg_temp'] })
    expect(signatures.filter(row => row.service).map(row => row.name)).toEqual(['gridex_last_resort_area_hold_v1', 'gridex_last_resort_lookup_v1', 'gridex_last_resort_notice_task_v1', 'gridex_last_resort_open_case_v1', 'gridex_last_resort_read_v1',
      'gridex_last_resort_register_source_v1', 'gridex_last_resort_review_source_v1',
      ...(combined ? ['gridex_last_resort_roles_v1', 'gridex_last_resort_set_role_v1'] : []), 'gridex_last_resort_takeover_v1', 'gridex_last_resort_update_case_v1'])
    expect(await all(`select r.rolname, p.privilege from (values ('anon'),('authenticated'),('service_role')) r(rolname), (values ('INSERT'),('UPDATE'),('DELETE')) p(privilege)
      where has_table_privilege(r.rolname,'public.last_resort_area_sources',p.privilege)`)).toEqual([])
    expect(await all(`select kind from public.platform_table_classification where table_name='last_resort_area_sources'`)).toEqual([{ kind: 'tenant' }])
  }, T)

  it('avvisar ett Ediel-meddelande som inte hör till bolaget', async () => {
    expect(await submit(openLastResortCaseAction, takeover({ basis_source: 'ediel', basis_reference: id(5) }))).toMatchObject({ error: 'last_resort_message_not_in_company' })
  }, T)
})

describe('J06: mottagen anmälan från nätet', () => {
  const notice = (messageId: string, companyId = A) => recordSupplyReception({ companyId, messageId, rawPayload: wire[messageId], receivedAt: '2027-07-01T08:00:00Z', state: 'ground_missing', answer: 'positive', refresh: true })
  const open = () => all<{ status: string; metadata: { lastResortMessageId: string } }>(`select status,metadata from public.customer_operation_tasks where task_type='last_resort_notice'`)

  it('ger en uppgift per Z04A med startdag från 2027-07-01 och stänger den när ärendet registreras', async () => {
    expect(await notice(messageA)).toMatchObject({ taskStatus: 'created', periods: ['last_resort'] })
    expect(await notice(messageA)).toMatchObject({ taskStatus: 'existing' })
    expect(await open()).toMatchObject([{ status: 'open', metadata: { lastResortMessageId: messageA } }])
    const form = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({ message: messageA }) }))
    expect(form).toContain(`value="${messageA}"`)
    const { caseId } = await submit(openLastResortCaseAction, takeover({ basis_source: 'ediel', basis_reference: messageA }))
    expect(await all(`select source_ediel_message_id from public.customer_cases where id=$1`, [caseId])).toEqual([{ source_ediel_message_id: messageA }])
    expect(await open()).toMatchObject([{ status: 'done' }])
    expect(await notice(messageA)).toMatchObject({ taskStatus: 'registered', taskId: null })
  }, T)

  it('en startdag före 2027-07-01 är ingen sistahandsleverans, och ett annat bolag får ingen uppgift', async () => {
    expect(await notice(juneMessage)).toMatchObject({ taskStatus: 'created', periods: ['transition'] })
    // Den serverversion som körs under driftsättningen får samma svar av databasen.
    expect(await all(`select public.gridex_last_resort_notice_task_v1($1,$2) r`, [A, juneMessage])).toEqual([{ r: 'not_applicable' }])
    await expect(notice(messageA, B)).rejects.toThrow('supply_reception_message_not_in_company')
    expect(await open()).toEqual([])
  }, T)
})

it('regelutgåvan låser beslutsfunktionens källkod', () => {
  const source = readFileSync('lib/ediel/rulebook/lastResort.ts')
  expect(createHash('sha256').update(source).digest('hex')).toBe(LAST_RESORT_RULE_EDITION.decisionSha256)
})
