// r4456: D43, M05, M07, M10, J09, J10
// Ett godkänt tillstånd för energidelning (Z14S med S19) ger rätt att ta emot kvartsvärden (E66).
// Fullt schema. Bara mottagarrollen, klockan och de färdiga registerraderna är påhittade.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { ruleEditionBlock } from './helpers/smodeDb'
import { applyForwardMigration } from './helpers/forwardMigration'
import { RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'

vi.setConfig({ testTimeout: 120_000 })
const id = (n: number) => `d2100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), USER = id(3), CUSTOMER = { [A]: id(4), [B]: id(5) }, PROVIDER = id(6), PROFILE = id(7), NETWORK = id(8)
const DSO = '54321', EDIEL = { [A]: '12345', [B]: '67890' }, PRODUCT = '8716867000030', POINT = '735999000000000001', OTHER = '735999000000000002'
const APP = '23-DGI-E66-T', HOLD = 'ediel_periodic_reason_permission_review'
let db: PGlite
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  // Ett fel avbryter transaktionen. Då återställs läget av rollback.
  const result = await db.query(sql, args)
  await db.exec('set session_replication_role = origin')
  return result
}
const clock = (iso: string) => query("select set_config('test.smode_now', $1, true)", [iso])
const context = (company: string) => ({ companyId: company, environment: 'test', actorRole: 'esco', family: 'UTILTS', code: 'E66', applicationReference: APP,
  legalEdielId: EDIEL[company], legalActorId: PROVIDER, facts: { profile: { id: PROFILE } } })

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Schemafilen har inga rader. Regelutgåvan är den som gäller i drift.
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  await applyForwardMigration(db, '20270120646001_e66_point_delivery')
  await applyForwardMigration(db, '20270120652001_e66_request_point_delivery')
  await applyForwardMigration(db, '20270120653001_e66_stuck_delivery_decisions')
  await applyForwardMigration(db, '20270120653101_e66_newer_file_other_period')
  await applyForwardMigration(db, '20270120653201_e66_reply_after_unrequested_file')
  await applyForwardMigration(db, '20270120654001_e66_series_outcomes')
  await applyForwardMigration(db, '20270120654101_e66_reply_before_use')
  await applyForwardMigration(db, '20270120659201_sharing_metering_values')
  await applyForwardMigration(db, '20270120672001_e66_service_company_series')
  await applyForwardMigration(db, '20270120672101_e66_older_file_after_decisions')
  await applyForwardMigration(db, '20270120676401_e66_product_not_assigned')
  await db.exec(`create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $$ select current_setting('test.smode_now')::timestamptz $$;
    create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid, env text, source_id uuid) returns jsonb language sql as
      $$ select case c when '${A}' then '${JSON.stringify(context(A))}'::jsonb else '${JSON.stringify(context(B))}'::jsonb end || jsonb_build_object('environment', env) $$;
    create or replace function gridex_ediel_services.current_periodic_reason_agreement_v1(a public.ediel_service_assignments, app text, sender text, receiver text) returns jsonb language sql as $$ select null::jsonb $$;`)
  await seed('insert into auth.users(id,email_confirmed_at) values($1,now())', [USER])
  await seed("insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')", [A, B])
  for (const company of [A, B]) {
    await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active',$3,'Testkund')`, [CUSTOMER[company], company, `K-${EDIEL[company]}`])
  }
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin'); await clock('2027-05-20T10:00:00Z') })
afterEach(async () => { await db.exec('rollback') })

type Own = { company?: string, env?: string, point?: string, start?: string, end?: { source: 'Z15S' | 'Z18S', at: string, confirmed?: boolean }, status?: string, dso?: string, open?: boolean, reference?: string, customer?: string }
const minute = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().replace(/\D/g, '').slice(0, 12)
/** Begäran och, när den är godkänd, tillståndet. */
async function sharing(own: Own = {}) {
  const company = own.company ?? A, env = own.env ?? 'test', start = own.start ?? '2027-04-30T23:00:00Z', status = own.status ?? 'approved', point = own.point ?? POINT
  const request = randomUUID(), relation = randomUUID(), sharingCase = randomUUID(), reference = own.reference ?? request.slice(0, 20)
  if (own.open !== false) await seed(`insert into ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,effective_from,recorded_by)
    values($1,$2,$3,'x','x','x','x','x','DGI','energy_sharing','x',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],'P27','E2SE7A','2027-04-01',$4) on conflict do nothing`, [company, env, EDIEL[company], USER])
  await seed(`insert into ediel_energy_sharing_s_requests(id,company_id,environment,case_id,activation_id,reference,principal,counterpart,customer_id,agreement,requested_start,frequency,product,direction,measurement_method,fields,queue_key,status,prepared_at,prepared_by,request_points,
      reserved_at,outbox_message_id,outbox_item_id,handed_off_at,sent_at,decided_at,hold_reason,hold_until,repeat_decision,repeat_decision_ref,repeat_decided_by,repeat_decided_at)
    select $1::uuid,$2::uuid,$3::text,$4::uuid,$1::uuid,$5::text,$6::text,$7::text,$8::uuid,'avtal',$9::text,'D',$10::text,'E17','Z04','{}'::jsonb,'smode-z13s-'||encode(sha256(convert_to($1::uuid::text,'UTF8')),'hex'),$11::text,'2027-04-02Z'::timestamptz,$12::uuid,$13::text[],
      o.at,o.id,o.id,o.at,o.at,case when $11::text in ('approved','denied') then '2027-04-03Z'::timestamptz end,h.reason,h.until,w.decision,w.decision,w.by,w.at
    from (select case when $11::text in ('sent','approved','denied') then gen_random_uuid() end id, case when $11::text in ('sent','approved','denied') then '2027-04-02Z'::timestamptz end at) o,
      (select case when $11::text='held' then 'future_start' end reason, case when $11::text='held' then '2027-06-01'::date end until) h,
      (select case when $11::text='withdrawn' then 'withdraw' end decision, case when $11::text='withdrawn' then $12::uuid end by, case when $11::text='withdrawn' then '2027-04-02Z'::timestamptz end at) w`,
  [request, company, env, sharingCase, reference, EDIEL[company], own.dso ?? DSO, own.customer ?? CUSTOMER[company], minute(start), PRODUCT, status, USER, [point]])
  if (status === 'approved') {
    await seed(`insert into ediel_energy_sharing_s_relations(id,company_id,environment,request_id,permission_ref,metering_point_id,grid_area,relation_start,start_at,decision_time,approved_at)
      values($1,$2,$3,$4,$5,$6,'TES',$7,$8,'202704031000','2027-04-03Z')`, [relation, company, env, request, `P-${relation.slice(0, 20)}`, point, minute(start), start])
    if (own.end) await seed(`update ediel_energy_sharing_s_relations set end_source=$2,end_reason='B77',end_at=$3,end_time=$4,end_confirmed_at=case when $5 then $3::timestamptz end,
      end_requested_at=case when $2='Z18S' then $3::timestamptz end,end_reference=case when $2='Z18S' then 'slut' end,end_queue_key=case when $2='Z18S' then 'smode-z18s-'||repeat('a',64) end where id=$1`,
    [relation, own.end.source, own.end.at, minute(own.end.at), own.end.confirmed ?? own.end.source === 'Z15S'])
  }
  return { request, relation }
}
type Reply = { status: string, holdReason: string | null, expectedReasons: { reasonCode: string, receivedReasonCode: string, basis?: string, agreementReviewIds: string[] }[] }
type Values = { company?: string, env?: string, point?: string, start?: string, end?: string, minutes?: string, dso?: string, product?: string, message?: string, reason?: string }
async function values(own: Values = {}) {
  const company = own.company ?? A, message = own.message ?? randomUUID(), dso = own.dso ?? DSO
  const range = minute(own.start ?? '2027-05-09T23:00:00Z') + minute(own.end ?? '2027-05-10T23:00:00Z')
  const raw = `UNB+UNOC:3+${dso}:ZZ+${EDIEL[company]}:ZZ+270520:1200+PERIODIC++${APP}++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+PERIODIC+9+AB'DTM+137:202705201200:203'DTM+735:?+0100:406'MKS+23+E02::260'NAD+MS+${dso}:SVK:260'NAD+MR+${EDIEL[company]}:SVK:260'NAD+DGI'IDE+24+tx'LOC+172+${own.point ?? POINT}::9'LIN+++${own.product ?? PRODUCT}:::9'DTM+324:${range}:719'DTM+354:${own.minutes ?? '15'}:806'STS+7++${own.reason ?? 'E23'}::260'SEQ++1'QTY+136:1'UNT+17+1'UNZ+1+PERIODIC'`
  if (!own.message) await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,status,raw_payload)
    values($1,$2,$3,'inbound','edifact','UTILTS','E66',$4,'received',$5)`, [message, company, own.env ?? 'test', APP, raw])
  const reply = (await query<{ r: Reply }>('select public.gridex_read_periodic_dgi_e66_reason_v1($1,$2) r', [company, message]))[0].r
  return { message, ...reply }
}
async function storage(own: Values & { contract?: object, captured?: string[] } = {}) {
  const company = own.company ?? A
  return (await query<{ r: { basis?: string, grant: { id: string }, request: object }[] }>('select gridex_ediel_ack_replay.current_service_grant_set_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',
    [company, own.env ?? 'test', { ...context(company), environment: own.env ?? 'test' }, own.dso ?? DSO, own.point ?? POINT, own.product ?? PRODUCT, own.start ?? '2027-05-09T23:00:00Z', own.end ?? '2027-05-10T23:00:00Z', own.contract ?? {}, own.captured ?? null]))[0].r
}
const refused = async (own: Parameters<typeof storage>[0] = {}) => {
  await db.exec('savepoint refused')
  await expect(storage(own)).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
  await db.exec('rollback to savepoint refused')
}
const reviews = () => query("select company_id, outcome->>'result' result, status from ediel_rule_reviews where rule_id='NY.46'")

it('tar emot kvartsvärden för den godkända anläggningen med skälet E23', async () => {
  const { relation } = await sharing()
  expect(await values()).toMatchObject({ status: 'qualified', holdReason: null, expectedReasons: [{ reasonCode: 'E23', receivedReasonCode: 'E23', basis: 'energy_sharing_s19', agreementReviewIds: [] }] })
  expect(await storage()).toMatchObject([{ basis: 'energy_sharing_s19', grant: { id: relation }, request: { customerId: CUSTOMER[A] } }])
  expect(await reviews()).toEqual([])
  // Ett annat skäl blir fel mot regeln, inte godkänt.
  expect((await values({ reason: 'E88' })).expectedReasons[0]).toMatchObject({ reasonCode: 'E23', receivedReasonCode: 'E88' })
})

it.each([
  ['2027-03-31T12:00:00Z', 'ediel_periodic_reason_object_not_assigned'],
  ['2027-03-31T21:59:59.999Z', 'ediel_periodic_reason_object_not_assigned'],
  ['2027-03-31T22:00:00Z', null],
  ['2027-04-01T12:00:00Z', null],
])('energidelningens rätt finns först från svensk midnatt den 1 april (%s)', async (now, holdReason) => {
  await sharing({ start: '2027-01-31T23:00:00Z' })
  await clock(now)
  expect((await values({ start: '2027-03-01T23:00:00Z', end: '2027-03-02T23:00:00Z' })).holdReason).toBe(holdReason)
  if (holdReason) await refused({ start: '2027-03-01T23:00:00Z', end: '2027-03-02T23:00:00Z' })
})

it('svarar som förut när det inte finns någon energidelning', async () => {
  expect(await values()).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_object_not_assigned' })
  await refused()
})

it.each<[string, Own, Values, string?]>([
  ['annat bolag', { company: B }, {}],
  ['annan miljö', { env: 'production' }, {}],
  ['annan nätägare', { dso: '11111' }, {}],
  ['annan anläggning', { point: OTHER }, {}],
  ['annan produkt', {}, { product: '8716867000016' }, 'ediel_periodic_reason_object_product_not_assigned'],
])('ger ingen rätt för %s', async (_name, own, received, holdReason = 'ediel_periodic_reason_object_not_assigned') => {
  await sharing(own)
  expect(await values(received)).toMatchObject({ status: 'held', holdReason })
  await refused(received)
})

it('håller två bolag med samma anläggning isär', async () => {
  const first = await sharing(), second = await sharing({ company: B, end: { source: 'Z15S', at: '2027-05-05T23:00:00Z' } })
  expect((await values()).status).toBe('qualified')
  expect(await values({ company: B })).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_object_period_not_assigned' })
  await refused({ company: B })
  await refused({ company: B, captured: [first.relation] })
  await refused({ captured: [second.relation] })
})

it('håller timvärden för en person', async () => {
  await sharing()
  expect(await values({ minutes: '60' })).toMatchObject({ status: 'held', holdReason: HOLD, expectedReasons: [] })
  expect(await reviews()).toEqual([{ company_id: A, result: 'sharing_values_review', status: 'action_required' }])
  expect(RULE_REVIEW_RESULTS.sharing_values_review).toContain('kvartsvärden')
})

it('väntar när begäran är skickad men inte avgjord, och följer sedan svaret', async () => {
  const { request } = await sharing({ status: 'sent' })
  const first = await values()
  expect(first).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_sharing_permission_pending' })
  await refused()
  await seed("update ediel_energy_sharing_s_requests set status='denied', decided_at='2027-05-20Z' where id=$1", [request])
  expect((await values({ message: first.message })).holdReason).toBe('ediel_periodic_reason_object_not_assigned')
  await seed('delete from ediel_energy_sharing_s_requests where id=$1', [request])
  await sharing()
  expect((await values({ message: first.message })).status).toBe('qualified')
})

it.each(['held', 'ready', 'withdrawn', 'denied'])('en begäran som är %s ger ingen väntan', async status => {
  // Bara statusen spelar roll här, så övriga krav på raden kringgås.
  await db.exec('alter table ediel_energy_sharing_s_requests drop constraint ediel_energy_sharing_s_requests_hold, drop constraint ediel_energy_sharing_s_requests_sent, drop constraint ediel_energy_sharing_s_requests_retro')
  await sharing({ status })
  expect((await values()).holdReason).toBe('ediel_periodic_reason_object_not_assigned')
})

it.each<[string, Own['end'] | undefined, string, string, string | null]>([
  ['före start', undefined, '2027-04-28T23:00:00Z', '2027-04-29T23:00:00Z', 'ediel_periodic_reason_object_period_not_assigned'],
  ['över start', undefined, '2027-04-30T22:45:00Z', '2027-04-30T23:15:00Z', HOLD],
  ['från start', undefined, '2027-04-30T23:00:00Z', '2027-05-01T23:00:00Z', null],
  ['till nätägarens slut', { source: 'Z15S', at: '2027-05-10T23:00:00Z' }, '2027-05-09T23:00:00Z', '2027-05-10T23:00:00Z', null],
  ['över nätägarens slut', { source: 'Z15S', at: '2027-05-10T23:00:00Z' }, '2027-05-10T22:45:00Z', '2027-05-10T23:15:00Z', HOLD],
  ['efter nätägarens slut', { source: 'Z15S', at: '2027-05-10T23:00:00Z' }, '2027-05-10T23:00:00Z', '2027-05-11T23:00:00Z', 'ediel_periodic_reason_object_period_not_assigned'],
  ['till eget obekräftat slut', { source: 'Z18S', at: '2027-05-10T23:00:00Z' }, '2027-05-09T23:00:00Z', '2027-05-10T23:00:00Z', null],
  ['efter eget obekräftat slut', { source: 'Z18S', at: '2027-05-10T23:00:00Z' }, '2027-05-10T23:00:00Z', '2027-05-11T23:00:00Z', HOLD],
])('mätvärden %s', async (_name, end, start, stop, holdReason) => {
  await sharing({ end })
  expect((await values({ start, end: stop })).holdReason).toBe(holdReason)
  if (holdReason) await refused({ start, end: stop })
  else expect(await storage({ start, end: stop })).toHaveLength(1)
})

it('använder den nya delningen när en tidigare har slutat', async () => {
  await sharing({ start: '2027-03-31T23:00:00Z', end: { source: 'Z15S', at: '2027-04-30T23:00:00Z' } })
  const next = await sharing()
  expect((await values()).status).toBe('qualified')
  expect(await storage()).toMatchObject([{ grant: { id: next.relation } }])
})

it('kräver en person när två kunder har rätt till samma anläggning', async () => {
  await sharing(); await sharing({ customer: id(40) })
  expect((await values()).holdReason).toBe(HOLD)
  await refused()
})

it('stoppar nya mätvärden när bolaget stängs men behåller redan sparade kvittenser', async () => {
  const { relation } = await sharing(), saved = await storage()
  await seed("update ediel_energy_sharing_s_activations set revoked_at='2027-05-19Z', revoked_by=$1", [USER])
  expect((await values()).holdReason).toBe(HOLD)
  await refused()
  await seed("update ediel_energy_sharing_s_relations set end_source='Z15S',end_reason='B77',end_at='2027-05-15T23:00Z',end_time='202705160000',end_confirmed_at='2027-05-16Z' where id=$1", [relation])
  expect(await storage({ captured: [relation] })).toEqual(saved)
})

it('lägger mätvärden bara på tillståndets kund och aldrig i fakturering', async () => {
  await sharing()
  const point = id(50), contract = (customerId: string) => ({ metering: { capability: 'write', customerId, meteringPointId: point } })
  await seed("insert into gridex_correction_process.epochs(table_name) values('metering_points') on conflict do nothing")
  await seed('insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,gen_random_uuid(),$4)', [point, A, CUSTOMER[A], POINT])
  expect(await storage({ contract: contract(CUSTOMER[A]) })).toHaveLength(1)
  await refused({ contract: contract(CUSTOMER[B]) })
  await refused({ contract: { billing: { capability: 'write', customerId: CUSTOMER[A] } } })
  await seed('update metering_points set customer_id=$1 where id=$2', [CUSTOMER[B], point])
  await refused({ contract: contract(CUSTOMER[A]) })
})

it.each([true, false])('ett gammalt uppdrag utan eget tillstånd stoppar inte energidelningen (delning finns: %s)', async exists => {
  await seed("insert into platform_market_actors(id,name) values($1,'Ombud'),($2,'Nätägare')", [PROVIDER, NETWORK])
  await seed("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'ediel_id',$2,true)", [NETWORK, DSO])
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,status,scope_basis_version)
    values($1,$2,$9,$3,$4,$5,$6,'test','V','energidelning',$7,$8,array['quantity'],'2026-01-01Z',null,'2026-01-01Z','active',1)`, [id(60), A, PROVIDER, PROFILE, CUSTOMER[A], NETWORK, [POINT], [PRODUCT], B])
  if (exists) await sharing()
  expect(await values()).toMatchObject(exists ? { status: 'qualified' } : { status: 'held', holdReason: 'ediel_periodic_reason_current_contract_source_fact_required' })
})

const GAS = '8716867000016', PERIOD = 'ediel_periodic_reason_object_period_not_assigned', WRONG_PRODUCT = 'ediel_periodic_reason_object_product_not_assigned'
it.each<[string, Array<{ product: string, start?: string, status?: string }>, Own | null, string]>([
  ['produkten finns inte i uppdraget', [{ product: GAS }], null, WRONG_PRODUCT],
  ['varken produkten eller perioden finns i uppdraget', [{ product: GAS, start: '2027-06-01Z' }], null, WRONG_PRODUCT],
  ['uppdraget med en annan produkt väntar', [{ product: GAS, status: 'held' }], null, WRONG_PRODUCT],
  ['produkten finns men perioden är fel', [{ product: PRODUCT, start: '2027-06-01Z' }], null, PERIOD],
  ['produkten finns i ett uppdrag för en annan period', [{ product: GAS }, { product: PRODUCT, start: '2027-06-01Z' }], null, PERIOD],
  ['uppdraget med produkten väntar', [{ product: PRODUCT, status: 'held' }], null, 'ediel_periodic_reason_assignment_pending_approval'],
  ['energidelningen har produkten för en annan period', [{ product: GAS }], { start: '2027-05-25T23:00:00Z' }, PERIOD],
])('skiljer anläggning, produkt och period åt: %s', async (_name, assignments, shared, holdReason) => {
  for (const [i, own] of assignments.entries()) await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,status,scope_basis_version)
    values($1,$2,$9,$3,$4,$5,$6,'test','V','energidelning',$7,$8,array['quantity'],$10,null,'2026-01-01Z',$11,1)`,
  [id(60 + i), A, PROVIDER, PROFILE, CUSTOMER[A], NETWORK, [POINT], [own.product], B, own.start ?? '2026-01-01Z', own.status ?? 'active'])
  if (shared) await sharing(shared)
  expect(await values()).toMatchObject({ status: 'held', holdReason, expectedReasons: [] })
})

it('avgör varje serie för sig när filen har flera', async () => {
  const LATE = '735999000000000003', WAITS = '735999000000000004'
  await sharing(); await sharing({ point: LATE, start: '2027-05-15T23:00:00Z' }); await sharing({ point: WAITS, status: 'sent' })
  const wires: string[] = []
  for (const point of [POINT, OTHER, LATE, WAITS]) {
    const { message } = await values({ point })
    wires.push((await query<{ raw_payload: string }>('select raw_payload from ediel_messages where id=$1', [message]))[0].raw_payload)
  }
  const message = randomUUID()
  const series = wires.map((raw, i) => raw.slice(raw.indexOf('IDE+24+'), raw.indexOf('UNT+')).replace(/IDE\+24\+[^']+/, `IDE+24+TX${i}`))
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,status,raw_payload)
    values($1,$2,'test','inbound','edifact','UTILTS','E66',$3,'received',$4)`, [message, A, APP, wires[0].slice(0, wires[0].indexOf('IDE+24+')) + series.join('') + wires[0].slice(wires[0].indexOf('UNT+'))])
  expect(await values({ message })).toMatchObject({ status: 'held', holdReason: 'ediel_periodic_reason_object_not_assigned', expectedReasons: [], series: [
    { transactionIndex: 0, transactionId: 'TX0', holdReason: null, reasonCode: 'E23', basis: 'energy_sharing_s19' },
    { transactionIndex: 1, transactionId: 'TX1', holdReason: 'ediel_periodic_reason_object_not_assigned' },
    { transactionIndex: 2, transactionId: 'TX2', holdReason: 'ediel_periodic_reason_object_period_not_assigned' },
    { transactionIndex: 3, transactionId: 'TX3', holdReason: 'ediel_periodic_reason_sharing_permission_pending' },
  ] })
})

it('nås inte utifrån', async () => {
  const [row] = await query<{ n: number }>(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid=p.pronamespace, unnest(array['anon','authenticated','service_role']) r
    where s.nspname='gridex_ediel_services' and p.proname in ('sharing_value_scope_v1','sharing_grant_set_v1') and has_function_privilege(r,p.oid,'execute')`)
  expect(row.n).toBe(0)
})
