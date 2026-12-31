import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { captureBefore } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'

let db: Awaited<ReturnType<typeof createFullCanonicalDatabase>>
const company = randomUUID(), other = randomUUID(), customer = randomUUID(), actor = randomUUID()
const start = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10)
const refusal = 'ediel_transport_prodat_cancelled'
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
const gate = (message: string) => ask('select gridex_ediel_transport.require_prodat_not_cancelled_v1($1,$2)', [company, message])

/** Ett avtal med ett byte vars anmälan ligger i utkorgen. */
async function fixture(options: { site?: string; meter?: string; queue?: string; message?: string; status?: string } = {}) {
  const contract = randomUUID(), site = options.site ?? randomUUID(), meter = options.meter ?? randomUUID()
  const request = randomUUID(), message = randomUUID(), item = randomUUID(), outbound = randomUUID()
  if (!options.site) {
    await seed(`insert into customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'Prov')`, [site, company, customer])
    await seed(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id) values($1,$2,$3,$4,$4,$1::uuid::text)`, [meter, company, customer, site])
  }
  await seed(`insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,contract_name,status,signed_at)
    values($1,$2,$3,$4,$5,'Provavtal','signed',now())`, [contract, company, customer, site, meter])
  await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,contract_id,customer_contract_id,
    status,incoming_supplier_name,requested_start_date,outbound_z03_message_id) values($1,$2,$3,$4,$5,$6,$6,$7,'Prov',$8,$9)`,
  [request, company, customer, site, meter, contract, options.status ?? 'queued', start, message])
  await seed(`insert into outbound_requests(id,company_id,customer_id,request_type,source_type,source_id,status)
    values($1,$2,$3,'supplier_switch','supplier_switch_request',$4,'queued')`, [outbound, company, customer, request])
  await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,status,switch_request_id,outbound_request_id,
    rule_profile_version_id,rule_pack_checksum,canonical_rule_pack_id,communication_route_id,route_profile_id,application_reference,source_operation_id)
    values($1,$2,'outbound','PRODAT','Z03',$3,$4,$5,gen_random_uuid(),repeat('a',64),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'23-DDQ-PRODAT',$1::uuid::text)`,
  [message, company, options.message ?? 'queued', request, outbound])
  await seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,message_family,message_code)
    values($1,$2,$3,$4,$1::uuid::text,'PRODAT','Z03')`, [item, company, message, options.queue ?? 'queued'])
  return { contract, site, meter, request, message, item, outbound }
}
type Fixture = Awaited<ReturnType<typeof fixture>>

const withdraw = async (f: Fixture, channel: string) => {
  if (channel === 'portal') {
    await ask(`insert into customer_legal_records(company_id,customer_id,contract_id,kind,legal_basis,occurred_on,details)
      values($1,$2,$3,'withdrawal_request','Prov',current_date,$4)`,
    [company, customer, f.contract, { channel, receiptReference: `ANGER-${f.contract.slice(0, 8).toUpperCase()}` }])
  } else {
    await ask(`insert into customer_cases(company_id,customer_id,customer_contract_id,site_id,metering_point_id,case_type,status,title,source,metadata)
      values($1,$2,$3,$4,$5,'withdrawal','billing_blocked','Ånger registrerad','customer_card_contract_withdrawal_v1',$6)`,
    [company, customer, f.contract, f.site, f.meter, { receivedChannel: channel }])
  }
  return (await ask(`select * from customer_cases where company_id=$1 and customer_contract_id=$2 and case_type='withdrawal'`, [company, f.contract]))[0]
}
const state = async (f: Fixture) => ({
  request: (await ask('select status from supplier_switch_requests where id=$1', [f.request]))[0].status,
  message: (await ask('select status from ediel_messages where id=$1', [f.message]))[0].status,
  queue: (await ask('select status from ediel_outbox where id=$1', [f.item]))[0].status,
  outbound: (await ask('select status from outbound_requests where id=$1', [f.outbound]))[0].status,
})
const recalls = (f: Fixture) => ask(`select priority,status,title,description from customer_operation_tasks
  where company_id=$1 and task_type='confirmed_switch_customer_ended' and metadata->>'switchRequestId'=$2`, [company, f.request])

beforeAll(async () => {
  db = await createFullCanonicalDatabase(captureBefore('20270120679283_portal_withdrawal_hold'))
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  for (const id of [company, other]) await seed(`insert into companies(id,name,status,is_active) values($1,'Prov','active',true)`, [id])
  await seed(`insert into customers(id,company_id,email) values($1,$2,'prov@example.invalid')`, [customer, company])
  await seed(`insert into auth.users(id,email) values($1,'handlaggare@example.invalid')`, [actor])
  await db.exec(readFileSync('supabase/migrations/20270120679283_portal_withdrawal_hold.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/20270120679299_withdrawal_stops_switch.sql', 'utf8'))
}, 180000)
afterAll(async () => { await db?.close() })

it.each(['portal', 'phone', 'email', 'letter'])('stoppar ett byte i utkorgen när ångern kommer via %s', async channel => {
  const f = await fixture()
  await expect(gate(f.message)).resolves.toBeDefined()
  const work = await withdraw(f, channel)
  expect(await state(f)).toEqual({ request: 'cancelled_before_start', message: 'cancelled', queue: 'superseded', outbound: 'cancelled' })
  expect(work).toMatchObject({ withdrawal_scenario: 'before_prodat_sent', switch_can_be_stopped: true })
  expect(await recalls(f)).toEqual([])
  await expect(gate(f.message)).rejects.toMatchObject({ code: '23514', message: refusal })
})

it('rör inte ett annat avtal på samma mätpunkt', async () => {
  const f = await fixture()
  await withdraw(f, 'phone')
  const neighbour = await fixture({ site: f.site, meter: f.meter, status: 'prepared' })
  expect(await state(neighbour)).toEqual({ request: 'prepared', message: 'queued', queue: 'queued', outbound: 'queued' })
  await expect(gate(neighbour.message)).resolves.toBeDefined()
})

it('nekar sändaren som redan har hämtat raden men inte har börjat sända', async () => {
  const f = await fixture({ queue: 'sending', message: 'queued' })
  await withdraw(f, 'letter')
  expect((await state(f)).request).toBe('cancelled_before_start')
  await expect(gate(f.message)).rejects.toMatchObject({ code: '23514', message: refusal })
})

it('stoppar vid sändningens sista kontroll även när meddelandet självt inte hann avbrytas', async () => {
  const f = await fixture()
  await withdraw(f, 'email')
  await seed(`update ediel_messages set status='queued' where id=$1`, [f.message])
  await expect(gate(f.message)).rejects.toMatchObject({ code: '23514', message: refusal })
})

it.each(['entered', 'sent', 'accepted'])('ger ett brådskande ärende om återtag när bytet är %s', async phase => {
  const f = await fixture(phase === 'entered' ? { queue: 'sending' }
    : { queue: 'sent', message: 'sent', status: phase === 'sent' ? 'submitted' : 'accepted' })
  if (phase === 'entered') await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
    values(gen_random_uuid(),$1,$2,'test',gen_random_uuid(),'{}','{}',now())`, [f.message, company])
  const before = await state(f)
  const work = await withdraw(f, 'phone')
  expect(await state(f)).toEqual(before)
  expect(await ask('select lifecycle_blocked from supplier_switch_requests where id=$1', [f.request])).toEqual([{ lifecycle_blocked: false }])
  expect(work).toMatchObject({ withdrawal_scenario: 'after_prodat_before_start', cancellation_required: true, priority: 'urgent' })
  const tasks = await recalls(f)
  expect(tasks).toEqual([expect.objectContaining({ priority: 'critical', status: 'open', title: 'Återta bytet i dag: kunden har ångrat avtalet' })])
  expect(`${tasks[0].title} ${tasks[0].description} ${work.next_action}`).not.toMatch(/Z0\d|PRODAT|APERAK|SMTP|tenant/i)
  // Samma ånger en gång till ger inget andra ärende.
  await withdraw(f, 'email').catch(() => null)
  expect(await recalls(f)).toHaveLength(1)
})

it('släpper fram återtaget men inte ett nytt byte', async () => {
  const f = await fixture({ queue: 'sent', message: 'sent', status: 'submitted' })
  await withdraw(f, 'phone')
  const recall = randomUUID()
  await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,status,switch_request_id)
    values($1,$2,'outbound','PRODAT','Z03','queued',$3)`, [recall, company, f.request])
  await expect(gate(recall)).rejects.toMatchObject({ message: refusal })
  await seed(`insert into gridex_switch_cancellations.origins(id,company_id,switch_id,original_message_id,original_hash,intent_id,outbound_request_id,actor_user_id,message_id,payload_hash,basis,intent_binding)
    values(gen_random_uuid(),$1,$2,$3,'x',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),$4,'x','{}','{}')`, [company, f.request, f.message, recall])
  await expect(gate(recall)).resolves.toBeDefined()
  await expect(ask(`insert into supplier_switch_requests(company_id,customer_id,site_id,metering_point_id,contract_id,status,incoming_supplier_name)
    values($1,$2,$3,$4,$5,'prepared','Prov')`, [company, customer, f.site, f.meter, f.contract])).rejects.toThrow('portal_withdrawal_switch_on_hold')
})

it('släpper spärren när ärendet makuleras, och ett annat bolags ärende spärrar inget', async () => {
  const f = await fixture()
  await seed(`insert into customer_cases(company_id,customer_id,customer_contract_id,case_type,status,title) values($1,$2,$3,'withdrawal','open','Prov')`,
    [other, customer, f.contract])
  await expect(gate(f.message)).resolves.toBeDefined()
  const g = await fixture()
  await withdraw(g, 'phone')
  const held = async () => (await ask('select gridex_case_confirmation.withdrawal_stops_agreement_v1($1,$2) as held', [company, g.contract]))[0].held
  expect(await held()).toBe(true)
  await ask(`update customer_cases set status='cancelled' where company_id=$1 and customer_contract_id=$2`, [company, g.contract])
  expect(await held()).toBe(false)
})

it('kräver inte längre egen handläggning bara för att avtalet har ett byte', async () => {
  const followUp = async (f: Fixture) => (await ask(`select gridex_case_confirmation.withdrawal_impact_v1($1,$2,$3)->'requiresFollowUp' as follow`,
    [company, customer, f.contract]))[0].follow
  expect(await followUp(await fixture())).toBe(false)
  const started = await fixture()
  await seed(`update customer_contracts set actual_start_date=current_date-3 where id=$1`, [started.contract])
  expect(await followUp(started)).toBe(true)
})

// Ärenden utan avtal. Handläggaren har valt hela kunden, en anläggning eller en mätpunkt.
const scoped = async (scopeType: string, scopeId: string | null, extra: { switchId?: string } = {}) => (await ask(`insert into customer_cases(company_id,customer_id,supplier_switch_request_id,case_type,status,title,source,metadata)
  values($1,$2,$3,'withdrawal','billing_blocked','Ånger registrerad','customer_card_lifecycle_action',$4) returning *`, [company, customer, extra.switchId ?? null, { scopeType, scopeId }]))[0]
const makulera = () => ask(`update customer_cases set status='cancelled' where company_id=$1 and case_type='withdrawal' and customer_contract_id is null`, [company])
const stoppedState = { request: 'cancelled_before_start', message: 'cancelled', queue: 'superseded', outbound: 'cancelled' }
const waiting = { request: 'prepared', message: 'queued', queue: 'queued', outbound: 'queued' }
const unlink = (f: Fixture) => seed('update supplier_switch_requests set contract_id=null,customer_contract_id=null where id=$1', [f.request])

describe('ånger utan ett bestämt avtal', () => {
  afterEach(makulera)
  it('hela kunden: varje köad anmälan stoppas, inte bara den nyaste', async () => {
    const all = [await fixture(), await fixture(), await fixture()]
    await unlink(all[1])
    await scoped('customer', null, { switchId: all[2].request })
    for (const f of all) {
      expect(await state(f)).toEqual(stoppedState)
      await expect(gate(f.message)).rejects.toMatchObject({ message: refusal })
    }
  })
  it.each(['site', 'metering_point'])('%s: allt på platsen stoppas, men inget på kundens andra platser', async type => {
    const a = await fixture(), other = await fixture({ status: 'prepared' })
    await scoped(type, type === 'site' ? a.site : a.meter)
    expect(await state(a)).toEqual(stoppedState)
    expect(await state(other)).toEqual(waiting)
    await expect(gate(other.message)).resolves.toBeDefined()
  })
  it('varje redan skickat byte får ett eget brådskande ärende som står kvar när kunden avslutas', async () => {
    const old = await fixture({ queue: 'sent', message: 'sent', status: 'submitted' }), last = await fixture({ queue: 'sent', message: 'sent', status: 'submitted' })
    await scoped('customer', null, { switchId: last.request })
    for (const f of [old, last]) {
      // Samma ändring som när kundkortet arkiveras. Raden får inte stänga ärendet.
      expect(await recalls(f)).toEqual([expect.objectContaining({ status: 'open', priority: 'critical' })])
      await ask(`update supplier_switch_requests set status='failed' where id=$1`, [f.request])
      expect(await recalls(f)).toEqual([expect.objectContaining({ status: 'open' })])
      await ask(`update supplier_switch_requests set status='cancelled_before_start' where id=$1`, [f.request])
      expect(await recalls(f)).toEqual([expect.objectContaining({ status: 'done' })])
    }
    const [{ body }] = await ask(`select pg_get_functiondef('public.gridex_archive_customer_v1(uuid,uuid,uuid,text)'::regprocedure) as body`)
    expect(body).toContain("t.task_type = 'confirmed_switch_customer_ended'")
  })
  it('ett avtal som kunden tecknar efter ångern berörs inte', async () => {
    await scoped('customer', null)
    const later = await fixture({ status: 'prepared' })
    expect(await state(later)).toEqual(waiting)
    await expect(gate(later.message)).resolves.toBeDefined()
  })
})

it('ett byte utan avtalskoppling stoppas när avtalets ånger registreras', async () => {
  const f = await fixture(), other = await fixture({ status: 'prepared' })
  await unlink(f); await unlink(other)
  await withdraw(f, 'phone')
  expect(await state(f)).toEqual(stoppedState)
  await expect(gate(f.message)).rejects.toMatchObject({ message: refusal })
  expect(await state(other)).toEqual(waiting)
})

it('ett misslyckat byte vars leverans är osäker ger ett ärende om återtag', async () => {
  const f = await fixture({ queue: 'delivery_uncertain', message: 'queued', status: 'failed' })
  const work = await withdraw(f, 'phone')
  expect(work).toMatchObject({ withdrawal_scenario: 'after_prodat_before_start', cancellation_required: true })
  expect(await recalls(f)).toHaveLength(1)
  expect((await state(f)).request).toBe('cancellation_requested')
  await expect(gate(f.message)).rejects.toMatchObject({ message: refusal })
})
it('ett gammalt misslyckat byte utan utskick lämnas orört', async () => {
  const f = await fixture({ queue: 'superseded', message: 'cancelled', status: 'failed' })
  await withdraw(f, 'phone')
  expect((await state(f)).request).toBe('failed'); expect(await recalls(f)).toEqual([])
})

it('ett ärende som blir en ånger i efterhand ger samma stopp', async () => {
  const f = await fixture()
  const [work] = await ask(`insert into customer_cases(company_id,customer_id,customer_contract_id,case_type,status,title) values($1,$2,$3,'other','open','Prov') returning id`, [company, customer, f.contract])
  await expect(gate(f.message)).resolves.toBeDefined()
  await ask(`update customer_cases set case_type='withdrawal' where id=$1`, [work.id])
  expect(await state(f)).toEqual(stoppedState)
  // En vanlig ändring av ärendet kör inte om stoppet.
  const at = async () => (await ask(`select metadata#>>'{switchStop,at}' as at from customer_cases where id=$1`, [work.id]))[0].at
  const before = await at()
  await ask(`update customer_cases set next_action='Prov' where id=$1`, [work.id])
  expect(await at()).toBe(before)
})

it.each(['cancellation_requested', 'cancelled_before_start'])('ett byte med status %s sänds aldrig, även utan ångerärende', async status => {
  const f = await fixture({ status })
  await expect(gate(f.message)).rejects.toMatchObject({ message: refusal })
})
