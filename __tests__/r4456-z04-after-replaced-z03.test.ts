// r4456: PB.03, NY.53, NY.63
// Ett köat Z03 har ersatts och bara ersättaren har sänts. Nätets Z04 med framtida start hör till ersättaren.
// Hela databasen i PGlite, och meddelandet går genom det riktiga inkommande flödet. Två delar är ersatta: bindningen
// och köandet av det nya Z03:t, som kräver ett helt marknadsunderlag. De körs på riktigt i det nativa provet
// scripts/ediel-corrected-customer-sources-native.test.ts, där samma fall finns. Inget sänds.
import { qualifyNetwork, seedNetworkCompany } from './helpers/productionReceiptStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import { installReceivedProdat } from './helpers/installReceivedProdat'
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { stockholmDay } from './helpers/registeredSupplyBasisFixture'
import { mailIn } from './helpers/prodatMailStack'
import { changeWire } from './fixtures/prodat-meter-exchange'
import { inspectStructuralReadset } from '@/lib/ediel/sources/structuralSourceReadset'
import { clientA, clientB, gridex, NETWORK, receive, smtpEnvironment, startSupplyReceptionStack, type Company } from './helpers/supplyReceptionStack'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

// Provstacken installerar 26.A och skapar E2SE6A. Även PGlite ska se samma
// mottagningsdag efter årsskiftet, innan 27.A tar över i april.
vi.hoisted(() => { vi.setSystemTime(new Date('2027-01-05T10:00:00+01:00')) })

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => { const reply = client.rpc(name, args); return Object.assign(reply, { abortSignal: () => reply }) } } }
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { sendAnswer, readAnswerView } from '@/lib/ediel/answers/gridOwnerAnswer'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { supabaseService } from '@/lib/supabase/service'

type Subtype = 'L' | 'LK'
const T = 120_000, START = stockholmDay(20), BRP = '99876', IDENTITY = '199001011234'
const REASON = { L: 'Z22', LK: 'Z23' } as const
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
/** Skriver det som provet inte skapar genom appen, utan att starta tabellens regler. */
async function tamper(statement: string, params: unknown[] = []) {
  await io.db.exec('set session_replication_role = replica')
  try { await io.db.query(statement, params) } finally { await io.db.exec('set session_replication_role = origin') }
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(installReceivedProdat)
  for (const [subtype, process, event] of [['L', 'supplier_switch_confirmation', 'confirm_supplier_change'], ['LK', 'customer_and_supplier_change_confirmation', 'confirm_customer_and_supplier_change']] as const) {
    await io.db.query(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select id,'Z04',$1,'inbound',$2,'PRODAT:Z04:'||$1||':26.A:r3',$3::jsonb,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`,
    [subtype, process, JSON.stringify({ family: 'PRODAT', source: 'canonical-db-rule-pack', senderRole: 'grid_owner', messageCode: 'Z04', guideVersion: '26.A', receiverRole: 'supplier', businessEvent: event, guideRevision: '3',
      semanticSource: 'Swedish PRODAT 26.A', businessProcess: process, canonicalDirection: 'inbound', transactionSubtype: subtype, reasonForTransaction: REASON[subtype], semanticHardeningVersion: '2026-08-22.prodat-26a.v1' })])
    await io.db.query(`insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'Z04',$1,'inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`, [subtype])
  }
  await seedNetworkCompany(io.db)
  for (const [i, company] of [gridex, clientA].entries()) await qualifyNetwork(io.db, company, i + 1)
  await applyForwardMigration(io.db, '20270120680626_sim12_renewed_confirmation')
  await applyForwardMigration(io.db, '20270120680627_sim12_unknown_installation')
  await applyForwardMigration(io.db, '20270120680642_automatic_refusals')
  await io.db.exec(`
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z04','C','inbound','supplier_switch_cancellation_response','PRODAT:Z04:C:26.A:r3',
        profile || '{"transactionSubtype":"C","reasonForTransaction":"Z24","businessProcess":"supplier_switch_cancellation_response","businessEvent":"supplier_switch_cancellation_confirmed"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:D:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z04','C','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z04:C:26.A:r3';
  `)
  // Bindningen för över ärendereferensen ur meddelandet till ärendet, som den riktiga gör.
  await io.db.exec(`
    create or replace function public.ediel_bind_switch_original_v1(p_company_id uuid, p_switch_id uuid, p_message_id uuid, p_actor_user_id uuid) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' set session_replication_role to 'replica' as $f$ begin
      if (select outbound_z03_message_id from public.supplier_switch_requests where id = p_switch_id) is not null then raise exception 'already_bound'; end if;
      update public.supplier_switch_requests set outbound_z03_message_id = p_message_id, status = 'queued',
        rff_li_reference = (select gridex_received_sources.switch_origin_wire_v1(raw_payload) #>> '{objects,0,li}' from public.ediel_messages where id = p_message_id) where id = p_switch_id;
      return jsonb_build_object('status', 'bound', 'messageId', p_message_id); end $f$;
    create or replace function public.gridex_enqueue_normal_supplier_switch_v1(p_company_id uuid, p_switch_id uuid, p_intent_id uuid, p_message_id uuid, p_outbound_request_id uuid, p_actor_user_id uuid, p_expected_payload_hash text) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' set session_replication_role to 'replica' as $f$ begin
      update public.ediel_messages set status = 'queued' where id = p_message_id;
      return jsonb_build_object('status', 'queued', 'messageId', p_message_id); end $f$`)
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

type Case = Awaited<ReturnType<typeof replacedAndSent>>
const z03Wire = (c: Company, point: string, li: string, subtype: Subtype) => {
  const body = ['UNH+1+PRODAT:D:97A:UN:E2SE6A', `BGM+Z03+${li}D+9+AB`, `NAD+FR+${c.ediel}:160:SVK`, `NAD+DO+${NETWORK}:160:SVK`, `LIN+1++${point}:::9`, `DTM+92:${START.replaceAll('-', '')}0000:203`,
    'CCI++Z13', `CAV+${REASON[subtype]}`, 'RFF+Z05:TES', `RFF+LI:${li}`, `NAD+UD+${IDENTITY}:SE2:260++Syntetisk Kund+Provgatan 1+Provstad++12345+SE`, `NAD+IT+${point}::9`]
  return `UNA:+.? '${[`UNB+UNOC:3+${c.ediel}:14+${NETWORK}:14+261201:1200+${li.slice(-10)}++23-DDQ-PRODAT`, ...body, `UNT+${body.length + 1}+1`, `UNZ+1+${li.slice(-10)}`].join("'")}'`
}
const reference = () => `LI${randomUUID().replaceAll('-', '').toUpperCase()}`

/** Ärendet med ett köat Z03 som ersätts av ett nytt, och ett kvitto på att e-postservern tog emot det nya. */
async function replacedAndSent(c: Company, subtype: Subtype, point: string) {
  const [site, pointId, contract, switchId, oldId, newId, oldRequest, newRequest] = Array.from({ length: 8 }, () => randomUUID())
  const [existing] = await rows<{ id: string }>('select id from customers where company_id=$1 and personal_number=$2', [c.id, IDENTITY])
  const customer = existing?.id ?? randomUUID()
  const oldLi = reference(), newLi = reference()
  if (!existing) await tamper(`insert into customers(id,company_id,customer_type,full_name,personal_number) values ($1,$2,'private','Syntetisk Kund',$3)`, [customer, c.id, IDENTITY])
  await tamper(`insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id) values ($1,$2,$3,$4,$5)`, [site, c.id, customer, point, c.grid])
  await tamper(`insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
    values ($1,$2,$3,$4,$4,$5,$5,$5,$6,$7,'TES')`, [pointId, c.id, customer, site, point, c.grid, NETWORK])
  await tamper(`insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status,signed_at,contract_version,signed_version,requested_start_date) values ($1,$2,$3,$4,$5,'signed',now()-interval '1 day','v1','v1',$6)`, [contract, c.id, customer, site, pointId, START])
  await tamper(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,customer_contract_id,contract_id,grid_owner_id,request_type,incoming_supplier_name,status,outbound_z03_message_id,rff_li_reference,requested_start_date,prodat_variant,prodat_reason)
    values ($1,$2,$3,$4,$5,$6,$6,$7,$8,'Syntetisk leverantör','queued',$9,$10,$11,$12,$13)`, [switchId, c.id, customer, site, pointId, contract, c.grid, subtype === 'L' ? 'switch' : 'move_in', oldId, oldLi, START, subtype, REASON[subtype]])
  await tamper(`insert into outbound_requests(id,company_id,customer_id,request_type,source_type,source_id,status,payload) values ($1,$2,$3,'supplier_switch','supplier_switch_request',$4,'queued','{"environment":"test"}')`, [oldRequest, c.id, customer, switchId])
  const save = async (id: string, li: string, status: string, request: string | null) => {
    const raw = z03Wire(c, point, li, subtype)
    await tamper(`insert into ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,customer_id,site_id,metering_point_id,switch_request_id,source_operation_id,intent_id,outbound_request_id,status,raw_payload,immutable_payload_hash,immutable_rendered_at,created_by,sender_ediel_id,receiver_ediel_id,application_reference,communication_route_id,route_profile_id,canonical_rule_pack_id,rule_profile_version_id,rule_pack_checksum)
      select $1,$2,'outbound','edifact','PRODAT','Z03','test',$3,$4,$5,$6::uuid,$6::uuid::text,$7,$8,$9,$10,$11,now(),$12,$13,$14,'23-DDQ-PRODAT',$15,$16,id,gen_random_uuid(),source_hash from ediel_rule_packs where family='PRODAT' and guide_version='26.A'`, [id, c.id, customer, site, pointId, switchId, randomUUID(), request, status, raw, sha256(raw), c.actor, c.ediel, NETWORK, c.route, c.profile])
    return raw
  }
  const oldRaw = await save(oldId, oldLi, 'queued', oldRequest)
  await tamper(`insert into ediel_outbox(company_id,ediel_message_id,lock_key,status) values ($1,$2::uuid,$2::uuid::text,'queued')`, [c.id, oldId])
  await tamper(`insert into gridex_received_sources.switch_originals(message_id,company_id,switch_id,intent_id,outbound_request_id,payload_hash,contract_id,contract_hash,original_object,previous_switch,resulting_switch,actor_user_id)
    values ($1,$2,$3,$4,$5,$6,$7,'h','{}','{"status":"draft","rff_li_reference":null}','{}',$8)`, [oldId, c.id, switchId, randomUUID(), oldRequest, sha256(oldRaw), contract, c.actor])

  const newRaw = await save(newId, newLi, 'draft', null)
  const replaced = await supabaseService.rpc('ediel_replace_unsent_switch_z03_v1', { p_company_id: c.id, p_switch_id: switchId, p_environment: 'test', p_actor_user_id: c.actor, p_message_id: newId, p_expected_payload_hash: sha256(newRaw), p_replaces_message_id: oldId,
    p_outbound_request: { id: newRequest, customer_id: customer, channel_type: 'ediel_partner', ack_policy: {}, blocking_reasons: [], required_admin_actions: [], route_decision_payload: {}, payload: { environment: 'test' } } })
  expect(replaced.error).toBeNull()
  expect(replaced.data).toMatchObject({ status: 'queued', messageId: newId, cancelledMessageIds: [oldId] })
  expect(await rows(`select id,status from ediel_messages where switch_request_id=$1 order by status`, [switchId])).toEqual([{ id: oldId, status: 'cancelled' }, { id: newId, status: 'queued' }])
  expect(await rows(`select outbound_z03_message_id message,rff_li_reference li from supplier_switch_requests where id=$1`, [switchId])).toEqual([{ message: newId, li: newLi }])

  await tamper(`update ediel_messages set status='sent',message_sent_at=now() where id=$1`, [newId])
  await tamper(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification,provider_result)
    values (gen_random_uuid(),$1,$2,'test',$3,'{}',$4::jsonb,now(),now(),'accepted','{"accepted":["recipient@example.invalid"],"rejected":[]}')`, [newId, c.id, c.actor, JSON.stringify({ originalHash: sha256(newRaw), to: 'recipient@example.invalid' })])
  return { c, subtype, point, customer, site, pointId, contract, switchId, oldId, newId, oldRequest, newRequest, oldLi, newLi }
}

const z04 = (k: Case, li: string) => {
  const wire = buildCancellationProspectiveZ04({ external: k.point, receiver: NETWORK, sender: k.c.ediel, brpEdielId: BRP, customerIdentity: { id: IDENTITY }, gridAreaCode: 'TES', caseReference: li, requestedStartDate: START })
  const own = wire.replace("CAV+Z22'", `CAV+${REASON[k.subtype]}'`)
  expect(own).toContain(`CAV+${REASON[k.subtype]}'`)
  return own
}
const arrive = async (k: Case, li: string) => {
  const id = await receive(io.db, k.c, z04(k, li), undefined, k.subtype)
  // Intaget hittar utskicket på ärendereferensen, även det avbrutna, och länkar meddelandet till det.
  await tamper(`update ediel_messages set outbound_request_id=$2,customer_id=$3,site_id=$4,metering_point_id=$5 where id=$1`, [id, li === k.newLi ? k.newRequest : k.oldRequest, k.customer, k.site, k.pointId])
  await processInboundEdielMessage({ actorUserId: k.c.actor, edielMessageId: id })
  return id
}
/** Allt som en bekräftad eller startad leverans skulle ändra i bolaget. */
const market = async (c: Company) => (await rows<{ state: Record<string, unknown> }>(`select jsonb_build_object(
  'periods',(select coalesce(jsonb_agg(to_jsonb(p) order by id),'[]') from customer_supply_periods p where company_id=$1),
  'switches',(select jsonb_agg(to_jsonb(s) order by id) from supplier_switch_requests s where company_id=$1),
  'contracts',(select jsonb_agg(to_jsonb(k) order by id) from customer_contracts k where company_id=$1),
  'originals',(select jsonb_agg(to_jsonb(m) order by id) from ediel_messages m where company_id=$1 and direction='outbound' and message_code='Z03'),
  'requests',(select jsonb_agg(to_jsonb(r) order by id) from outbound_requests r where company_id=$1),
  'confirmations',(select coalesce(jsonb_agg(to_jsonb(n) order by source_message_id),'[]') from gridex_received_sources.normal_switch_confirmations n where company_id=$1),
  'activations',(select coalesce(jsonb_agg(to_jsonb(a) order by period_id),'[]') from gridex_received_sources.normal_supply_activations a where company_id=$1)) state`, [c.id]))[0].state
const partition = async (id: string) => (await rows<{ own: unknown }>(`select payload->'sourceObjectPartition' own from ediel_message_events where ediel_message_id=$1 and payload ? 'sourceObjectPartition' order by created_at desc limit 1`, [id]))[0]?.own

describe.each([['L', gridex, '735123456789012345'], ['LK', clientA, '735123456789012352']] as const)('Z04%s med framtida start när Z03 har ersatts', (subtype, c, point) => {
  let k: Case
  beforeAll(async () => { k = await replacedAndSent(c, subtype, point) }, T)

  it('107 håller AT-08 för känd kund men avvisar en helt främmande bekräftelse även under pågående byte', async () => {
    const point = '735999999999999997'
    const li = 'OKAND1700000000000'
    const before = await market(c)
    const process = async (customer: string) => {
      // Som sim/b9-sista.sim.test.ts: både LIN/NAD+IT och RFF+LI är okända.
      const raw = z04({ ...k, point }, li).replace(IDENTITY, customer)
      expect(raw).toContain('NAD+UD+' + customer + ':SE2:260')
      expect(raw).toContain('NAD+IT+' + point)
      expect(raw).toContain('RFF+LI:' + li)
      const id = await receive(io.db, c, raw, undefined, subtype)
      for (let i = 0; i < 2; i++) await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
      const replies = await rows<{ family: string; outcome: string; raw: string }>(
        "select message_family family,ack_outcome outcome,raw_payload raw from ediel_messages where related_message_id=$1 and direction='outbound' order by family", [id])
      const tasks = await rows(`select t.status, t.due_at=m.message_received_at+interval '30 minutes' on_time
        from customer_operation_tasks t join ediel_messages m on t.metadata->>'edielMessageId'=m.id::text
        where m.id=$1 and t.company_id=$2 and t.task_type='ediel_answer_review'`, [id, c.id])
      return { tasks, replies }
    }

    const known = await process(IDENTITY)
    expect(known.tasks).toEqual([{ status: 'open', on_time: true }])
    expect(known.replies).toMatchObject([{ family: 'CONTRL', outcome: 'positive' }])
    expect(await market(c)).toEqual(before)

    const foreign = await process('197804048888')
    expect(foreign.tasks).toEqual([])
    expect(foreign.replies).toMatchObject([
      { family: 'APERAK', outcome: 'negative' }, { family: 'CONTRL', outcome: 'positive' },
    ])
    const negative = foreign.replies[0].raw
    expect(negative).toMatch(/BGM\+[^']*\+34'/)
    expect(negative).toContain('ERC+40')
    expect(negative).toMatch(/FTX\+[^']*105/)
    expect(negative).toContain('RFF+LI:' + li)
    expect(await market(c)).toEqual(before)
  }, T)

  it('med det avbrutna Z03:ts referens hålls, och ingenting ändras', async () => {
    const before = await market(c), id = await arrive(k, k.oldLi)
    expect(await partition(id)).toEqual([expect.objectContaining({ disposition: 'held', reason: 'normal_z04_exact_sent_original_required' })])
    expect(await market(c)).toEqual(before)
    expect(await rows(`select id from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='positive'`, [id])).toEqual([])
  }, T)

  it('med ersättarens referens ger en leveransperiod, bunden till det nya originalet, och tidskörningen före startdagen ändrar ingenting', async () => {
    const id = await arrive(k, k.newLi)
    expect(await partition(id)).toEqual([expect.objectContaining({ disposition: 'applied' })])
    const periods = await rows(`select status,start_date::text start,market_start_at at,actual_start_date actual,contract_id contract,metering_point_id point,source_message_id source,source_switch_request_id switch,metadata#>>'{normalSourceBasis,originalMessageId}' original
      from customer_supply_periods where company_id=$1`, [c.id])
    expect(periods).toEqual([{ status: 'confirmed_by_grid_owner', start: START, at: new Date(`${START}T00:00:00+01:00`), actual: null, contract: k.contract, point: k.pointId, source: id, switch: k.switchId, original: k.newId }])
    expect(await rows(`select original_message_id original,switch_id switch,source_object->>'li' li,source_object->>'reason' reason from gridex_received_sources.normal_switch_confirmations where company_id=$1`, [c.id])).toEqual([{ original: k.newId, switch: k.switchId, li: k.newLi, reason: REASON[subtype] }])
    expect(await rows(`select status,inbound_z04_message_id z04,outbound_z03_message_id z03,confirmed_start_date::text start from supplier_switch_requests where id=$1`, [k.switchId])).toEqual([{ status: 'accepted', z04: id, z03: k.newId, start: START }])

    const before = await market(c)
    expect(await advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 })).toEqual({ updated: 0 })
    // Ett svar utan skäl: handläggaren har rätt att köra, och det är startdagen som håller leveransen.
    const swept = await supabaseService.rpc('ediel_advance_supply_deadlines_v1', { p_company_id: c.id, p_actor_user_id: c.actor, p_limit: 10 })
    expect(swept.data).toEqual({ updated: 0, normalActivated: 0 })
    expect(await market(c)).toEqual(before)
  }, T)
  it('SIM-12 låter ett nytt datum på samma ärende följa ett avslutat återtag och behåller den gamla perioden', async () => {
    const next = stockholmDay(27)
    const process = async (wire: string, type: Subtype | 'C', minute: number) => {
      const id = await receive(io.db, c, wire, new Date(Date.now() + minute * 60_000).toISOString(), type)
      await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
      return id
    }
    const cancel = await process(z04(k, k.newLi).replace('CAV+' + REASON[subtype], 'CAV+Z24'), 'C', 1)
    expect(await partition(cancel)).toEqual([expect.objectContaining({ disposition: 'applied' })])
    const later = () => z04(k, k.newLi).replaceAll(START.replaceAll('-', ''), next.replaceAll('-', ''))
    const before = await market(c)
    const near = await process(later().replace(k.newLi, k.newLi.slice(0, -1) + 'X'), subtype, 2)
    expect(await partition(near)).toEqual([expect.objectContaining({ disposition: 'held' })])
    const wrong = await process(later().replace('NAD+UD+' + IDENTITY, 'NAD+UD+199001011235'), subtype, 3)
    expect(await partition(wrong)).toEqual([expect.objectContaining({ disposition: 'held' })])
    const other = c === gridex ? clientA : gridex
    const cross = await receive(io.db, other, later().replaceAll(c.ediel + ':14', other.ediel + ':14').replaceAll(c.ediel + ':160', other.ediel + ':160'), undefined, subtype)
    await processInboundEdielMessage({ actorUserId: other.actor, edielMessageId: cross })
    // Det andra bolaget kan ha en nästan-träff eller vara helt utan kund.
    // Ingetdera får skapa en period eller godkänna vårt byte.
    expect(await rows('select id from customer_supply_periods where source_message_id=$1', [cross])).toEqual([])
    expect(await rows("select id from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='positive'", [cross])).toEqual([])
    expect(await market(c)).toEqual(before)

    // Ett aktivt ångerärende blockerar ett annars helt giltigt original.
    const withdrawal = randomUUID()
    await tamper("insert into customer_cases(id,company_id,customer_id,customer_contract_id,supplier_switch_request_id,case_type,title) values($1,$2,$3,$4,$5,'withdrawal','Ånger')",
      [withdrawal, c.id, k.customer, k.contract, k.switchId])
    const stop = await process(later(), subtype, 4)
    expect(await partition(stop)).toEqual([expect.objectContaining({ disposition: 'held', reason: 'normal_z04_reconfirmation_blocked' })])
    expect(await market(c)).toEqual(before)
    await tamper('delete from customer_cases where id=$1', [withdrawal])
    const id = await process(later(), subtype, 5)
    expect(await partition(id)).toEqual([expect.objectContaining({ disposition: 'applied' })])
    const periods = () => rows('select status,start_date::text from customer_supply_periods where source_switch_request_id=$1 order by start_date', [k.switchId])
    const expected = [{ status: 'cancelled', start_date: START }, { status: 'confirmed_by_grid_owner', start_date: next }]
    expect(await periods()).toEqual(expected)
    expect(await rows("select id from customer_operation_tasks where metadata->>'edielMessageId'=$1 and status='open'", [id])).toEqual([])
    expect(await rows("select n.previous_period_id=p.id linked from gridex_received_sources.normal_switch_confirmations n join customer_supply_periods p on p.source_switch_request_id=n.switch_id and p.status='cancelled' where n.source_message_id=$1", [id])).toEqual([{ linked: true }])
    await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
    expect(await periods()).toEqual(expected)
    expect(await rows("select ack_outcome from ediel_messages where related_message_id=$1 and message_family='APERAK'", [id])).toEqual([{ ack_outcome: 'positive' }])
  }, T)
})

/** Den inloggades egen session: samma satser, men som authenticated med RLS. */
const session = (user: string) => {
  const db = { query: (sql: string, args: unknown[]) => io.db.query(sql, args), transaction: <T,>(work: (tx: unknown) => Promise<T>) => io.db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2' })])
    return work({ query: tx.query.bind(tx), exec: (sql: string) => tx.exec(sql.replace('role service_role', 'role authenticated; set local row_security=on')) })
  }) }
  return pgliteServiceClient(() => db as unknown as PGlite) as unknown as Parameters<typeof readAnswerView>[0]
}
it('koppla och godkänn prövar valt byte mot den sända anmälan utan att godkänna ett annat byte', async () => {
  await applyForwardMigration(io.db, '20270120680540_answer_grid_owner')
  const owner = randomUUID()
  await io.db.exec('grant usage on schema public, auth, extensions to authenticated')
  await tamper("insert into auth.users(id,email,email_confirmed_at) values ($1,'owner@example.invalid',now())", [owner])
  await tamper("insert into user_profiles(id,email,full_name,user_status) values ($1,'owner@example.invalid','Syntetisk ägare','active')", [owner])
  await tamper("insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ($1,$2,'owner','active',true,now())", [clientA.id,owner])
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', clientA.actor)
  const correct = await replacedAndSent(clientA, 'L', '735123456789012369')
  const other = await replacedAndSent(clientA, 'L', '735123456789012376')
  const message = await receive(io.db, clientA, z04(correct, correct.newLi), undefined, 'L')
  await tamper('update ediel_messages set outbound_request_id=$2,customer_id=$3,site_id=$4,metering_point_id=$5 where id=$1', [message, correct.newRequest, correct.customer, correct.site, correct.pointId])
  await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientA.id, message])
  const [{ id: task }] = await rows<{ id: string }>("select id from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1", [message])
  const choose = (switchId: string) => sendAnswer(session(owner), task, [{ line: 1, choice: 'match', switchId }])
  const answers = () => rows("select a.ack_outcome from ediel_messages a join ediel_outbox o on o.ediel_message_id=a.id and o.company_id=a.company_id where a.related_message_id=$1 and a.message_family='APERAK'", [message])
  const periods = () => rows('select source_switch_request_id from customer_supply_periods where source_message_id=$1', [message])
  expect(await choose(other.switchId)).toMatchObject({ ok: false, message: expect.stringContaining('Det valda bytet stämmer inte') })
  expect(await periods()).toEqual([])
  expect(await answers()).toEqual([])
  expect(await readAnswerView(session(owner), task)).toMatchObject({ taskStatus: 'open', openLines: [1] })
  const chromium = process.env.GRIDEX_ANSWER_CHROMIUM
  if (chromium) {
    const { answerInBrowser } = await import('./helpers/gridOwnerAnswerBrowser')
    await answerInBrowser(chromium, session(owner), task, correct.point, false)
    const second = await receive(io.db, clientA, z04(other, other.newLi), undefined, 'L')
    await tamper('update ediel_messages set outbound_request_id=$2,customer_id=$3,site_id=$4,metering_point_id=$5 where id=$1', [second, other.newRequest, other.customer, other.site, other.pointId])
    await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientA.id, second])
    const [{ id: otherTask }] = await rows<{ id: string }>("select id from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1", [second])
    await answerInBrowser(chromium, session(owner), otherTask, other.point, true)
    expect(await readAnswerView(session(owner), otherTask)).toMatchObject({ taskStatus: 'done', openLines: [] })
    expect(await rows('select source_switch_request_id from customer_supply_periods where source_message_id=$1', [second])).toEqual([{ source_switch_request_id: other.switchId }])
  } else expect(await choose(correct.switchId)).toMatchObject({ ok: true })
  await choose(correct.switchId)
  expect(await answers()).toEqual([{ ack_outcome: 'positive' }])
  expect(await periods()).toEqual([{ source_switch_request_id: correct.switchId }])
  expect(await readAnswerView(session(owner), task)).toMatchObject({ taskStatus: 'done', openLines: [] })
  // Även om underlaget ändras efter valet måste ordinarie kvittot avse samma byte.
  await expect(io.db.query(`insert into gridex_received_sources.supply_object_effect_receipts
    (source_message_id,company_id,environment,payload_hash,canonical_assessment_id,first_line_index,object_scope,effect_text,effect_hash)
    select source_message_id,company_id,environment,payload_hash,canonical_assessment_id,first_line_index,object_scope,
      jsonb_set(effect_text::jsonb,'{plan,switchId}',to_jsonb($2::text))::text,effect_hash
    from gridex_received_sources.supply_object_effect_receipts where source_message_id=$1`, [message, other.switchId])).rejects.toThrow('ediel_answer_switch_mismatch')
}, 240_000)

it('SIM-12 söker i rätt bolag och ger 40/105 enbart när ingen uppgift liknar våra', async () => {
  const point = '735999888000000116', personal = '198003038888', li = 'SAKNAS1234'
  const wire = () => buildCancellationProspectiveZ04({ external: point, receiver: NETWORK, sender: gridex.ediel, brpEdielId: BRP,
    customerIdentity: { id: personal }, gridAreaCode: 'TES', caseReference: li, requestedStartDate: START })
  const raw = wire(), id = await receive(io.db, gridex, raw, undefined, 'L')
  const absent = async (customer: string, facility = point, ref = li) => (await rows<{ ok: boolean }>(
    'select ediel_z04_without_candidate_v1($1,$2,$3,$4,$5) ok', [gridex.id, id, facility, ref, customer]))[0].ok
  await tamper("insert into customers(id,company_id,customer_type,full_name,personal_number) values ($1,$2,'private','Annat bolag',$3)", [randomUUID(), clientA.id, personal])
  expect(await absent(personal)).toBe(true)
  expect(await absent(IDENTITY)).toBe(false)
  expect(await absent('199001011235')).toBe(false)
  expect(await absent(personal, '735123456789012346')).toBe(false)
  const [sw] = await rows<{ li: string }>('select rff_li_reference li from supplier_switch_requests where company_id=$1', [gridex.id])
  expect(await absent(personal, point, sw.li.substring(1))).toBe(false)
  // Ofullständiga egna uppgifter går till granskning i stället för ett automatiskt nej. Andra bolags rader påverkar inte.
  const unsure: [string, string, unknown[]][] = [
    ['kund med en annan anläggning men utan id-nummer', `with c as (
      insert into customers(company_id,customer_type,full_name) values ($1,'private','Annan anläggning') returning id,company_id)
      insert into customer_sites(company_id,customer_id,facility_id) select company_id,id,'735111111111111111' from c`, []],
    ['kund utan uppgifter', "insert into customers(company_id,customer_type,full_name) values ($1,'private','Ofullständig kund')", []],
    ['fråga till nätägaren', 'insert into grid_owner_information_requests(company_id,facility_id) values ($1,$2)', [point]],
    ['okopplad inläsning', "insert into tenant_customer_sync_requests(company_id,status) values ($1,'pending_review')", []],
    ['webbansökan', "insert into website_customer_applications(company_id,external_customer_id,raw_payload) values ($1,'webb',jsonb_build_object('pnr',$2::text))", [personal]],
  ]
  for (const [name, sql, values] of unsure) for (const own of [true, false]) {
    await io.db.exec('begin')
    try {
      await io.db.exec("set local session_replication_role='replica'")
      await io.db.query(sql, [own ? gridex.id : clientA.id, ...values])
      expect(await absent(personal), `${name} ${own ? 'eget' : 'annat'} bolag`).toBe(!own)
    } finally { await io.db.exec('rollback') }
  }
  for (let i = 0; i < 2; i++) await processInboundEdielMessage({ actorUserId: gridex.actor, edielMessageId: id })
  const answers = await rows<{ raw: string }>("select raw_payload raw from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='negative'", [id])
  expect(answers).toHaveLength(1)
  expect(await rows("select id from customer_operation_tasks where metadata->>'edielMessageId'=$1 and status='open'", [id])).toEqual([])
  expect(answers[0].raw).toContain('ERC+40')
  expect(answers[0].raw).toContain('105')
  expect(await rows(`select e.payload->>'ftx' ftx from ediel_message_events e join ediel_messages a on e.payload->'createdAckMessageIds' ? a.id::text
    where e.ediel_message_id=$1 and a.related_message_id=$1 and a.message_family='APERAK' and e.payload->>'erc'='40'`, [id])).toEqual([{ ftx: '105' }])
  const near = await receive(io.db, gridex, wire().replace(personal, IDENTITY), undefined, 'L')
  await processInboundEdielMessage({ actorUserId: gridex.actor, edielMessageId: near })
  expect(await rows("select id from ediel_messages where related_message_id=$1 and message_family='APERAK'", [near])).toEqual([])
  const [task] = await rows<{ id: string; status: string }>("select id,status from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1", [near])
  expect(task.status).toBe('open')
  // Prova larmkön i en återställd transaktion i PGlite. I testmiljön går inga larm.
  await applyForwardMigration(io.db, '20270120680530_answer_alarm_mail')
  await io.db.exec('begin')
  try {
    await tamper("update company_memberships set membership_role='owner' where company_id=$1 and user_id=$2", [gridex.id, gridex.actor])
    await tamper("update ediel_messages set environment='production',message_received_at=now()-interval '1 minute' where id=$1", [near])
    await tamper("update customer_operation_tasks set created_at=now()-interval '1 minute',due_at=now()+interval '29 minutes' where id=$1", [task.id])
    const alarms = await rows("select email from gridex_answer_alarms.alarms_v1() where company_id=$1 and link_path=$2", [gridex.id, '/admin/operations/tasks?taskId=' + task.id])
    expect(alarms).toEqual([{ email: gridex.actor + '@example.invalid' }])
  } finally { await io.db.exec('rollback') }
}, T)

it('SIM-12 automatisk Z10 efter bekräftelse', async () => {
  const c = clientB
  await qualifyNetwork(io.db, c, 3)
  await io.db.exec("insert into gridex_received_sources.epoch(singleton,opened_at) values(true,'2026-01-01') on conflict do nothing")
  const k = await replacedAndSent(c, 'L', '735123456789012369')
  // Ogranskat Z04. Ingen handläggare bekräftar den gamla mätaren före Z10.
  await arrive(k, k.newLi)
  await io.db.exec(`
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z10','M','inbound','synthetic','PRODAT:Z10:M:26.A:r3',
        profile || '{"messageCode":"Z10","transactionSubtype":"M","reasonForTransaction":"E58","businessProcess":"meter_exchange","businessEvent":"meter_exchange"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:L:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z10','M','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z10:M:26.A:r3';
  `)
  const {wire} = changeWire({requestedStartDate:START,receiver:NETWORK,sender:c.ediel,external:k.point,gridAreaCode:'TES',brpEdielId:BRP})
  const id = await mailIn(io.db,c,wire)
  if (!id) throw Error('Mätarbytet kunde inte läsas in')
  for (let pass = 0; pass < 2; pass++) {
    await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
    expect(await rows("select status,review_decision->>'note' note from ediel_inbound_cases where ediel_message_id=$1 and company_id=$2", [id, c.id]))
      .toEqual([{ status: 'applied', note: expect.stringContaining('Automatiskt mätarbyte') }])
    expect(await rows("select source_message_id from gridex_received_sources.structural_object_apply_receipts where source_message_id=$1 and company_id=$2", [id, c.id])).toHaveLength(1)
    expect(await rows("select ack_outcome from ediel_messages where related_message_id=$1 and message_family='APERAK'", [id])).toEqual([{ ack_outcome: 'positive' }])
    expect(await rows("select id from ediel_message_events where ediel_message_id=$1 and payload->>'automaticMeterExchange'='true'", [id])).toHaveLength(1)
    const cutoffAt = new Date().toISOString()
    const { data, error } = await supabaseService.rpc('gridex_source_object_snapshot_v1', { p_company_id: c.id, p_environment: 'test', p_cutoff: cutoffAt })
    expect(error).toBeNull()
    const versions = inspectStructuralReadset({ companyId: c.id, environment: 'test', cutoffAt }, data).versions.filter(v => v.sourceMessageId === id)
    expect(versions).toHaveLength(1)
    expect(versions[0].wire).toMatchObject({ meterNumber: 'NEW-METER', oldMeterNumber: 'METER-1', registers: [{ registerId: '201' }, { registerId: '202' }] })
  }
}, T)
