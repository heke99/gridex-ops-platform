// r4456: NY.68, R5.18
// Meddelanden som testspärren håller, fristerna, påminnelserna, avvisning med kod 110 och tvåveckorsgränsen för nytt
// aktörstest, mot verklig SQL (hela databasschemat i PGlite). Tre bolag provas samtidigt. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { provisionalBrpNotice } from '@/lib/ediel/operations/switchDeadlines'
import { applyForwardMigration } from './helpers/forwardMigration'
import {
  approve, approveFully, begin, CLIENT_A, CLIENT_B, createNewBusinessDatabase, GRIDEX, message, OUTSIDER, PLATFORM_ADMIN, refusal, register, rollback, seed, setGate, uid,
} from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'

const ALL = [GRIDEX, CLIENT_A, CLIENT_B], HANDLER = uid(15), OTHER_HANDLER = uid(16)
let db: PGlite
type Case = {
  id: string; company_id: string; status: string; priority: string; title: string; description: string; assigned_to: string | null; customer_id: string | null
  due: string | null; metadata: Record<string, unknown>
}
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const cases = (company?: string) => rows<Case>(`select id,company_id,status,priority,title,description,assigned_to,customer_id,metadata,
  to_char(due_at at time zone 'Europe/Stockholm','YYYY-MM-DD HH24:MI:SS') as due from customer_operation_tasks where task_type='ediel_actor_test_watch' ${company ? `and company_id='${company}'` : ''} order by created_at,id`)
const sweep = async (failures = 0) => {
  const { value } = (await rows<{ value: Record<string, unknown> }>('select public.ediel_actor_test_watch_sweep_v1() as value'))[0]
  if (value.failed !== failures) throw Error(`Svepet: ${JSON.stringify(value)}`)
  return value
}
const alarms = (at = 'now()') => rows<{ event_key: string; kind: string; company_id: string; critical: boolean }>(`select event_key,kind,company_id,critical from public.gridex_actor_test_alarms_v1(${at}) order by event_key`)
const kinds = async (at?: string) => (await alarms(at)).map(({ kind }) => kind).sort()
const today = async () => (await rows<{ d: string }>(`select to_char(now() at time zone 'Europe/Stockholm','YYYY-MM-DD') d`))[0].d
/** Dagen n dagar från i dag i Stockholm, som filens tidsangivelse (fast UTC+1) vid lokal midnatt eller vid filens egen midnatt. */
const wireDay = async (days: number, form = '0000') => `${(await rows<{ d: string }>(`select to_char((now() at time zone 'Europe/Stockholm')::date+${days},'YYYYMMDD') d`))[0].d}${form}`
const outbox = (id: number, company: string, status = 'queued', extra: Record<string, string> = {}) => seed(db, `insert into ediel_outbox(id,company_id,environment,ediel_message_id,lock_key,status${Object.keys(extra).map((k) => `,${k}`).join('')})
  values ('${uid(id + 5000)}','${company}','production','${uid(id)}','prov:${id}','${status}'${Object.values(extra).map((v) => `,${v}`).join('')})`)
/** Ett meddelande i kön, med datumen i filen. */
async function held(id: number, company: string, code: string, variant: string, dates: Record<string, string> = {}, status = 'queued', extra: Record<string, string> = {}) {
  // Med en känd mätpunkt går det att avgöra att ingen Z04D har kommit.
  await message(db, id, company, { code, variant, point: uid(81) })
  const segments = Object.entries(dates).map(([qualifier, value]) => `DTM+${qualifier}:${value}:203'`).join('')
  if (segments) await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+',$w$${segments}UNT+$w$) where id='${uid(id)}'`)
  await outbox(id, company, status, extra)
  return uid(id)
}
const user = (id: string, name: string, company: string, permissions: string[]) => `insert into auth.users(id,email,email_confirmed_at) values ('${id}','${name}@person.test',now());
  insert into user_profiles(id,email,full_name,user_status) values ('${id}','${name}@person.test','Person ${name}','active');
  insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ('${company}','${id}','admin','active',true,now());
  insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${id}','${company}',id,key,'allow','active',true from permissions where key in (${permissions.map((p) => `'${p}'`).join(',')})`
const close = (task: string, outcome: Record<string, unknown>, by = HANDLER, company = GRIDEX) => rows('select public.ediel_close_actor_test_case_v1($1,$2,$3,$4)', [company, by, task, JSON.stringify(outcome)])

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await applyForwardMigration(db, '20270102100000_ediel_actor_test_watch')
  await seed(db, `insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    insert into permissions(key,name,is_active) values ('communication.write','x',true),('masterdata.write','x',true) on conflict do nothing;
    ${user(HANDLER, 'handlaggare', GRIDEX, ['communication.write', 'masterdata.write'])}; ${user(OTHER_HANDLER, 'grannen', CLIENT_A, ['communication.write'])};
    update companies set operations_contact='{"email":"handlaggare@person.test"}' where id='${GRIDEX}'`)
  // Driftens egna villkor gäller för ärendena som skapas här.
  await db.exec(addProductionConstraints(false))
}, 300_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('meddelanden som spärren håller', () => {
  it('ger ett ärende samma dag i rätt bolag med vad, varför, frist och ansvarig, och bara ett vid upprepad körning', async () => {
    await setGate(db, true, ALL)
    await held(901, GRIDEX, 'Z03', 'C', { 92: await wireDay(20) })
    await held(902, CLIENT_A, 'Z18', 'V')
    expect(await sweep()).toMatchObject({ opened: 2, failed: 0 })
    expect(await sweep()).toMatchObject({ opened: 0, closed: 0, failed: 0 })
    const [own, client] = [await cases(GRIDEX), await cases(CLIENT_A)]
    expect(own).toHaveLength(1); expect(client).toHaveLength(1); expect(await cases(CLIENT_B)).toEqual([])
    expect(own[0]).toMatchObject({ status: 'open', priority: 'critical', assigned_to: HANDLER, due: `${await today()} 23:59:59`,
      metadata: { kind: 'held_message', edielMessageId: uid(901), code: 'Z03', variant: 'C', handler: true, responsible: 'operations_contact' } })
    expect(own[0].title).toContain('Z03C')
    expect(own[0].description).toContain('Portalens status Godkänd är inte registrerad med bevis.')
    expect(own[0].description).toContain('sänds inte automatiskt')
    expect(own[0].description).toContain('Bevakas av bolagets driftkontakt')
    expect(client[0]).toMatchObject({ priority: 'high', assigned_to: null, due: null, metadata: { code: 'Z18', variant: 'V', handler: false, rules: ['D08'], legalDay: null, responsible: 'not_registered' } })
    expect(client[0].description).toContain('D08')
    expect(client[0].description).toContain('Ingen ansvarig är registrerad')
    // Meddelandena rörs inte.
    expect(await rows(`select distinct status from ediel_outbox`)).toEqual([{ status: 'queued' }])
  })

  it('ger inget ärende när spärren är av, för godkänt bolag, i testmiljön eller för kvittenser', async () => {
    await held(903, GRIDEX, 'Z03', 'C')
    expect(await sweep()).toMatchObject({ opened: 0 })
    await approveFully(db, [CLIENT_B]); await setGate(db, true, ALL)
    await held(904, CLIENT_B, 'Z03', 'C')
    await message(db, 905, GRIDEX, { code: 'Z03', variant: 'C', environment: 'test' }); await outbox(905, GRIDEX)
    await message(db, 906, GRIDEX, { code: 'Z03', variant: 'C', receiver: '91100' }); await outbox(906, GRIDEX)
    await held(907, GRIDEX, 'Z06', 'E')
    await sweep()
    expect((await cases()).map((c) => c.metadata.edielMessageId)).toEqual([uid(903)])
  })

  it('fångar ett meddelande som något annat stoppade först, men inte gamla rader från före påslaget', async () => {
    await setGate(db, true, ALL)
    await held(908, GRIDEX, 'Z08', 'H', {}, 'blocked', { last_error: `'route saknas'`, updated_at: `clock_timestamp()` })
    await held(909, GRIDEX, 'Z08', 'H', {}, 'failed', { updated_at: `now()-interval '90 days'` })
    await held(910, GRIDEX, 'Z08', 'H', {}, 'sent'); await held(911, GRIDEX, 'Z08', 'H', {}, 'superseded')
    await sweep()
    expect((await cases()).map((c) => c.metadata.edielMessageId)).toEqual([uid(908)])
    expect((await cases())[0].metadata).toMatchObject({ rules: ['T17'] })
  })

  it('tar med ett nej som först syntes vid sändningen, med databasens orsak', async () => {
    await approveFully(db, [GRIDEX]); await setGate(db, true, ALL)
    const id = await held(912, GRIDEX, 'Z09', 'D', {}, 'blocked', { last_error: `'ediel_new_business_handler_required: Mejlet sänds från en annan adress. En handläggare måste ta ärendet, eftersom det har en frist.'`, updated_at: 'clock_timestamp()' })
    await sweep()
    expect((await cases())[0]).toMatchObject({ metadata: { edielMessageId: id, handler: true, rules: ['T19'] } })
    expect((await cases())[0].description).toContain('Mejlet sänds från en annan adress.')
  })

  it('en direktsändning som nekas ger samma ärende, och aldrig i fel bolag eller när spärren är av', async () => {
    await message(db, 913, GRIDEX, { code: 'Z03', variant: 'C' })
    const record = (company: string) => rows<{ value: string }>('select public.ediel_record_held_message_v1($1,$2,$3) as value', [company, uid(913), 'ediel_new_business_handler_required: Orsak.'])
    expect((await record(GRIDEX))[0].value).toBe('not_held')
    await setGate(db, true, ALL)
    expect((await refusal(db, () => record(CLIENT_A)))?.message).toBe('actor_test_message_unknown')
    expect((await record(GRIDEX))[0].value).toBe('opened'); expect((await record(GRIDEX))[0].value).toBe('exists')
    expect(await cases()).toHaveLength(1)
  })

  it('ett skäl som bara syntes vid direktsändningen ligger kvar tills spärren är av', async () => {
    await setGate(db, true, ALL); await approveFully(db, [GRIDEX])
    await message(db, 918, GRIDEX, { code: 'Z03', variant: 'C' })
    await rows('select public.ediel_record_held_message_v1($1,$2,$3)', [GRIDEX, uid(918), 'ediel_new_business_handler_required: Avsändaradressen är en annan.'])
    await sweep()
    expect((await cases())[0]).toMatchObject({ metadata: { released: false, handler: true }, description: expect.stringContaining('Avsändaradressen är en annan.') })
    await setGate(db, false); await sweep()
    expect((await cases())[0]).toMatchObject({ status: 'open', metadata: { released: true } })
  })

  it('en kund följer bara med när kunden finns i meddelandets bolag', async () => {
    await seed(db, `insert into customers(id,company_id) values ('${uid(71)}','${GRIDEX}'),('${uid(72)}','${CLIENT_A}')`)
    await setGate(db, true, ALL)
    await held(914, GRIDEX, 'Z03', 'C'); await held(915, GRIDEX, 'Z08', 'H')
    await seed(db, `update ediel_messages set customer_id='${uid(71)}' where id='${uid(914)}'; update ediel_messages set customer_id='${uid(72)}' where id='${uid(915)}'`)
    await sweep()
    const byMessage = Object.fromEntries((await cases()).map((c) => [c.metadata.edielMessageId, c.customer_id]))
    expect(byMessage).toEqual({ [uid(914)]: uid(71), [uid(915)]: null })
  })

  it('ett meddelande som inte går att pröva stoppar inte de andra och rapporteras', async () => {
    await setGate(db, true, ALL)
    await held(916, GRIDEX, 'Z03', 'C'); await held(917, GRIDEX, 'Z08', 'H')
    await db.exec(`create function pg_temp.fel() returns trigger language plpgsql as $f$ begin if new.metadata->>'edielMessageId'='${uid(916)}' then raise exception 'prov'; end if; return new; end $f$;
      create trigger prov before insert on customer_operation_tasks for each row execute function pg_temp.fel()`)
    expect(await sweep(1)).toMatchObject({ opened: 1 })
    expect((await cases()).map((c) => c.metadata.edielMessageId)).toEqual([uid(917)])
  })
})

describe('fristerna', () => {
  const deadline = async (id: number, company: string, code: string, variant: string, dates: Record<string, string>) => {
    await held(id, company, code, variant, dates); await sweep()
    return (await cases(company)).find((c) => c.metadata.edielMessageId === uid(id))!
  }
  beforeEach(() => setGate(db, true, ALL))

  it.each([['2027-09-01', '2027-07-31'], ['2027-01-01', '2026-11-30'], ['2027-04-01', '2027-02-28'], ['2028-04-01', '2028-02-29']])('T18: Z09B med byte %s ska vara framme %s', async (change, day) => {
    const c = await deadline(920, GRIDEX, 'Z09', 'B', { 157: `${change.replaceAll('-', '')}0000` })
    expect(c.metadata).toMatchObject({ rules: ['T18'], legalDay: day })
    expect(c.due).toBe(`${day} 23:59:59`)
    expect(provisionalBrpNotice(`${change}T00:00:00+0${/-0[4-9]-/.test(change) ? 2 : 1}:00`)).toMatchObject({ brpNoticeWatch: { nominalDate: day } })
  })

  it('lokal midnatt i sommartid ger rätt dag, även när filen anger föregående dygn', async () => {
    expect((await deadline(921, GRIDEX, 'Z09', 'B', { 157: '202708312300' })).metadata.legalDay).toBe('2027-07-31')
  })

  it('T18 räknas inte när bytet inte är den första i en månad eller datumet saknas', async () => {
    expect((await deadline(922, GRIDEX, 'Z09', 'B', { 157: '202709150000' })).metadata).toMatchObject({ rules: ['T18'], legalDay: null })
    const missing = await deadline(923, GRIDEX, 'Z09', 'B', {})
    expect(missing.metadata.legalDay).toBeNull(); expect(missing.due).toBeNull(); expect(missing.description).toContain('kunde inte räknas ut')
  })

  it('T01, T02 och T20 räknas från datumet i filen med registrets värden', async () => {
    expect((await deadline(924, GRIDEX, 'Z03', 'L', { 92: '202707010000' })).metadata).toMatchObject({ rules: ['T01'], legalDay: '2027-06-17' })
    expect((await deadline(925, GRIDEX, 'Z03', 'LK', { 92: '202707010000' })).metadata).toMatchObject({ rules: ['T02'], legalDay: '2027-07-01' })
    expect((await deadline(926, GRIDEX, 'Z09', 'F', { 157: '202707010000' })).metadata).toMatchObject({ rules: ['T20'], legalDay: '2027-07-01' })
  })

  it('flera anläggningar i samma fil: den tidigaste dagen gäller', async () => {
    await held(927, GRIDEX, 'Z03', 'L', { 92: '202707100000' })
    await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+',$w$DTM+92:202707010000:203'UNT+$w$) where id='${uid(927)}'`)
    await sweep()
    expect((await cases())[0].metadata.legalDay).toBe('2027-06-17')
  })

  it.each([['L', 'T03', '2027-06-27'], ['LK', 'T04', '2027-07-01']])('Z03C som återkallar Z03%s följer %s', async (original, rule, day) => {
    await message(db, 930, GRIDEX, { code: 'Z03', variant: original })
    await held(931, GRIDEX, 'Z03', 'C', { 92: '202707010000' })
    await seed(db, `update ediel_messages set original_message_id='${uid(930)}' where id='${uid(931)}'`)
    await sweep()
    const c = (await cases()).find((x) => x.metadata.edielMessageId === uid(931))!
    expect(c.metadata).toMatchObject({ rules: [rule], legalDay: day })
    // Handläggaren ska ta ärendet i dag även när fristen är längre bort.
    expect(c.due).toBe(`${await today()} 23:59:59`)
  })

  it('Z03C utan känt original, eller med originalet i ett annat bolag, får båda reglerna men ingen uträknad dag', async () => {
    await message(db, 932, CLIENT_A, { code: 'Z03', variant: 'L' })
    await held(933, GRIDEX, 'Z03', 'C', { 92: '202707010000' })
    await seed(db, `update ediel_messages set original_message_id='${uid(932)}' where id='${uid(933)}'`)
    await sweep()
    expect((await cases(GRIDEX))[0].metadata).toMatchObject({ rules: ['T03', 'T04'], legalDay: null })
  })

  it('hittar inte på en frist när regeln saknas eller saknar tal', async () => {
    for (const [id, code, variant, rules] of [[934, 'Z03', 'H', []], [935, 'Z13', 'V', []], [936, 'Z09', 'E', ['T22']], [937, 'Z18', 'V', ['D08']], [938, 'Z09', 'Q', []]] as const) {
      const c = await deadline(id, CLIENT_B, code, variant, { 92: '202707010000', 93: '202707010000', 157: '202707010000' })
      expect(c.metadata, `${code}${variant}`).toMatchObject({ rules: [...rules], legalDay: null })
      if (!rules.length) expect(c.description).toContain('Ingen frist är registrerad')
    }
  })
})

describe('påminnelser utan dubbletter', () => {
  // Annandag påsk 2027 är 29 mars. Sista arbetsdagen före 31 mars är 30 mars, och före 30 mars är det skärtorsdag 25 mars.
  const task = async (legalDay: string, created: string, handler = false) => {
    await setGate(db, true, ALL)
    await held(940, GRIDEX, 'Z03', handler ? 'C' : 'L', {}); await sweep()
    await seed(db, `update customer_operation_tasks set created_at='${created}', due_at=${handler ? `'${created.slice(0, 10)} 23:59:59+01'` : 'null'}, metadata=metadata||'{"legalDay":"${legalDay}"}' where metadata->>'edielMessageId'='${uid(940)}'`)
  }
  it('ett larm vid öppning, en vecka före, sista arbetsdagen före och när fristen har passerat', async () => {
    await task('2027-03-30', '2027-03-01 10:00+01')
    const seen = new Set<string>()
    const at = async (when: string) => { const all = await alarms(`'${when}'`); const fresh = all.filter((a) => !seen.has(a.event_key)); fresh.forEach((a) => seen.add(a.event_key)); return fresh.map((a) => a.kind) }
    expect(await at('2027-03-01 10:01+01')).toEqual(['actor_test_held_waiting'])
    expect(await at('2027-03-22 23:59+01')).toEqual([])
    expect(await at('2027-03-23 00:00+01')).toEqual(['actor_test_deadline_week'])
    expect(await at('2027-03-24 23:59+01')).toEqual([])
    // Långfredag till annandag påsk är inga arbetsdagar.
    expect(await at('2027-03-25 00:00+01')).toEqual(['actor_test_deadline_last_workday'])
    expect(await at('2027-03-29 12:00+02')).toEqual([])
    // Sommartid: 30 mars slutar 22.00 UTC.
    expect(await at('2027-03-30 21:59:59+00')).toEqual([])
    expect(await at('2027-03-30 22:00:01+00')).toEqual(['actor_test_deadline_passed'])
    expect(await at('2027-04-15 12:00+02')).toEqual([])
  })
  it('ett ärende som öppnas nära fristen får ett larm, inte tre', async () => {
    await task('2027-03-30', '2027-03-26 10:00+01')
    expect(await kinds(`'2027-03-26 10:01+01'`)).toEqual(['actor_test_held_waiting'])
  })
  it('handläggarens ärende larmar igen när dagen har gått, och tystnar när det är avslutat', async () => {
    await task('2027-06-01', '2027-03-01 10:00+01', true)
    expect(await alarms(`'2027-03-01 10:01+01'`)).toMatchObject([{ kind: 'actor_test_held_handler', critical: true, company_id: GRIDEX }])
    expect(await kinds(`'2027-03-02 00:01+01'`)).toEqual(['actor_test_held_handler', 'actor_test_not_handled_today'])
    await seed(db, `update customer_operation_tasks set status='done' where task_type='ediel_actor_test_watch'`)
    expect(await kinds(`'2027-03-02 00:01+01'`)).toEqual([])
  })
  it('larmkön ger varje larm en gång, i rätt bolag, och behåller de äldre källorna', async () => {
    await setGate(db, true, ALL); await held(941, GRIDEX, 'Z03', 'C'); await sweep()
    await seed(db, `insert into customers(id,company_id) values ('${uid(73)}','${GRIDEX}');
      insert into customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,metadata) values ('${GRIDEX}','${uid(73)}','ediel_response_risk','open','critical','x','{"environment":"production"}')`)
    const queue = () => rows<{ event_key: string; kind: string; recipient_email: string; company_id: string; urgent: boolean }>(`select event_key,kind,recipient_email,company_id,urgent from gridex_ops_alarm_mail_queue_v1() order by kind`)
    const first = await queue()
    expect(first.map((a) => a.kind)).toEqual(['actor_test_held_handler', 'response_contrl'])
    expect(first[0]).toMatchObject({ recipient_email: 'handlaggare@person.test', company_id: GRIDEX, urgent: true })
    await seed(db, `insert into ops_alarm_mails(event_key,kind,company_id,outbox_id) values ('${first[0].event_key}','x','${GRIDEX}','${uid(1)}')`)
    expect((await queue()).map((a) => a.kind)).toEqual(['response_contrl'])
  })
})

describe('ärendet avslutas', () => {
  const open = async (status = 'blocked') => { await setGate(db, true, ALL); await held(950, GRIDEX, 'Z03', 'C', {}, status, { updated_at: 'clock_timestamp()' }); await sweep(); return (await cases())[0].id }
  it('av sig självt när meddelandet är sänt eller ersatt', async () => {
    await open(); await seed(db, `update ediel_messages set message_sent_at=now() where id='${uid(950)}'`)
    expect(await sweep()).toMatchObject({ closed: 1 }); expect((await cases())[0]).toMatchObject({ status: 'done', metadata: { closedBecause: 'sent' } })
    await rollback(db); await begin(db)
    await open(); await seed(db, `update ediel_outbox set status='superseded'`)
    await sweep(); expect((await cases())[0]).toMatchObject({ status: 'done', metadata: { closedBecause: 'superseded' } })
    await sweep(); expect(await cases()).toHaveLength(1)
  })
  it('inte av att bolaget blir godkänt eller spärren slås av: då säger ärendet att meddelandet kan köas om', async () => {
    const id = await open(); await approveFully(db, [GRIDEX]); await sweep()
    const [c] = await cases()
    expect(c).toMatchObject({ status: 'open', metadata: { released: true } }); expect(c.description).toContain('Spärren stoppar inte längre meddelandet')
    expect(await kinds()).toContain('actor_test_released')
    await close(id, { outcome: 'not_needed', note: 'Kunden ångrade sig inte.' }); expect((await cases())[0].status).toBe('done')
  })
  it('av en handläggare med skriftlig anmälan, med datum, referens och logg', async () => {
    const id = await open()
    expect((await refusal(db, () => close(id, { outcome: 'notified_in_writing', note: '' })))?.message).toBe('actor_test_case_input_invalid')
    expect((await refusal(db, () => close(id, { outcome: 'notified_in_writing', note: 'Brev 12', notifiedOn: '2099-01-01' })))?.message).toBe('actor_test_case_input_invalid')
    await close(id, { outcome: 'notified_in_writing', note: 'Brev 12', notifiedOn: await today() })
    expect((await cases())[0]).toMatchObject({ status: 'done', metadata: { result: { outcome: 'notified_in_writing', note: 'Brev 12', by: HANDLER } } })
    expect(await rows(`select actor_user_id,company_id from audit_logs where action='ediel_actor_test_case_closed'`)).toEqual([{ actor_user_id: HANDLER, company_id: GRIDEX }])
    expect((await refusal(db, () => close(id, { outcome: 'not_needed', note: 'Igen en gång' })))?.message).toBe('actor_test_case_not_open')
    await sweep(); expect(await cases()).toHaveLength(1); expect((await cases())[0].status).toBe('done')
  })
  it('inte medan meddelandet ligger i kö och kan sändas', async () => {
    const id = await open('queued')
    expect((await refusal(db, () => close(id, { outcome: 'not_needed', note: 'Behövs inte' })))?.message).toBe('actor_test_case_still_queued')
  })
  it('inte av någon i ett annat bolag, utan behörighet eller genom ett vanligt statusbyte', async () => {
    const id = await open()
    for (const by of [OTHER_HANDLER, OUTSIDER]) expect((await refusal(db, () => close(id, { outcome: 'not_needed', note: 'Behövs inte' }, by)))?.code).toBe('42501')
    expect((await refusal(db, () => close(id, { outcome: 'not_needed', note: 'Behövs inte' }, OTHER_HANDLER, CLIENT_A)))?.message).toBe('actor_test_case_not_open')
    await db.exec('set local role service_role')
    for (const sql of [`update customer_operation_tasks set status='done' where id='${id}'`, `update customer_operation_tasks set metadata='{}' where id='${id}'`, `delete from customer_operation_tasks where id='${id}'`,
      `insert into customer_operation_tasks(company_id,task_type,title,metadata) values ('${GRIDEX}','ediel_actor_test_watch','x','{}')`]) {
      expect((await refusal(db, () => rows(sql)))?.message, sql).toBe('actor_test_case_requires_outcome')
    }
    await rows(`update customer_operation_tasks set status='in_progress' where id='${id}'`)
    await db.exec('reset role'); expect((await cases())[0].status).toBe('in_progress')
    await close(id, { outcome: 'not_needed', note: 'Behövs inte' }, PLATFORM_ADMIN)
  })
})

describe('avvisning med kod 110', () => {
  const aperak = async (id: number, company: string, reason: string, options: { erc?: string; related?: string; environment?: string } = {}) => {
    await message(db, id, company, { family: 'APERAK', code: '294', direction: 'inbound', environment: options.environment })
    await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+',$w$ERC+${options.erc ?? '40'}::260'FTX+AAO+++text'FTX+ABO++${reason}::260'UNT+$w$)${options.related ? `,related_message_id='${options.related}'` : ''} where id='${uid(id)}'`)
  }
  it('ger ett eget brådskande ärende en gång, i rätt bolag, och ändrar inte portalens status', async () => {
    await approveFully(db, [GRIDEX])
    await message(db, 960, GRIDEX, { code: 'Z03', variant: 'L' }); await aperak(961, GRIDEX, '110', { related: uid(960) })
    expect(await sweep()).toMatchObject({ opened: 1 }); await sweep()
    const all = await cases(); expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ company_id: GRIDEX, priority: 'critical', due: null, metadata: { kind: 'sender_rejected', aperakMessageId: uid(961), edielMessageId: uid(960), code: 'Z03' } })
    expect(all[0].description).toContain('Sänd inte om'); expect(await kinds()).toEqual(['actor_test_sender_rejected'])
    expect(await rows(`select portal_status from ediel_agt_readiness where company_id='${GRIDEX}'`)).toEqual([{ portal_status: 'approved' }])
    await close(all[0].id, { outcome: 'handled', note: 'Adressen rättad i portalen' }); await sweep()
    expect((await cases()).map((c) => c.status)).toEqual(['done'])
  })
  it('gör inget för andra koder, andra fel, testmiljön eller UTILTS', async () => {
    await message(db, 962, GRIDEX, { family: 'UTILTS', code: 'E66' })
    await aperak(963, GRIDEX, '105'); await aperak(964, GRIDEX, '110', { erc: '42' }); await aperak(965, GRIDEX, '110', { environment: 'test' }); await aperak(966, GRIDEX, '110', { related: uid(962) })
    expect(await sweep()).toMatchObject({ opened: 0 })
  })
  it('använder aldrig ett original från ett annat bolag', async () => {
    await message(db, 967, CLIENT_A, { code: 'Z18', variant: 'V' }); await aperak(968, GRIDEX, '110', { related: uid(967) }); await sweep()
    expect((await cases())[0]).toMatchObject({ company_id: GRIDEX, metadata: { edielMessageId: null, code: null } })
  })
})

describe('två veckor för nytt aktörstest', () => {
  const lapse = async (company: string, daysAgo: number) => {
    await approveFully(db, [company])
    await seed(db, `update ediel_agt_readiness set portal_status_at=now()-interval '60 days',evidence_registered_at=now()-interval '60 days',evidence_approved_at=now()-interval '60 days' where company_id='${company}';
      insert into ediel_retest_invalidations(company_id,actor_role,message_family,source_type,reason,created_at) values ('${company}','supplier','PRODAT','production_ediel_address_change','Prov',now()-interval '${daysAgo} days')`)
  }
  it('larmar när en vecka återstår och när tiden har gått, per bolag och oberoende av spärren', async () => {
    await lapse(GRIDEX, 6); expect(await sweep()).toMatchObject({ opened: 0 })
    await lapse(CLIENT_A, 8); await lapse(CLIENT_B, 20); await sweep(); await sweep()
    const all = await cases(); expect(all.map((c) => c.company_id).sort()).toEqual([CLIENT_A, CLIENT_B])
    expect(await kinds()).toEqual(['actor_test_retest_passed', 'actor_test_retest_week'])
    expect(all.find((c) => c.company_id === CLIENT_B)!.description).toContain('Svenska kraftnät')
    expect((await refusal(db, () => close(all[0].id, { outcome: 'handled', note: 'Klart nu' }, PLATFORM_ADMIN, all[0].company_id)))?.message).toBe('actor_test_case_closes_by_itself')
    await register(db, CLIENT_A, { change: { evidenceReference: 'bevis/nytt' } }); await approve(db, CLIENT_A); await sweep()
    expect((await cases(CLIENT_A))[0]).toMatchObject({ status: 'done', metadata: { closedBecause: 'approved' } })
  })
})

describe('rättigheter', () => {
  it('bara servern får köra funktionerna', async () => {
    const granted = await rows<{ f: string; a: boolean; u: boolean; s: boolean }>(`select p.oid::regprocedure::text f,has_function_privilege('anon',p.oid,'execute') a,has_function_privilege('authenticated',p.oid,'execute') u,has_function_privilege('service_role',p.oid,'execute') s
      from pg_proc p where p.proname in ('ediel_actor_test_watch_sweep_v1','ediel_record_held_message_v1','ediel_close_actor_test_case_v1','gridex_ops_alarm_mail_queue_v1','gridex_ops_alarm_mail_queue_before_actor_test_v1','gridex_actor_test_alarms_v1','actor_test_case_guard_v1','open_held_message_case_v1','held_message_deadline_v1') order by 1`)
    expect(granted).toHaveLength(9)
    expect(granted.filter((g) => g.a || g.u)).toEqual([])
    expect(granted.filter((g) => g.s).map((g) => g.f.replace(/^public\./, '').replace(/\(.*/, ''))).toEqual(['ediel_actor_test_watch_sweep_v1', 'ediel_close_actor_test_case_v1', 'ediel_record_held_message_v1', 'gridex_ops_alarm_mail_queue_v1'])
  })
})
