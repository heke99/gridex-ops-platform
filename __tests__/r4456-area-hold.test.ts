// r4456: 5.1, NY.48, NY.49, NY.52, KQ7
// Ett oklart områdesbesked håller svaret på Z04A. Det riktiga inkommande flödet körs mot hela schemat.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seed } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { clientA, clientB, gridex, noticeWire, ownPoint, receive, smtpEnvironment, startSupplyReceptionStack, type Company } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, broken: false, actor: '' }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = io.broken && name === 'gridex_last_resort_area_hold_v1'
      ? Promise.resolve({ data: null, error: { message: 'synthetic' } }) : client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
vi.mock('@/lib/customer-operations/automationConfig', () => ({validateAutomationUserConfig: async()=>({ok:true,userId:io.actor})}))
vi.mock('@/lib/ediel/sla/actorTestWatch', () => ({sweepActorTestWatch:async()=>({opened:0,closed:0,failed:0})}))
vi.mock('@/lib/ediel/sla/withdrawalWatch', () => ({advanceWithdrawalWatches:async()=>({checked:0,failed:0})}))
import { GET } from '@/app/api/cron/ediel/ack-deadlines/route'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { heldReplyFacts, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'

const T = 120_000
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const run = (c: Company, id: string) => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
const summer = { document: '202707051000', start: '202707060000', subtype: 'A' } as const
const winter = { document: '202712051000', start: '202712060000', subtype: 'A' } as const
const answers = async (id: string) => rows<{ family: string; outcome: string; wire: string }>(`select message_family family, ack_outcome outcome, raw_payload wire
  from ediel_messages where related_message_id=$1 and direction='outbound' order by 1`, [id])
const summary = async (id: string) => (await answers(id)).map(row => `${row.family}:${row.outcome}`)
const codes = async (id: string) => (await answers(id)).filter(row => row.family === 'APERAK').flatMap(row => row.wire.split(/(?=ERC\+)/).slice(1).map(group =>
  [/ERC\+(\d+)/, /FTX\+AAO\+\+(\d*)/, /RFF\+Z07:(\d+)/].map(part => part.exec(group)?.[1] ?? '').join(' '))).sort()
const task = async (id: string) => (await rows<{ company: string; due: Date; priority: string; description: string; status: string }>(
  `select company_id company, due_at due, priority, description, status from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [id]))
const alarm = (id: string) => rows<{ company: string; due: Date; status: string; refs: Record<string, unknown>; outcome: { result: string } }>(
  `select company_id company, due_at due, status, input_refs refs, outcome from ediel_rule_reviews where subject_key=$1`, [`${id}:area`])
const receipts = (id: string) => rows('select first_line_index from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [id])
/** Byter nätområde för anläggning `own` i originalet. */
function areas(wire: string, own: readonly string[]) {
  let at = -1
  return wire.replace(/RFF\+Z05:TES/g, () => `RFF+Z05:${own[++at]}`)
}
async function arrive(c: Company, own: readonly string[], times: { document: string; start: string; subtype: 'A' } = summer, receivedAt = '2027-07-05T09:00:00Z') {
  const id = await receive(io.db, c, areas(noticeWire(c, { ...times, count: own.length }), own), receivedAt)
  await run(c, id)
  return id
}
async function decide(c: Company, area: string, mode: 'enabled' | 'never' | 'disabled', supplier = c.ediel) {
  const publication = randomUUID()
  if (mode !== 'never') await seed(io.db, `insert into last_resort_area_sources(id,company_id,environment,kind,area_code,area_version,grid_owner_id,valid_from,source_reference,
      publisher,published_on,retrieved_on,supplier_name,supplier_org_number,supplier_ediel_id,registered_by,reviewed_by,reviewed_at,review_note)
    values ('${publication}','${c.id}','test','publication','Nät ${area}','v1','${c.grid}','2027-07-01','Prov','Testnät','2027-06-01','2027-06-02','Prov','55600${c.ediel}','${supplier}',
      '${c.actor}','${c === clientB ? clientA.actor : clientB.actor}',now(),'Kontrollerad')`)
  await seed(io.db, `insert into last_resort_roles(company_id,environment,grid_owner_id,publication_id,grid_areas,valid_from,source_reference,mode,channel,actor_user_id)
    values ('${c.id}','test','${c.grid}',${mode === 'never' ? 'null' : `'${publication}'`},array['${area}'],'2027-07-01','Prov','${mode}',${mode === 'enabled' ? `'written'` : 'null'},'${c.actor}')`)
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    for (const name of ['20261223310000_ediel_response_risk_notice', '20261227000000_ediel_supply_reception', '20270110120000_last_resort_role', '20270120330000_ediel_match_production_reference',
      '20270120335000_ediel_saved_production_reference', '20270120433001_ediel_first_production_reference', '20270120520000_last_resort_area_hold', '20270120521000_ediel_outbox_contrl_order','20270120571001_last_resort_area_retry'])
      await applyForwardMigration(db, name)
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
  for (const c of [gridex, clientA, clientB]) await seed(io.db, `update companies set test_ediel_id='${c.ediel}', organization_number='55600${c.ediel}' where id='${c.id}'`)
  await decide(clientA, 'TES', 'enabled')
  await decide(gridex, 'TES', 'enabled')
  await decide(clientB, 'TES', 'disabled')
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

it.each([
  ['sommar', clientA, 'AA1', summer, '2027-07-05T09:00:00Z', '2027-07-05T09:30:00.000Z', 'kl. 11:30'],
  ['vinter', gridex, 'AA2', winter, '2027-12-05T09:00:00Z', '2027-12-05T09:30:00.000Z', 'kl. 10:30'],
] as const)('håller hela svaret till %stidens frist och svarar rätt när området är avgjort', async (_season, c, area, times, receivedAt, due, clock) => {
  const id = await arrive(c, ['TES', area], times, receivedAt)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  expect(await receipts(id)).toEqual([])
  const [own, ...others] = await task(id)
  expect(others).toEqual([])
  expect(own).toMatchObject({ company: c.id, priority: 'critical', due: new Date(due) })
  expect(own.description).toContain('Svaret väntar på ditt besked')
  expect(own.description).toContain(clock)
  expect(await alarm(id)).toMatchObject([{ company: c.id, status: 'action_required', due: new Date(due), outcome: { result: 'held_area_reply' } }])
  // Omkörning, även efter fristen, hittar inte på ett svar och ger ingen ny uppgift.
  await run(c, id)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  expect(await task(id)).toHaveLength(1)
  expect(await alarm(id)).toHaveLength(1)
  await decide(c, area, 'never')
  await run(c, id)
  expect(await summary(id)).toEqual(['APERAK:negative', 'CONTRL:positive'])
  expect(await codes(id)).toEqual([`100  ${ownPoint(0)}`, `42 260 ${ownPoint(1)}`])
  expect((await task(id))[0].description).toContain('godtar vissa anläggningar och avvisar andra')
  const fixed = await answers(id)
  await run(c, id)
  expect(await answers(id)).toEqual(fixed)
}, T)

it('ett område som blir bolagets eget ger positivt svar', async () => {
  const id = await arrive(clientA, ['BB1'])
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  await decide(clientA, 'BB1', 'enabled')
  await run(clientA, id)
  expect(await codes(id)).toEqual([`100  ${ownPoint(0)}`])
}, T)

it('ett känt hinder och ett oklart område i samma meddelande väntar på ett gemensamt svar', async () => {
  await decide(clientA, 'CC1', 'never')
  const id = await arrive(clientA, ['CC1', 'CC2'])
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  expect((await alarm(id))[0].refs).toMatchObject({ rejectionWaits: true })
  expect(heldReplyFacts((await alarm(id))[0].refs)).toContain('Z04: områdesbeskedet saknas')
  expect(RULE_REVIEW_RESULTS.held_area_reply).toContain('Inget svar sänds av sig självt')
  await decide(clientA, 'CC2', 'enabled')
  await run(clientA, id)
  expect(await codes(id)).toEqual([`100  ${ownPoint(1)}`, `42 260 ${ownPoint(0)}`])
}, T)

it('ett avgjort område svarar direkt och ett eget fältfel väntar inte på området', async () => {
  expect(await codes(await arrive(clientA, ['TES']))).toEqual([`100  ${ownPoint(0)}`])
  const id = await receive(io.db, clientA, areas(noticeWire(clientA, { ...summer }), ['DD1']).replace(/DTM\+92:[^']*'/, '').replace(/UNT\+(\d+)/, (_all, n) => `UNT+${Number(n) - 1}`), '2027-07-05T09:00:00Z')
  await run(clientA, id)
  expect(await codes(id)).toEqual([`41 210 ${ownPoint(0)}`])
  expect(await alarm(id)).toEqual([])
}, T)

it('avstängd roll svarar som förut och en redan besvarad anmälan hålls inte i efterhand', async () => {
  const id = await arrive(clientB, ['EE1'])
  expect(await codes(id)).toEqual([`100  ${ownPoint(0)}`])
  expect(await alarm(id)).toEqual([])
  const before = await answers(id)
  await decide(clientB, 'EE2', 'enabled')
  await run(clientB, id)
  expect(await answers(id)).toEqual(before)
  expect(await alarm(id)).toEqual([])
  expect(await summary(await arrive(clientB, ['EE1']))).toEqual(['CONTRL:positive'])
}, T)

it('SV.04: riktiga CONTRL med alla spärrar på hämtas efter mottagningstid', async () => {
  await io.db.exec(`update ediel_outbox set status='superseded' where status in ('prepared','queued')`)
  const sent = { ...summer, document: '202707051059' } as const
  const late = await arrive(clientA, ['TES'], sent, '2027-07-05T09:05:00Z'), early = await arrive(clientB, ['TES'], sent, '2027-07-05T09:00:00Z')
  // Svaren köades när originalen kom in, inte när provet körs. Den inbördes köordningen behålls, så det sena svaret är äldst i kön.
  await io.db.exec(`update ediel_outbox set created_at='2027-07-05T09:10:00Z'::timestamptz+(created_at-(select min(created_at) from ediel_outbox where status in ('prepared','queued')))
    where status in ('prepared','queued')`)
  const rounds = await io.db.transaction(async tx => {
    const claim = async () => {
      await tx.exec('set local role service_role')
      const { rows: found } = await tx.query<{ id: string; source: string; family: string }>(`select id, source_message_id source, message_family family from public.claim_ediel_outbox_items('test',null,10,'prov','10 minutes')`)
      await tx.exec('reset role')
      return found
    }
    const contrl = await claim(), waiting = await claim()
    await tx.exec('set local session_replication_role = replica')
    await tx.query(`update ediel_outbox set status='sent', locked_at=null, locked_by=null where id=any($1::uuid[])`, [contrl.map(row => row.id)])
    await tx.exec('set local session_replication_role = origin')
    const aperak = await claim()
    await tx.rollback()
    return { contrl, waiting, aperak }
  })
  expect(rounds.contrl.map(row => [row.family, row.source])).toEqual([['CONTRL', early], ['CONTRL', late]])
  // APERAK väntar medan CONTRL för samma fil är på väg ut och går sedan för båda bolagen.
  expect(rounds.waiting).toEqual([])
  expect(rounds.aperak.map(row => [row.family, row.source]).sort()).toEqual([['APERAK', early], ['APERAK', late]].sort())
}, T)

it('kan rollen inte läsas väljs inget svar', async () => {
  io.broken = true
  const id = await receive(io.db, clientA, areas(noticeWire(clientA, summer), ['FF1']), '2027-07-05T09:00:00Z')
  await expect(run(clientA, id)).rejects.toThrow('last_resort_area_hold_unavailable')
  io.broken = false
  expect((await summary(id)).filter(row => row.startsWith('APERAK'))).toEqual([])
  expect(await task(id)).toHaveLength(1)
}, T)

it('frågan om rollen är bunden till bolag, miljö och meddelande och kan bara ställas av servern', async () => {
  const id = await arrive(clientA, ['GG1'])
  const ask = (company: string, environment: string) => io.db.query('select gridex_last_resort_area_hold_v1($1,$2,$3,null,null) r', [company, id, environment])
  expect((await ask(clientA.id, 'test')).rows).toMatchObject([{ r: { hold: true } }])
  await expect(ask(clientB.id, 'test')).rejects.toThrow('last_resort_message_not_in_company')
  await expect(ask(clientA.id, 'production')).rejects.toThrow('last_resort_message_not_in_company')
  expect(await rows(`select has_function_privilege('authenticated','gridex_last_resort_area_hold_v1(uuid,uuid,text,date,date)','execute') a, provolatile v
    from pg_proc where proname='gridex_last_resort_area_hold_v1'`)).toEqual([{ a: false, v: 's' }])
}, T)

// r4456: 13.1
async function sweep(c: Company) {
  io.actor=c.actor
  vi.stubEnv('EDIEL_CRON_SECRET','local')
  return GET(new NextRequest('https://ops.test/api/cron/ediel/ack-deadlines',{headers:{authorization:'Bearer local'}}))
}

it('13.1 prövar automatiskt bara styrkta besked i eget bolag och avgör KQ7 en gång',async()=>{
  const id=await arrive(clientA,['QA1','QA2'])
  await decide(clientA,'QA1','never')
  await sweep(clientA)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  await decide(clientA,'QA2','enabled')
  await sweep(clientB)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  const final=await (await sweep(clientA)).json()
  expect(final).toMatchObject({areas:{closed:1,failed:0}})
  expect((await task(id))[0]).toMatchObject({status:'open', description:expect.stringContaining('godtar vissa anläggningar')})
  expect(await codes(id)).toEqual([`100  ${ownPoint(1)}`,`42 260 ${ownPoint(0)}`])
  expect(await alarm(id)).toMatchObject([{status:'resolved'}])
  const fixed=await answers(id)
  await sweep(clientA)
  expect(await answers(id)).toEqual(fixed)
  expect(await rows(`select event_type from ediel_rule_review_events e join ediel_rule_reviews r on r.id=e.review_id
    where r.subject_key=$1 and e.event_type='resolved'`,[id+':area'])).toHaveLength(1)
},T)

it('13.1 larmar när fem minuter återstår av den styrkta APERAK-fristen, utan gissat svar',async()=>{
  const id=await arrive(gridex,['QA3'],winter,'2027-12-05T09:00:00Z')
  const risk=()=>rows(`select company_id,due_at,status from customer_operation_tasks where task_type='ediel_response_risk'
    and metadata->>'eventKey'=$1`,[id+':APERAK'])
  const tick=(now:string)=>checkAckDeadlines({actorUserId:gridex.actor,companyId:gridex.id,now})
  await tick('2027-12-05T09:24:59Z')
  expect(await risk()).toEqual([])
  await tick('2027-12-05T09:25:00Z')
  expect(await risk()).toEqual([{company_id:gridex.id,due_at:new Date('2027-12-05T09:30:00Z'),status:'open'}])
  await tick('2027-12-05T09:30:01Z')
  expect(await risk()).toHaveLength(1)
  await sweep(gridex)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  expect(await alarm(id)).toMatchObject([{status:'action_required'}])
},T)

it('13.1 omstart efter avbrott och spärr mot parallell körning, fel bolag och gammalt lås',async()=>{
  const id=await arrive(clientA,['QA4'])
  await decide(clientA,'QA4','never')
  const claim=async ()=>{
    const [set]=await rows<{work:{id:string,token:string,message_id:string}[]}>('select gridex_claim_area_replies_v1($1) work',[clientA.actor])
    return set.work.find(row=>row.message_id===id)
  }
  const first=(await claim())!
  expect(first).toBeDefined()
  expect(await claim()).toBeUndefined()
  await rows("update gridex_received_sources.area_reply_attempts set tried_at=now()-interval '2 minutes' where review_id=$1",[first.id])
  const second=(await claim())!
  expect(second.token).not.toBe(first.token)
  await run(clientA,id)
  expect(await codes(id)).toEqual([`42 260 ${ownPoint(0)}`])
  const finish=(company:string,token:string)=>rows('select gridex_finish_area_reply_v1($1,$2,$3,$4,$5) closed',
    [company,clientA.actor,first.id,token,id])
  expect((await task(id))[0].status).toBe('open')
  expect(await finish(clientA.id,first.token)).toEqual([{closed:false}])
  expect(await finish(clientB.id,second.token)).toEqual([{closed:false}])
  expect(await alarm(id)).toMatchObject([{status:'action_required'}])
  const fixed=await answers(id)
  await rows("update gridex_received_sources.area_reply_attempts set tried_at=now()-interval '2 minutes' where review_id=$1",[first.id])
  await sweep(clientA)
  expect(await alarm(id)).toMatchObject([{status:'resolved'}])
  expect(await answers(id)).toEqual(fixed)
  expect((await task(id))[0].status).toBe('done')
  expect(await rows(`select proname from pg_proc where proname in ('gridex_claim_area_replies_v1','gridex_finish_area_reply_v1')
    and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('anon',oid,'execute'))`)).toEqual([])
},T)

it('13.1 områdesbesked i annat bolag kan aldrig frigöra svaret',async()=>{
  const id=await arrive(gridex,['QA5'])
  await decide(clientB,'QA5','never')
  await sweep(gridex)
  expect(await summary(id)).toEqual(['CONTRL:positive'])
  await decide(gridex,'QA5','enabled')
  await sweep(gridex)
  expect(await codes(id)).toEqual([`100  ${ownPoint(0)}`])
  expect(await alarm(id)).toMatchObject([{status:'resolved'}])
},T)
