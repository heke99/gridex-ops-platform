// r4456: PM.13, NY.62, NY.24, NY.59
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { consumptionCustomer } from './helpers/productionReceiptStack'
import { clientA, clientB, gridex, noticeWire, ownPoint, receive, smtpEnvironment, startSupplyReceptionStack, type Company } from './helpers/supplyReceptionStack'
import { projectProdatDiagnostics } from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import { checkZ04DReferences, ensureZ04DReferenceTask } from '@/lib/ediel/prodat/receivedZ04DReferenceLookup'

type Reply = { data: unknown; error: { code?: string; message: string } | null }
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, replies: {} as Record<string, Reply> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = name in io.replies ? Promise.resolve(io.replies[name]) : client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
const first = '735999100000000016', second = '735999100000000023'
const name = 'ediel_match_production_reference_v1'
const original = (c: Company, consumptionPoint = first, count = 1) =>
  noticeWire(c, { document: '202612221200', start: '202701150000', subtype: 'D', consumptionPoint, count })
async function source(c: Company, wire = original(c)) {
  return { company_id: c.id, id: await receive(io.db, c, wire), direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04',
    environment: 'test', raw_payload: wire } as const
}
const rpc = (company: Company, id: string) => pgliteServiceClient(() => io.db).rpc(name, { p_company_id: company.id, p_message_id: id })
const check = async (c: Company, ref: string) => checkZ04DReferences(await source(c, original(c, ref)))

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    await applyForwardMigration(db, '20261229000000_ediel_production_direction_and_consumption_link')
    await db.exec('set check_function_bodies = on')
    await applyForwardMigration(db, '20270120330000_ediel_match_production_reference')
    await applyForwardMigration(db, '20270120335000_ediel_saved_production_reference')
    await applyForwardMigration(db, '20270120433001_ediel_first_production_reference')
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
  await io.db.exec(addProductionConstraints(false))
  await consumptionCustomer(io.db, clientA, first)
  await consumptionCustomer(io.db, gridex, second, { status: 'confirmed_by_grid_owner', from: '2027-01-15' })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

async function readOnlyLookup(company: Company, messageId: string) {
  return io.db.transaction(async tx => {
    await tx.exec('set transaction read only; set local role service_role')
    const { rows } = await tx.query<{ read_only: string; actor: string; result: unknown }>(`select current_setting('transaction_read_only') as read_only,
      current_user as actor, public.ediel_match_production_reference_v1($1,$2) as result`, [company.id, messageId])
    expect(rows).toMatchObject([{ read_only: 'on', actor: 'service_role' }])
    return rows[0].result
  })
}

it('reads Z04D references in a read-only API transaction for each recipient', async () => {
  for (const [company, ref, expected] of [[gridex, second, 'known'], [clientA, first, 'known'], [clientB, second, 'unknown']] as const) {
    const message = await source(company, original(company, ref))
    expect(await readOnlyLookup(company, message.id)).toMatchObject({
      companyId: company.id, messageId: message.id, environment: 'test', lines: [{ lineIndex: 0, result: expected }],
    })
    await expect(readOnlyLookup(company === clientA ? clientB : clientA, message.id)).rejects.toMatchObject({ code: '42501' })
  }
}, 60_000)

it('checks only the legal recipient, including future supplies, independently of the envelope address', async () => {
  const b = await source(clientB, original(clientB).replace('+' + clientB.ediel + ':14+', '+' + gridex.ediel + ':14+'))
  expect((await rpc(clientA, b.id)).error).toMatchObject({ code: '42501' })
  expect((await check(clientA, first)).issues).toEqual([])
  expect((await check(gridex, second)).issues).toEqual([])
  const denied = await checkZ04DReferences(b)
  expect(projectProdatDiagnostics(denied.issues).applicationErrors).toMatchObject([{ fieldCode: '319', ercCode: '42' }])
  expect(await checkZ04DReferences(b)).toEqual(denied)
})

it('rejects only the unknown line, even with no production offers enabled', async () => {
  const wire = original(clientA, first, 2)
  const at = wire.lastIndexOf(first)
  const msg = await source(clientA, wire.slice(0, at) + second + wire.slice(at + first.length))
  const result = await checkZ04DReferences(msg)
  expect(projectProdatDiagnostics(result.issues).applicationErrors).toMatchObject([{ referenceNumber: ownPoint(1), ercCode: '42', fieldCode: '319' }])
  expect((await rpc(clientA, msg.id)).data).toMatchObject({ lines: [{ lineIndex: 0, result: 'known' }, { lineIndex: 1, result: 'unknown' }] })
})

it('leaves ended supplies, wrong customers and production points for the existing receipt review', async () => {
  for (const [i, options] of [{ to: '2026-11-30' }, { identity: '199002021234' }, { direction: 'production' }].entries()) {
    const point = ownPoint(10+i)
    await consumptionCustomer(io.db, clientA, point, options)
    expect(await check(clientA, point)).toEqual({ issues: [] })
  }
})

it('checks pending applications, ignores closed ones and does not read an old ediel_reference as a point', async () => {
  await io.db.exec(`set session_replication_role = replica;
    update metering_points set ediel_reference='${second}' where company_id='${clientA.id}' and metering_point_id='${first}';
    insert into website_customer_applications(company_id, external_customer_id, status, payload)
    values ('${clientA.id}', 'synthetic', 'ready_for_switch', '{"site":{"facility_id":"${second}"}}');
    set session_replication_role = origin;`)
  const pending = await source(clientA, original(clientA, second))
  expect(await readOnlyLookup(clientA, pending.id)).toMatchObject({ lines: [{ lineIndex: 0, result: 'known' }] })
  expect((await check(clientA, second)).issues).toEqual([])
  expect((await check(clientB, second)).issues).toHaveLength(1)
  await io.db.exec(`update website_customer_applications set status='cancelled' where company_id='${clientA.id}'`)
  expect((await check(clientA, second)).issues).toHaveLength(1)
})

it('never returns a negative diagnostic for a failed or mismatched lookup', async () => {
  const msg = await source(clientA)
  await expect(checkZ04DReferences({ ...msg, company_id: clientB.id })).rejects.toThrow('production_reference_unavailable')
  await expect(checkZ04DReferences({ ...msg, raw_payload: msg.raw_payload.replace(first, second) })).rejects.toThrow('production_reference_unavailable')
  const { rows } = await io.db.query(`select has_function_privilege('authenticated','public.${name}(uuid,uuid)','execute') as exposed`)
  expect(rows).toEqual([{ exposed: false }])
})

it('includes an outstanding switch and excludes the same switch after cancellation', async () => {
  const request = randomUUID(), sent = randomUUID(), ref = ownPoint(31)
  const { customer, point, site } = await consumptionCustomer(io.db, clientA, ownPoint(32))
  await io.db.exec(`set session_replication_role = replica;
    insert into ediel_messages(id,company_id,direction,message_family,message_code,status)
      values ('${sent}','${clientA.id}','outbound','PRODAT','Z03','sent');
    insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id)
      values ('${request}','${clientA.id}','${customer}','${site}','${point}','Synthetic','submitted','${sent}');
    insert into gridex_received_sources.switch_originals(message_id,company_id,switch_id,intent_id,outbound_request_id,payload_hash,
        contract_id,contract_hash,original_object,previous_switch,resulting_switch,actor_user_id)
      values ('${sent}','${clientA.id}','${request}',gen_random_uuid(),gen_random_uuid(),repeat('1',64),gen_random_uuid(),
        repeat('2',64),'{"point":"${ref}"}','{}','{}','${clientA.actor}');
    set session_replication_role = origin;`)
  expect((await check(clientA, ref)).issues).toEqual([])
  expect((await check(clientB, ref)).issues).toHaveLength(1)
  await io.db.exec(`set session_replication_role = replica;
    update supplier_switch_requests set status='cancelled_before_start' where company_id='${clientA.id}' and id='${request}';
    set session_replication_role = origin;`)
  expect((await check(clientA, ref)).issues).toHaveLength(1)
})

it('checks the normalized site id and the Ediel id even when the main point id differs', async () => {
  const { point, site } = await consumptionCustomer(io.db, clientA, ownPoint(41))
  await io.db.exec(`set session_replication_role = replica;
    update metering_points set ediel_metering_point_id='${ownPoint(42)}' where company_id='${clientA.id}' and id='${point}';
    update customer_sites set facility_id='${ownPoint(43)}' where company_id='${clientA.id}' and id='${site}';
    set session_replication_role = origin;`)
  for (const ref of [ownPoint(41), ownPoint(42), ownPoint(43)]) {
    expect((await check(clientA, ref.slice(0, 6) + '-' + ref.slice(6))).issues).toEqual([])
  }
})

it('does not interfere with other subtypes, missing references or malformed fields', async () => {
  const originalMessage = await source(clientB)
  for (const wire of [originalMessage.raw_payload.replace(`RFF+Z07:${first}'`, ''), originalMessage.raw_payload.replace(first, '1'.repeat(26)),
    ...['Z22', 'Z23', 'Z24', 'Z25', 'Z26'].map(reason => originalMessage.raw_payload.replace('CAV+Z70', 'CAV+' + reason))]) {
    expect(await checkZ04DReferences({ ...originalMessage, raw_payload: wire })).toEqual({ issues: [] })
  }
})

async function processNotice(c: Company, wire: string) {
  const id = await receive(io.db, c, wire)
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
  return id
}
async function answers(id: string) {
  return (await io.db.query<{family:string, outcome:string, wire:string}>(`select message_family family,ack_outcome outcome,raw_payload wire
    from ediel_messages where related_message_id=$1 and direction='outbound' order by 1`, [id])).rows
}

it('records 42/319 for an unknown point without a supply receipt', async () => {
  const id = await processNotice(clientB, original(clientB))
  const replies = await answers(id)
  expect(replies).toMatchObject([{ family:'APERAK',outcome:'negative' },{ family:'CONTRL',outcome:'positive' }])
  expect(replies[0].wire).toContain('ERC+42')
  expect(replies[0].wire).toContain('319')
  expect((await io.db.query('select from gridex_received_sources.supply_reception_receipts where source_message_id=$1',[id])).rows).toHaveLength(0)
  await expect(ensureZ04DReferenceTask({company_id:clientA.id,id,environment:'test'})).rejects.toThrow()
  const msg = {company_id:clientB.id,id,environment:'test'} as const
  await expect(ensureZ04DReferenceTask({...msg,environment:'production'})).rejects.toThrow()
  // The committed assessment owns the task even after a later registration.
  await consumptionCustomer(io.db, clientB, first)
  const task = await ensureZ04DReferenceTask(msg)
  expect(task).toBeTruthy()
  expect(await ensureZ04DReferenceTask(msg)).toEqual(task)
  const tasks = await io.db.query<{description:string}>(`select t.description, t.company_id, t.title, t.status, t.due_at at time zone 'Europe/Stockholm' =
    date_trunc('day',r.received_at at time zone 'Europe/Stockholm')+interval '1 day -1 millisecond' as timely
    from customer_operation_tasks t join gridex_ediel_inbound_receptions.receptions r on t.metadata->>'edielMessageId'=r.source_message_id::text
    where r.source_message_id=$1 and t.task_type='ediel_production_reference'`,[id])
  expect(tasks.rows).toMatchObject([{company_id:clientB.id, status:'open', title:expect.stringContaining('Z04D'),timely:true}])
  expect(tasks.rows[0].description).toContain('TES')
  expect(tasks.rows[0].description).toContain('2027-01-15')
  expect(tasks.rows[0].description).not.toMatch(/735999|19900101|41002|Uppdragsbolag/)
  expect(await answers(id)).toEqual(replies)
}, 60000)

it('stops the assessment and raises an error when the reference source is unavailable', async () => {
  io.replies.ediel_first_production_reference_v1 = {data:null,error:{message:'unavailable'}}
  const id = await receive(io.db, clientB, original(clientB))
  try {
    await expect(processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId:id })).rejects.toThrow('production_reference_unavailable')
    expect((await answers(id)).filter(a=>a.family==='APERAK')).toEqual([])
  } finally { delete io.replies.ediel_first_production_reference_v1 }
},60000)

it('keeps accepted objects moving beside a rejected 319 and creates one task for the unknown line', async () => {
  const wire = original(clientA,first,2)
  const id = await processNotice(clientA,wire.slice(0,wire.lastIndexOf(first))+ownPoint(85)+wire.slice(wire.lastIndexOf(first)+first.length))
  const replies = await answers(id)
  expect(replies[0].wire).toMatch(/ERC\+42.*FTX\+AAO\+\+319.*ERC\+100/)
  expect((await io.db.query('select from gridex_received_sources.supply_reception_receipts where source_message_id=$1',[id])).rows).toHaveLength(1)
  expect(await ensureZ04DReferenceTask({company_id:clientA.id,id,environment:'test'})).toBeTruthy()
},60000)

it('leaves 41 and the ordinary field text unchanged for a missing reference', async () => {
  const wire = original(clientA).replace(`RFF+Z07:${first}'`,'').replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)-1))
  const id = await processNotice(clientA,wire)
  const replies = await answers(id)
  expect(replies[0].wire).toMatch(/ERC\+41.*FTX\+AAO\+\+319.*Referens till anläggning saknas/)
  // The missing field reaches a person in the same way as an unknown one.
  expect(await ensureZ04DReferenceTask({company_id:clientA.id,id,environment:'test'})).toBeTruthy()
},60000)
