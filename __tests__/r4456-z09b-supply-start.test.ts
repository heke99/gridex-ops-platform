// r4456: T27, T28, VS-4201, VS-4203, NY.62, G2-BRP-BORTFALL
// En Z09B som följer en ny leverans eller återställer ett bortfall skickas snarast. Ett vanligt byte ska vara anmält
// en månad i förväg. Databasen är riktig, uppgifterna är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const io = vi.hoisted(() => ({ rpc: null as null | ((name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Record<string, unknown>) => io.rpc!(name, args) } }))
import { ownSendStop } from '@/lib/ediel/outbox/ownSendStop'

let db: PGlite
const id = (n: number) => `62010000-0000-4000-8000-${String(n).padStart(12, '0')}`
const START = '2027-03-01T00:00:00+01:00', IN_TIME = '2027-01-10T08:00:00+01:00', LATE = '2027-02-10T08:00:00+01:00', NOW = '2027-02-15T12:00:00+01:00'
const point = (n: number, i: number) => `7359991000000${n}${String(i).padStart(4, '0')}`
const wire = (n: number, i: number, reason: string, start = '202703010000') => `UNA:+.? 'UNB+UNOC:3+54321:ZZ+4000${n}:ZZ+270110:0800+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOK+9'NAD+FR+54321:160:SVK'NAD+DO+4000${n}:160:SVK'LIN+1++${point(n, i)}:::9'CCI++Z13'CAV+${reason}'RFF+LI:LI1'RFF+Z05:TES'DTM+92:${start}:203'UNT+11+1'UNZ+1+I'`
const z09b = (n: number, i: number, date = '202703010000') => `UNA:+.? 'UNB+UNOC:3+4000${n}:ZZ+54321:ZZ+270120:0800+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z09+DOK+9'LIN+1++${point(n, i)}:::9'DTM+157:${date}:203'CCI++Z13'CAV+Z27'UNT+7+1'UNZ+1+I'`
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { return await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin').catch(() => undefined) } }
type Delivery = { n?: number; i?: number; start?: string; reason?: string; received?: string | null; environment?: string; sourceCompany?: number; code?: string; effective?: string; brp?: string; written?: string; sent?: string | null; area?: string; grid?: string }
/** En anläggning med leverans, Z04, ändring och en Z09B i kön. */
async function delivery({ n = 1, i = 1, start = START, reason = 'Z22', received = IN_TIME, environment = 'production', sourceCompany = n, code = 'Z04', effective = START, brp = '11111', written = '2027-01-20T09:00:00+01:00', sent: sentAt = written, area = 'TES', grid = '54321' }: Delivery = {}) {
  const k = (part: number) => id(n * 10_000 + i * 100 + part), company = id(n)
  await raw(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,grid_owner_ediel_id,grid_area_code) values ($1,$2,$3,$4,$5,$5,$6,$7)`, [k(1), company, k(8), k(9), point(n, i), grid, area])
  await raw(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,message_received_at) values ($1,$2,$3,'inbound','PRODAT',$4,$5,$6)`, [k(2), id(sourceCompany), environment, code, wire(n, i, reason), received])
  await raw(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,market_start_at,source_message_id) values ($1,$2,$3,$4,($5::timestamptz at time zone 'Etc/GMT-1')::date,$5,$6)`, [k(3), company, k(8), k(1), start, sourceCompany === n ? k(2) : null])
  await raw(`insert into gridex_brp_changes.registry_grounds(id,company_id,environment,dso_actor_id,brp_actor_id,dso_ediel_id,brp_ediel_id,grid_area_code,registry_version,source_reference,source_sha256,registry_snapshot,approved_by,approved_at,valid_from)
    values ($1,$2,'production',$1,$1,$4,$3,$5,'1','prov',repeat('a',64),'{}',$1,now(),'2027-01-01')`, [k(4), company, brp, grid, area])
  await raw(`insert into gridex_brp_changes.events(id,company_id,environment,supply_period_id,customer_id,metering_point_id,legal_actor_id,legal_sender_id,point_id,identity_agency,registry_ground_id,supply_source_message_id,supply_state_version,effective_at,
      brp_contract_reference,brp_contract_sha256,brp_contract_version,market_decision_reference,source_reference,source_sha256,source_version,approved_by,approved_at)
    values ($1,$2,'production',$3,$4,$5,$1,'4000',$6,'9',$7,$8,1,$9,'a',repeat('a',64),'1','a','prov '||$6,repeat('a',64),'1',$1,now())`, [k(5), company, k(3), k(8), k(1), point(n, i), k(4), k(2), effective])
  const sent = z09b(n, i, new Date(Date.parse(effective) + 3_600_000).toISOString().slice(0, 10).replaceAll('-', '') + '0000')
  await raw(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,created_at,message_sent_at) values ($1,$2,'production','outbound','PRODAT','Z09',$3,$4,$5)`, [k(6), company, sent, written, sentAt])
  await raw(`insert into gridex_brp_changes.origins(event_id,company_id,intent_id,outbound_request_id,actor_user_id,message_id,payload_hash,basis,intent_binding) values ($1,$2,$1,$1,$1,$3,repeat('a',64),'{}','{}')`, [k(5), company, k(6)])
  const message = { id: k(6), company_id: company, direction: 'outbound', message_family: 'PRODAT', message_code: 'Z09', raw_payload: sent, created_at: written } as unknown as Parameters<typeof ownSendStop>[0]
  return { company, point: k(1), period: k(3), source: k(2), event: k(5), message }
}
type Made = Awaited<ReturnType<typeof delivery>>
const exemption = async (d: Made, over: { company?: string; environment?: string; effective?: string; at?: string } = {}) => (await db.query<{ v: string | null }>('select gridex_brp_changes.notice_exemption_v1($1,$2,$3,$4,$5,$6,$7) v',
  [over.company ?? d.company, over.environment ?? 'production', d.point, d.period, d.source, over.effective ?? START, over.at ?? NOW])).rows[0].v
const stop = (d: Made, company = d.company) => ownSendStop({ ...d.message, company_id: company }, new Date(NOW))
const loss = (d: Made, due: string) => raw(`insert into public.ediel_brp_loss_notices(company_id,environment,metering_point_id,notified_at,source_reference,source_sha256,restore_due_at,rule_id,edition_hash,period_mode,registered_by)
  values ($1,'production',$2,$3::timestamptz-interval '20 days','prov',repeat('1',64),$3,'BRP-BORTFALL-FRIST',repeat('2',64),'aktiv',$2)`, [d.company, d.point, due])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120656201_z09b_supply_start_notice_exemption')
  // Databasens klocka: frågan från kön använder now(). Här gäller provets dag.
  await db.exec(`do $$ begin execute replace(pg_get_functiondef('public.ediel_brp_change_notice_exemption_v1(uuid,uuid)'::regprocedure), 'now()', '''${NOW}''::timestamptz'); end $$`)
  // Grunddata från en tidigare migrering som saknas i schemafångsten.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing`)
  await raw(`insert into public.companies(id,name,status) values ($1,'Bolag 1','active'),($2,'Bolag 2','active')`, [id(1), id(2)])
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  io.rpc = async (name, args) => {
    const keys = Object.keys(args)
    return { data: (await db.query<{ v: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) v`, keys.map(key => args[key]))).rows[0].v, error: null }
  }
})
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('ett vanligt byte på en leverans som redan pågår stoppas när månaden har börjat', async () => {
  const d = await delivery({ start: '2026-06-01T00:00:00+01:00' })
  expect(await exemption(d)).toBeNull(); expect(await stop(d)).toMatchObject({ kind: 'deadline', reason: expect.stringContaining('hel kalendermånad') })
})
it.each(['Z22', 'Z23'])('utan planerat byte räknas fristen från datumet i Z09B (%s): Z04 månaden före släpps, tidigare Z04 har vanlig frist', async reason => {
  const early = await delivery({ reason }); expect(await exemption(early)).toBeNull(); expect(await stop(early)).toMatchObject({ kind: 'deadline', reason: expect.stringContaining('ta ställning') })
  expect(await exemption(early, { at: '2027-01-31T12:00:00+01:00' })).toBe('z04_supply_start')
  const late = await delivery({ i: 2, reason, received: '2027-02-01T00:30:00+01:00' }); expect(await exemption(late)).toBe('late_z04_same_start'); expect(await stop(late)).toBeNull()
  // Mitt i en månad: hela månaden före räknas, även dagarna innan en månad återstår.
  const mid = await delivery({ i: 3, reason, start: day('2027-10-15'), received: '2027-09-05T08:00:00+02:00', effective: day('2027-10-15') })
  expect(await exemption(mid, { effective: day('2027-10-15'), at: '2027-09-20T12:00:00+02:00' })).toBe('z04_supply_start')
})
it('Z04 i juni med start 1 oktober stoppas den 15 september när inget byte är planerat', async () => {
  const OCTOBER = '2027-10-01T00:00:00+01:00', d = await delivery({ start: OCTOBER, received: '2027-06-10T08:00:00+02:00', effective: OCTOBER }), at = (moment: string) => exemption(d, { effective: OCTOBER, at: moment })
  expect(await at('2027-09-15T12:00:00+02:00')).toBeNull(); expect(await at('2027-08-31T12:00:00+02:00')).toBe('z04_supply_start')
  // Ett byte som redan hade skett när Z04 kom är inte planerat.
  await running({ effective: '2027-06-01T00:00:00+01:00', written: '2027-04-10T09:00:00+02:00' }); expect(await at('2027-08-31T12:00:00+02:00')).toBe('z04_supply_start'); expect(await at('2027-09-15T12:00:00+02:00')).toBeNull()
})
it('ett byte vars egen Z09B inte är sänd i tid, eller är avvisad, räknas inte när leveransen börjar samma dag som Z09B gäller', async () => {
  const OCTOBER = day('2027-10-15'), d = await delivery({ start: OCTOBER, received: AUGUST, effective: OCTOBER }), ask = () => exemption(d, { effective: OCTOBER, at: '2027-09-05T12:00:00+02:00' }), again = async () => { await db.exec('rollback to savepoint före') }
  expect(await ask()).toBeNull(); await db.exec('savepoint före')
  await running({ sent: null }); expect(await ask()).toBeNull(); await again()
  await running({ sent: AUGUST }); expect(await ask()).toBeNull(); await again()
  const rejected = await running(); await raw(`update public.ediel_messages set aperak_status='rejected' where id=$1`, [rejected.message.id]); expect(await ask()).toBeNull(); await again()
  await running(); expect(await ask()).toBe('z04_supply_start')
})
it('en mottagningspliktig leverans (Z04D) stoppas inte, fast Z04 kom i tid', async () => {
  const d = await delivery({ reason: 'Z70' }); expect(await exemption(d)).toBe('z04_supply_start'); expect(await stop(d)).toBeNull()
  // Källan har inget första år för det.
  expect(await exemption(d, { at: '2026-12-30T12:00:00+01:00' })).toBe('z04_supply_start')
})
it('sen Z04 behåller sitt eget svar från 2027', async () => {
  const d = await delivery({ received: LATE }); expect(await exemption(d)).toBe('late_z04_same_start'); expect(await stop(d)).toBeNull()
})
it('återställning efter bortfall skickas inom fristen, inte efter', async () => {
  const inside = await delivery({ start: '2026-06-01T00:00:00+01:00' }); await loss(inside, '2027-02-16T00:00:00+01:00'); expect(await exemption(inside)).toBe('brp_loss_restoration'); expect(await stop(inside)).toBeNull()
  const after = await delivery({ i: 2, start: '2026-06-01T00:00:00+01:00' }); await loss(after, '2027-02-14T00:00:00+01:00'); expect(await exemption(after)).toBeNull(); expect(await stop(after)).toMatchObject({ kind: 'deadline' })
})
it('fristen räknas från det planerade bytet, men inte för en Z04D', async () => {
  const normal = await delivery({ i: 1 }), assigned = await delivery({ i: 2, reason: 'Z70' })
  expect(await exemption(normal)).toBeNull(); expect(await stop(normal)).toMatchObject({ kind: 'deadline' }); expect(await exemption(assigned)).toBe('z04_supply_start')
  // Bytet den 1 september ger längre tid för en leverans som börjar i oktober. Bara bytet i det egna bolaget räknas, och inte ett återkallat byte.
  const late = { start: day('2027-10-15'), received: AUGUST, effective: day('2027-10-15') }, at = { effective: day('2027-10-15'), at: '2027-09-05T12:00:00+02:00' }
  const own = await delivery({ i: 3, ...late }), other = await delivery({ n: 2, ...late }), change = await running()
  expect(await exemption(own, at)).toBe('z04_supply_start'); expect(await exemption(other, at)).toBeNull()
  await raw(`insert into gridex_brp_changes.revocations(target_kind,target_id,source_reference,source_sha256,actor_user_id) values ('event',$1,'prov',repeat('a',64),$1)`, [change.event])
  expect(await exemption(own, at)).toBeNull()
})
// Handbokens eget exempel: bytet sker 1 september.
const CHANGE = '2027-09-01T00:00:00+01:00', JULY = '2027-07-31T21:30:00Z', AUGUST = '2027-07-31T22:30:00Z', IN_AUGUST = '2027-08-10T12:00:00+02:00', LAST_DAY = '2027-07-31T12:00:00+02:00'
const running = (over: Delivery = {}) => delivery({ i: 9, start: '2026-06-01T00:00:00+01:00', effective: CHANGE, written: '2027-07-10T09:00:00+02:00', ...over })
const day = (date: string) => `${date}T00:00:00+01:00`
it.each<[string, string, string, string | null, string | null]>([
  // start, Z04, datum i Z09B, svar den 10 augusti, svar den 31 juli
  ['2027-08-20', JULY, '2027-09-01', null, null], ['2027-08-20', AUGUST, '2027-09-01', 'z04_before_change', 'z04_before_change'],
  ['2027-09-01', JULY, '2027-09-01', null, 'z04_supply_start'], ['2027-09-01', AUGUST, '2027-09-01', 'z04_supply_start', 'z04_supply_start'],
  ['2027-09-15', JULY, '2027-09-15', null, 'z04_supply_start'], ['2027-09-15', AUGUST, '2027-09-15', 'z04_supply_start', 'z04_supply_start'],
  ['2027-10-01', JULY, '2027-10-01', null, 'z04_supply_start'], ['2027-10-01', AUGUST, '2027-10-01', 'z04_supply_start', 'z04_supply_start'],
])('bytet är 1 september: start %s med Z04 %s ger datum %s', async (start, received, effective, august, july) => {
  await running(); const d = await delivery({ start: day(start), received, effective: day(effective) }), at = (moment: string) => exemption(d, { effective: day(effective), at: moment })
  expect(await at(IN_AUGUST)).toBe(august); expect(await at(LAST_DAY)).toBe(july)
})
it.each(['2027-09-15', '2027-10-01'])('i kön stoppas start %s när sista dagen för bytet har passerat, fast datumet i meddelandet är i tid', async start => {
  await running(); const d = await delivery({ start: day(start), received: JULY, effective: day(start), written: '2027-07-30T09:00:00+02:00' }), now = new Date(IN_AUGUST), call = io.rpc!
  io.rpc = async (name, args) => { const { data } = await call(name, args); if (data === null) return { data, error: null }
    // Databasens klocka är låst till ett annat datum i provet. Frågan ställs här för den 10 augusti.
    return { data: (await db.query<{ v: boolean }>('select gridex_brp_changes.plan_notice_passed_v1($1,$2,$3,$4,$5,$6,$7) v', [d.company, 'production', d.point, d.period, d.source, day(start), IN_AUGUST])).rows[0].v ? 'plan_notice_passed' : data, error: null } }
  expect(await ownSendStop(d.message, now)).toMatchObject({ kind: 'deadline', reason: expect.stringContaining('ta ställning') })
})
it('leverans före bytet: bytet ska vara anmält i tid för en annan anläggning, i samma bolag och till samma balansansvariga', async () => {
  const d = await delivery({ start: day('2027-08-20'), received: AUGUST, effective: CHANGE }), ask = () => exemption(d, { effective: CHANGE, at: IN_AUGUST }), again = async () => { await db.exec('rollback to savepoint före') }
  expect(await ask()).toBeNull(); await db.exec('savepoint före')
  await running({ n: 2 }); expect(await ask()).toBeNull(); await again()
  await running({ brp: '22222' }); expect(await ask()).toBeNull(); await again()
  await running({ written: IN_AUGUST }); expect(await ask()).toBeNull(); await again()
  // Skrivet i tid men aldrig sänt, eller sänt för sent, är inte anmält i tid.
  await running({ sent: null }); expect(await ask()).toBeNull(); await again()
  await running({ sent: AUGUST }); expect(await ask()).toBeNull(); await again()
  // Ett avvisat meddelande är inte anmält. Ett godkänt eller obesvarat är det.
  for (const [answer, expected] of [["contrl_status='rejected'", null], ["aperak_status='rejected'", null], ["contrl_status='accepted',aperak_status='rejected'", null], ["aperak_status='received',ack_outcome='negative'", null],
    ["contrl_status='accepted',aperak_status='accepted',ack_outcome='positive'", 'z04_before_change'], ["contrl_status='accepted',aperak_status='pending'", 'z04_before_change']] as const) {
    const sent = await running(); await raw(`update public.ediel_messages set ${answer} where id=$1`, [sent.message.id]); expect(await ask(), answer).toBe(expected); await again()
  }
  // Kunden är ensam i sitt område. Bytet är anmält i ett annat område.
  await running({ area: 'ANN', grid: '65432' }); expect(await ask()).toBe('z04_before_change'); await again()
  const own = await running(); expect(await ask()).toBe('z04_before_change')
  await raw(`insert into gridex_brp_changes.revocations(target_kind,target_id,source_reference,source_sha256,actor_user_id) values ('event',$1,'prov',repeat('a',64),$1)`, [own.event]); expect(await ask()).toBeNull()
})
it('frågan för ändringen skiljer på vanligt byte och en sista dag som har passerat', async () => {
  const own = await delivery({ i: 9, start: '2026-06-01T00:00:00+01:00' }), late = await delivery(), ask = async (d: Made, company = d.company) => (await db.query<{ v: string | null }>('select public.ediel_brp_change_notice_exemption_v1($1,$2) v', [company, d.event])).rows[0].v
  expect(await ask(own)).toBeNull(); expect(await ask(late)).toBe('plan_notice_passed'); expect(await ask(late, id(2))).toBeNull()
})
it.each<[string, Delivery]>([
  ['Z04 utan mottagningstid', { received: null }], ['Z04 i testmiljön', { environment: 'test' }], ['ett annat meddelande', { code: 'Z05' }],
  ['Z04 i ett annat bolag', { sourceCompany: 2 }], ['bytet ligger efter leveransens start', { start: '2027-02-28T00:00:00+01:00' }],
])('stoppas när underlaget inte räcker: %s', async (_name, input) => {
  const d = await delivery(input); expect(await exemption(d)).toBeNull(); expect(await stop(d)).toMatchObject({ kind: 'deadline' })
})
it('två bolag hålls isär', async () => {
  const [a, b] = [await delivery({ n: 1, received: LATE }), await delivery({ n: 2, start: '2026-06-01T00:00:00+01:00' })]
  expect(await exemption(a, { company: b.company })).toBeNull(); expect(await stop(a, b.company)).toMatchObject({ kind: 'deadline' }); expect(await stop(b, a.company)).toMatchObject({ kind: 'deadline' }); expect(await stop(a)).toBeNull()
  // Ett återkallat byte och ett meddelande utan ändring ger inget undantag.
  await raw('delete from gridex_brp_changes.origins where event_id=$1', [a.event]); expect(await stop(a)).toMatchObject({ kind: 'deadline' })
})
it('kan frågan inte besvaras väntar meddelandet i stället för att stoppas', async () => {
  const d = await delivery({ received: LATE }); io.rpc = async () => ({ data: null, error: { message: 'timeout' } }); expect(await stop(d)).toEqual({ kind: 'unavailable', reason: 'ediel_own_send_check_unavailable' })
  io.rpc = async () => { throw new Error('nät') }; expect(await stop(d)).toMatchObject({ kind: 'unavailable' })
  // Ett okänt svar är inget undantag, och frågan ställs bara när fristen har gått ut.
  io.rpc = async () => ({ data: 'något nytt', error: null }); expect(await stop(d)).toMatchObject({ kind: 'deadline' })
  // Fristen räknas från bytet, som bara databasen känner till. Därför frågas den även när datumet i meddelandet är i tid.
  expect(await ownSendStop(d.message, new Date('2027-01-31T11:00:00Z'))).toBeNull(); io.rpc = async () => { throw new Error('nät') }; expect(await ownSendStop(d.message, new Date('2027-01-31T11:00:00Z'))).toMatchObject({ kind: 'unavailable' })
  io.rpc = async () => { throw new Error('ska inte frågas') }
  const z03 = { ...d.message, raw_payload: `UNA:+.? 'UNB+UNOC:3+1:ZZ+2:ZZ+270120:0800+S'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOK+9'LIN+1++${point(1, 1)}:::9'DTM+92:202702200000:203'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+S'` }
  expect(await ownSendStop(z03, new Date(NOW))).toMatchObject({ kind: 'deadline' })
})
it('är stängd för alla utom servern', async () => {
  const { rows } = await db.query(`select p.oid::regprocedure::text f,r.rolname from pg_proc p cross join pg_roles r where r.rolname in ('anon','authenticated') and has_function_privilege(r.oid,p.oid,'execute')
    and p.proname in ('ediel_brp_change_message_exemption_v1','received_z04d_v1','notice_month_v1','supply_z04_v1','planned_changes_v1','plan_notice_passed_v1','notice_exemption_v1')`)
  expect(rows).toEqual([]); expect((await db.query<{ v: boolean }>(`select has_function_privilege('service_role','public.ediel_brp_change_message_exemption_v1(uuid,uuid)','execute') v`)).rows[0].v).toBe(true)
})
