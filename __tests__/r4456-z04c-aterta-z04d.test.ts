// r4456: PM.12, NY.62
import { existsSync } from 'node:fs'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { consumptionCustomer, qualifyNetwork, seedNetworkCompany } from './helpers/productionReceiptStack'
import { clientA, clientB, gridex, noticeWire, receive, smtpEnvironment, startSupplyReceptionStack, type Company, type Notice } from './helpers/supplyReceptionStack'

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

import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
const T = 120_000, DAY = 86_400_000
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const one = async <R,>(sql: string, params: unknown[] = []) => (await rows<R>(sql, params))[0]
/** Fält 210: midnatt svensk normaltid så många dagar från nu. */
const startIn = (days: number) => new Date(Date.now() + 3_600_000 + days * DAY).toISOString().slice(0, 10)
const field210 = (day: string) => `${day.replaceAll('-', '')}0000`
/** Varje prov har egna anläggnings-id, för produktionen och för förbrukningen i fält 319. */
let facility = 0
const facilities = () => { facility += 1; return { point: `7351234567${String(facility).padStart(4, '0')}1000`, consumptionPoint: `7351234567${String(facility).padStart(4, '0')}9000` } }
const notice = (c: Company, n: Partial<Notice> & { product?: string } = {}) => {
  const { product = 'L635Q', ...rest } = n
  return noticeWire(c, { subtype: 'D', document: '202612221200', start: '202701150000', ...rest }).replaceAll('L641Q', product)
}
beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    // 3.3 tillkommer i samlingen. När uppslaget är med kräver även provet dess riktiga funktion.
    const lookup = '20270120330000_ediel_match_production_reference'
    const extra = existsSync(`supabase/migrations/${lookup}.sql`) ? [lookup, '20270120335000_ediel_saved_production_reference', '20270120433001_ediel_first_production_reference'] : []
    for (const name of ['20261227000000_ediel_supply_reception', '20261229000000_ediel_production_direction_and_consumption_link', '20261229100000_ediel_production_company_settings',
      '20261229500000_ediel_production_receipt_obligation', ...extra, '20270120250002_z05lk_effect_scope', '20270120340000_cancel_received_production',
      '20270120340001_supply_receipt_plan_kind']) await applyForwardMigration(db, name)
  })
  await io.db.exec(addProductionConstraints(false))
  await io.db.exec(`
    insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z04','C','inbound','supplier_switch_cancellation_response','PRODAT:Z04:C:26.A:r3',
        profile || '{"transactionSubtype":"C","reasonForTransaction":"Z24","businessProcess":"supplier_switch_cancellation_response","businessEvent":"supplier_switch_cancellation_confirmed"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:D:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z04','C','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z04:C:26.A:r3';
  `)
  await seedNetworkCompany(io.db)
  for (const [n, c] of [gridex, clientA, clientB].entries()) await qualifyNetwork(io.db, c, n + 1)
}, 300_000)
afterAll(async () => { await io.db?.close(); vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled() })

// Känd referens även före kundupplägg.
const pending = (c: Company, point: string) => io.db.transaction(async tx => {
  // Bara provansökan saknar portalinloggning. Mottagningsflödet körs efter transaktionen.
  await tx.exec('set local session_replication_role=replica')
  await tx.query(`insert into website_customer_applications(company_id, external_customer_id, status, payload)
  values ($1,$2,'ready_for_switch',jsonb_build_object('site',jsonb_build_object('facility_id',$2::text)))`, [c.id, point])
})
type SupplyNotice = ReturnType<typeof facilities> & { reference: string; start: string }
async function arrive(c: Company, n: SupplyNotice, cancel = false, customer = '199001011234') {
  const raw = notice(c, { ...n, reference: undefined, ...(cancel ? { subtype: 'A', reason: 'Z24' } : {}) })
    .replace(/RFF\+LI:[^']+/, 'RFF+LI:' + n.reference)
    .replace('199001011234', customer)
  const id = await receive(io.db, c, raw, new Date().toISOString(), cancel ? 'C' : 'D')
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
  return id
}
const summary = async (messageId: string) => (await rows<{ s: string }>(`select m.message_family||':'||m.ack_outcome||':'||coalesce(o.status,'-') s from ediel_messages m
  left join ediel_outbox o on o.ediel_message_id=m.id where m.related_message_id=$1 and m.direction='outbound' order by 1`, [messageId])).map(r => r.s)
const positive = ['APERAK:positive:queued', 'CONTRL:positive:queued']
const taskStatus = async (messageId: string) => (await rows<{ status: string }>(`select status from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])).map(r => r.status)
const apply = async (c: Company, messageId: string) => {
  await io.db.exec('set role service_role')
  try { return (await one<{ r: Record<string, unknown> }>('select ediel_apply_supply_source_v1($1,$2,$3) r', [c.id, messageId, c.actor])).r } finally { await io.db.exec('reset role') }
}
const grounds = async (c: Company) => (await one<{ n: number }>(`select count(*)::int n from gridex_received_sources.regulated_supply_ground_versions where company_id=$1`, [c.id])).n
const untouched = async () => rows(`select (select jsonb_agg(to_jsonb(p) order by p.id) from customer_supply_periods p where source='synthetic') periods,
  (select jsonb_agg(to_jsonb(p) order by p.id) from metering_points p where product_direction is distinct from 'production') points`)

const period = (c: Company, source: string) => one<{ id: string; version: number; status: string }>(`select id, status, market_state_version as version,
  metadata->>'startCancellationSource' as cancelled from customer_supply_periods where company_id=$1 and source_message_id=$2`, [c.id, source])
const cases = (c: Company, source: string) => rows(`select metadata from customer_cases where company_id=$1 and source_ediel_message_id=$2`, [c.id, source])
it.each([-10, 10])('återtar från startdagen (%i dagar från nu) och skapar bara rättelse när dagen har nåtts', async days => {
  const c = clientA, n = { ...facilities(), reference: 'R' + facility, start: field210(startIn(days)) }
  await consumptionCustomer(io.db, c, n.consumptionPoint)
  const original = await arrive(c, n)
  const before = await period(c, original)
  expect(before).toMatchObject({ status: 'confirmed_by_grid_owner', version: 1 })
  const count = await grounds(c), consumption = await untouched()
  const cancel = await arrive(c, n, true)
  expect(await period(c, original)).toMatchObject({ ...before, status: 'cancelled', version: 2, cancelled: cancel })
  expect(await summary(cancel)).toEqual(positive)
  expect(await taskStatus(original)).toEqual(['done'])
  expect(await grounds(c)).toBe(count)
  expect(await untouched()).toEqual(consumption)
  const log = await rows<{ message:string; payload:Record<string,unknown> }>(
    `select message,payload from ediel_message_events where company_id=$1 and ediel_message_id=$2 and payload->>'businessStateMachine'='true'`, [c.id,cancel])
  expect(log).toHaveLength(1)
  expect(log[0].message).toContain('Mottagningen av el')
  expect(log[0].payload).toMatchObject({ outcome:'production_receipt_cancelled', updated:['customer_supply_periods'], matchedSwitchRequestId:null })
  expect(JSON.stringify(log)).not.toMatch(/leverantörsbyte|supplier_switch/i)
  expect(await apply(c, cancel)).toMatchObject({ applied: true, idempotent: true, planKind:'cancel_receipt' })
  expect(await period(c, original)).toMatchObject({ version: 2 })
  const reviews = await cases(c, cancel)
  expect(reviews).toHaveLength(days < 0 ? 1 : 0)
  if (days < 0) expect(reviews[0]).toMatchObject({ metadata: {
    supply_period_id: before.id, start_date: startIn(days), original_message_id: original, source_ediel_message_id: cancel,
  } })
  const duplicate = await arrive(c, n, true)
  expect(await apply(c, duplicate)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04d_already_cancelled' }] })
  expect(await cases(c, duplicate)).toEqual([])
  expect(await period(c, original)).toMatchObject({ version: 2 })
  const next = await arrive(c, { ...n, reference: n.reference + 'NEW' })
  expect(await period(c, next)).toMatchObject({ version: 1, status: 'confirmed_by_grid_owner' })
  expect(await period(c, original)).toMatchObject({ status: 'cancelled', version: 2 })
}, T)

it('stänger en uppgift även när kunden ännu saknas och stoppar senare registrering', async () => {
  const c = clientB, n = { ...facilities(), reference: 'WAIT', start: field210(startIn(10)) }
  await pending(c, n.consumptionPoint)
  const original = await arrive(c, n)
  expect(await period(c, original)).toBeUndefined()
  expect(await taskStatus(original)).toEqual(['open'])
  const cancel = await arrive(c, n, true)
  expect(await summary(cancel)).toEqual(positive)
  expect(await taskStatus(original)).toEqual(['done'])
  await consumptionCustomer(io.db, c, n.consumptionPoint)
  expect(await apply(c, original)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04d_already_cancelled' }] })
  expect(await period(c, original)).toBeUndefined()
}, T)

it('kräver samma bolag även när avsändare, punkt och referens är identiska', async () => {
  const n = { ...facilities(), reference: 'COMMON', start: field210(startIn(8)) }
  const register = async (c: Company) => {
    await consumptionCustomer(io.db, c, n.consumptionPoint)
    const id = await arrive(c, n)
    expect(await period(c, id)).toMatchObject({ version: 1 })
    return id
  }
  const a = await register(clientA)
  const early = await arrive(clientB, n, true)
  expect(await apply(clientB, early)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04c_exact_original_unavailable' }] })
  const own = await register(gridex), b = await register(clientB)
  expect(await apply(clientB, early)).toMatchObject({ applied: false })
  expect(await period(clientB, b)).toMatchObject({ version: 1 })
  const cancel = await arrive(clientB, n, true)
  expect(await period(clientB, b)).toMatchObject({ version: 2, cancelled: cancel })
  expect(await period(clientA, a)).toMatchObject({ version: 1, cancelled: null })
  expect(await period(gridex, own)).toMatchObject({ version: 1, cancelled: null })
}, T)

it('håller återtag med annan referens, startdag eller anläggning', async () => {
  const c = gridex, n = { ...facilities(), reference: 'KEEP', start: field210(startIn(6)) }
  await consumptionCustomer(io.db, c, n.consumptionPoint)
  const original = await arrive(c, n)
  const before = await period(c, original)
  expect(before).toMatchObject({ version: 1 })
  // Pröva avsändarvillkoret separat efter den vanliga behörighetskontrollen.
  // Samma anläggning hos ett annat nätföretag får inte räcka för en träff.
  const raw = notice(c, { ...n, subtype: 'A', reason: 'Z24' })
  const message = await receive(io.db, c, raw, new Date().toISOString(), 'C')
  const mismatch = await one(`select gridex_regulated_supply.cancel_receipt_v1(
    m,$3,jsonb_set(w.doc,'{sender}','"61009"'),w.doc#>'{objects,0}',array[$4::uuid]) result
    from ediel_messages m cross join lateral (select gridex_received_sources.normal_switch_wire_v1(m.raw_payload) doc) w
    where m.company_id=$1 and m.id=$2`, [c.id, message, c.actor, original])
  expect(mismatch).toMatchObject({ result: { applied: false, reason: 'z04c_exact_original_unavailable' } })
  expect(await period(c, original)).toEqual(before)
  const other = await arrive(c, n, true, '199001021234')
  expect(await apply(c, other)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04c_exact_original_unavailable' }] })
  expect(await period(c, original)).toEqual(before)
  for (const change of [{ reference: 'OTHER' }, { start: field210(startIn(7)) }, facilities()]) {
    const cancel = await arrive(c, { ...n, ...change }, true)
    expect(await apply(c, cancel)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04c_exact_original_unavailable' }] })
    expect(await period(c, original)).toEqual(before)
  }
}, T)

it.each(['active', 'ending', 'ended'])('återtar från den ursprungliga startdagen även vid status %s', async status => {
  const c = clientB, n = { ...facilities(), reference: 'LATE' + facility, start: field210(startIn(-18)) }
  await consumptionCustomer(io.db, c, n.consumptionPoint)
  const original = await arrive(c, n)
  await io.db.query(`update customer_supply_periods set status=$3, actual_start_date=start_date,
    end_date=case when $3='ended' then current_date-1 when $3='ending' then current_date+3 end
    where company_id=$1 and source_message_id=$2`, [c.id, original, status])
  expect(await period(c, original)).toMatchObject({ status })
  const cancel = await arrive(c, n, true)
  expect(await period(c, original)).toMatchObject({ status: 'cancelled', cancelled: cancel })
  expect(await cases(c, cancel)).toHaveLength(1)
  expect(await summary(cancel)).toEqual(positive)
}, T)

it('håller återtaget när två mottagna original stämmer', async () => {
  const c = clientA, n = { ...facilities(), reference: 'TWICE', start: field210(startIn(11)) }
  await pending(c, n.consumptionPoint)
  const first = await arrive(c, n), second = await arrive(c, n)
  expect(await taskStatus(first)).toEqual(['open'])
  expect(await taskStatus(second)).toEqual(['open'])
  const cancel = await arrive(c, n, true)
  expect(await apply(c, cancel)).toMatchObject({ applied: false, partition: [{ disposition: 'held', reason: 'z04c_exact_original_unavailable' }] })
  expect(await taskStatus(first)).toEqual(['open'])
  expect(await taskStatus(second)).toEqual(['open'])
}, T)
