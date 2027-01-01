// SIM-12 Z10REN. En pågående leverans utan tidigare Z04 och utan lokalt mätarnummer.
// Hela mottagningen och svarskön används i den lokala databasen. Inget skickas.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { changeWire } from './fixtures/prodat-meter-exchange'
import { applyForwardMigration } from './helpers/forwardMigration'
import { installReceivedProdat } from './helpers/installReceivedProdat'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire } from './helpers/prodatMailStack'
import { consumptionCustomer, qualifyNetwork, seedNetworkCompany } from './helpers/productionReceiptStack'
import { clientA, clientB, NETWORK, quietly, smtpEnvironment, startSupplyReceptionStack } from './helpers/supplyReceptionStack'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

vi.hoisted(() => { vi.setSystemTime(new Date('2027-01-05T10:00:00+01:00')) })
const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

const rows = async (sql: string, params: unknown[] = []) => (await io.db.query(sql, params)).rows
beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(installReceivedProdat)
  await seedNetworkCompany(io.db)
  await qualifyNetwork(io.db, clientA, 1)
  await qualifyNetwork(io.db, clientB, 2)
  await applyForwardMigration(io.db, '20270120680666_initial_meter_exchange')
  await io.db.exec(`
    insert into gridex_received_sources.epoch(singleton,opened_at) values(true,'2026-01-01') on conflict do nothing;
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z10','M','inbound','meter_exchange','PRODAT:Z10:M:26.A:r3',
        profile || '{"messageCode":"Z10","transactionSubtype":"M","reasonForTransaction":"E58","businessProcess":"meter_exchange","businessEvent":"meter_exchange"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:A:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z10','M','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z10:M:26.A:r3';
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z05','LK','inbound','existing_supply_end_customer_change','PRODAT:Z05:LK:26.A:r3',
        profile || '{"messageCode":"Z05","transactionSubtype":"LK","reasonForTransaction":"Z23","businessProcess":"existing_supply_end_customer_change","businessEvent":"end_existing_supply"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:A:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z05','LK','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z05:LK:26.A:r3';
  `)
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await io.db?.close(); expect(delivery).not.toHaveBeenCalled() })

const openTasks = (id: string) => rows(`select id from customer_operation_tasks where company_id=$1 and task_type='ediel_answer_review'
  and status='open' and metadata->>'edielMessageId'=$2`, [clientA.id, id])

async function receive(external: string, options: { otherCompany?: boolean; conflict?: boolean; overlap?: boolean; unprocessedEnd?: boolean } = {}) {
  const c = options.otherCompany ? clientB : clientA
  const customer = await consumptionCustomer(io.db, c, external, { from: '2026-12-01' })
  await quietly(io.db, `
    update customer_sites set grid_owner_id='${c.grid}' where id='${customer.site}';
    update metering_points set meter_number=${options.conflict ? "'CONFLICT'" : 'null'} where id='${customer.point}';
  `)
  if (options.overlap) await quietly(io.db, `insert into customer_supply_periods(company_id,customer_id,metering_point_id,status,start_date,source)
    values ('${c.id}','${customer.customer}','${customer.point}','active','2026-12-10','synthetic')`)
  if (options.unprocessedEnd) {
    const end = mailWire(c, { code: 'Z05', start: '202701010000', objects: [{ point: external, reason: 'Z23' }] })
    expect(await mailIn(io.db, c, end)).not.toBeNull()
  }
  const { wire } = changeWire({ requestedStartDate: '2026-12-21', receiver: NETWORK, sender: clientA.ediel, external, gridAreaCode: 'TES', brpEdielId: '99876' })
  const id = await mailIn(io.db, clientA, wire)
  if (!id) throw Error('Mätarbytet kunde inte läsas in')
  const process = () => processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id })
  await process()
  return { id, process, wire }
}

it('Z10REN bekräftas utan tidigare mätaruppgift och samma original får ett enda svar', async () => {
  const { id, process, wire } = await receive('735123456789012345')
  const [record] = await rows('select id from ediel_inbound_cases where ediel_message_id=$1', [id]) as { id: string }[]
  const other = await pgliteServiceClient(() => io.db).rpc('ediel_record_initial_meter_exchange_v1', {
    p_company_id: clientB.id, p_message_id: id, p_case_id: record.id, p_actor_user_id: clientB.actor, p_expected_hash: evidenceHash(wire),
  })
  expect(other.error).toMatchObject({ code: '42501', message: 'ediel_meter_exchange_source_not_in_company' })
  // Ett tidigare kvitto ger aldrig en avstängd aktör rätt att återuppta behandlingen.
  for (const change of ['disabled_at=now()', 'removed_at=now()', 'suspended_at=now()', "accepted_at=now()+interval '1 day'"]) {
    const member = `where company_id='${clientA.id}' and user_id='${clientA.actor}'`
    try {
      await quietly(io.db, `update company_memberships set ${change} ${member}`)
      const denied = await pgliteServiceClient(() => io.db).rpc('ediel_record_initial_meter_exchange_v1', {
        p_company_id: clientA.id, p_message_id: id, p_case_id: record.id, p_actor_user_id: clientA.actor, p_expected_hash: evidenceHash(wire),
      })
      expect(denied.error).toMatchObject({ code: '42501', message: 'ediel_tenant_actor_forbidden' })
    } finally {
      await quietly(io.db, `update company_memberships set disabled_at=null,removed_at=null,suspended_at=null,accepted_at=now() ${member}`)
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await process()
    expect(await openTasks(id)).toEqual([])
    expect(await rows("select status from ediel_inbound_cases where ediel_message_id=$1 and company_id=$2", [id, clientA.id])).toEqual([{ status: 'applied' }])
    expect(await rows(`select message_family, ack_outcome from ediel_messages where related_message_id=$1 and company_id=$2 order by message_family`, [id, clientA.id]))
      .toEqual([{ message_family: 'APERAK', ack_outcome: 'positive' }, { message_family: 'CONTRL', ack_outcome: 'positive' }])
    expect(await rows(`select id from ediel_messages where related_message_id=$1 and message_family='APERAK'
      and raw_payload like '%ERC+100::260%' and raw_payload like '%RFF+Z07:735123456789012345%'`, [id])).toHaveLength(1)
    expect(await rows(`select o.id from ediel_outbox o join ediel_messages m on m.id=o.ediel_message_id and m.company_id=o.company_id
      where m.related_message_id=$1 and m.message_family='APERAK'`, [id])).toHaveLength(1)
    expect(await rows('select old_meter, new_meter from gridex_received_sources.initial_meter_exchanges where source_message_id=$1', [id]))
      .toEqual([{ old_meter: 'METER-1', new_meter: 'NEW-METER' }])
  }
}, 120_000)

it.each([
  ['motstridig mätare', '735123456789012352', { conflict: true }],
  ['två pågående leveranser', '735123456789012376', { overlap: true }],
  ['obearbetat avslut', '735123456789012383', { unprocessedEnd: true }],
  ['anläggning i annat bolag', '735123456789012369', { otherCompany: true }],
] as const)('Z10 med %s lämnas till handläggare', async (_, external, options) => {
  const { id } = await receive(external, options)
  if (!('otherCompany' in options)) expect(await openTasks(id)).toHaveLength(1)
  expect(await rows('select status from ediel_inbound_cases where ediel_message_id=$1 and company_id=$2', [id, clientA.id])).toEqual([{ status: 'pending_review' }])
  expect(await rows("select id from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='positive'", [id])).toEqual([])
  expect(await rows('select source_message_id from gridex_received_sources.initial_meter_exchanges where source_message_id=$1', [id])).toEqual([])
}, 120_000)

it.each([
  ['rätt föregångare och senare dag', '735123456789012390', 'NEW-METER', '2026-12-22', true],
  ['annan föregångare', '735123456789012406', 'METER-1', '2026-12-22', false],
  ['samma bytesdag', '735123456789012413', 'NEW-METER', '2026-12-21', false],
  ['tidigare bytesdag', '735123456789012420', 'NEW-METER', '2026-12-20', false],
] as const)('Två byten i samma leverans, %s', async (_, external, previous, requestedStartDate, accepted) => {
  const first = await receive(external)
  expect(await rows("select id from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='positive'", [first.id])).toHaveLength(1)
  const { wire } = changeWire({ requestedStartDate, receiver: NETWORK, sender: clientA.ediel, external, gridAreaCode: 'TES', brpEdielId: '99876' }, previous)
  const id = await mailIn(io.db, clientA, wire.replace('RFF+MG:NEW-METER', 'RFF+MG:THIRD'))
  if (!id) throw Error('Det andra mätarbytet kunde inte läsas in')
  await processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id })
  expect(await rows("select id from ediel_messages where related_message_id=$1 and message_family='APERAK' and ack_outcome='positive'", [id])).toHaveLength(accepted ? 1 : 0)
  expect(await openTasks(id)).toHaveLength(accepted ? 0 : 1)
  expect(await rows(`select old_meter, new_meter from gridex_received_sources.initial_meter_exchanges
    where source_message_id in ($1,$2) order by effective_at`, [first.id, id]))
    .toEqual([{ old_meter: 'METER-1', new_meter: 'NEW-METER' }, ...(accepted ? [{ old_meter: 'NEW-METER', new_meter: 'THIRD' }] : [])])
}, 120_000)
