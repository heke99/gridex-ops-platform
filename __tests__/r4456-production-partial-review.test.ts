// r4456: PM.14, NY.61
// The daily control runs in a separate transaction, after sync or a sealed mixed response.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { closeUnderlayDatabase, db, own as consumer, rows, seed, service } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { answer, boot, clear, foreignProducer, mixed, producer, slots, sync, thirdProducer as third } from './helpers/productionRequestCoverage'

const run = (who: typeof producer) => service("select public.gridex_metering_daily_control_v1($1,'2026-06-03') r",[who.company])
const reviews = () => rows(`select company_id,environment,status,metering_point_id,subject_key,input_refs,outcome
  from public.ediel_rule_reviews where rule_id='PM.14' and subject_type='production_partial'
  order by company_id,subject_key`)
const snapshot = () => rows(`select to_jsonb(m) message, to_jsonb(a) ack
  from public.ediel_messages m left join public.ediel_ack_transaction_results a on a.source_message_id=m.id
  where m.message_code='E66' order by m.id,a.source_transaction_id`)

beforeAll(async () => {
  await boot()
  await applyForwardMigration(db,'20270120312000_production_daily_watch')
  await applyForwardMigration(db,'20270120312002_production_withdrawal_review')
  await applyForwardMigration(db,'20270120312003_production_partial_review')
},180_000)
beforeEach(async()=>{
  await clear()
  await seed('delete from ediel_rule_review_events')
  await seed('delete from ediel_rule_reviews')
},60_000)
afterAll(closeUnderlayDatabase)

it('creates one review per response in its own company even after repeated sync and daily runs',async()=>{
  const expected=[]
  for(const who of [producer,foreignProducer,third]) {
    const reply=await answer(who,slots(95),'production')
    for(let i=0;i<2;i++) expect(await sync(reply)).toMatchObject({status:'partial'})
    expected.push({
      company_id:who.company,environment:'test',status:'action_required',metering_point_id:who.point,
      subject_key:who.request+'/'+reply.source,input_refs:{customerId:who.id,requestId:who.request,sourceMessageId:reply.source},
      outcome:{result:'production_response_partial'},
    })
  }
  expect(await reviews()).toEqual([])
  const before=await snapshot()
  await run(producer)
  expect(await reviews()).toEqual(expected.slice(0,1))
  for(const who of [producer,foreignProducer,third]) {await run(who); await run(who)}
  expect(await reviews()).toEqual(expected)
  expect(await rows('select event_type from ediel_rule_review_events')).toEqual(expected.map(()=>({event_type:'created'})))
  expect(await snapshot()).toEqual(before)
},90_000)

it('records a second independent response on an open request, never a consumption response',async()=>{
  const a=await answer(producer,slots(1),'production')
  await sync(a)
  await run(producer)
  const b=await answer(producer,[{slot:1,kwh:'1'}],'production')
  await sync(b)
  await sync(await answer(consumer,slots(1),'consumption'))
  await run(producer)
  expect((await reviews()).map(x=>x.subject_key)).toEqual([a.source,b.source].map(s=>producer.request+'/'+s))
},30_000)

it('uses the sealed mixed request and rechecks strict coverage before recording a case',async()=>{
  const partial=await mixed(producer,slots(95))
  await mixed(foreignProducer,slots(96))
  const before=await snapshot()
  for(const who of [producer,foreignProducer]) {await run(who); await run(who)}
  expect(await reviews()).toMatchObject([{subject_key:producer.request+'/'+partial.source,input_refs:{requestId:producer.request}}])
  expect(await snapshot()).toEqual(before)
},90_000)

it('ignores a completed request and a partial request cancelled before the daily control',async()=>{
  const complete=await answer(producer,slots(96),'production')
  for(let i=0;i<2;i++) expect(await sync(complete)).toMatchObject({status:'received'})
  await sync(await answer(foreignProducer,slots(1),'production'))
  await seed("update grid_owner_data_requests set status='cancelled' where id=$1",[foreignProducer.request])
  for(const who of [producer,foreignProducer]) await run(who)
  expect(await reviews()).toEqual([])
},60_000)

it('retries a failed daily review without affecting the committed reply or its acknowledgment',async()=>{
  const partial=await answer(producer,slots(1),'production')
  expect(await sync(partial)).toMatchObject({status:'partial'})
  const before=await snapshot()
  await db.exec(`create function public.reject_fixture_review() returns trigger language plpgsql as $$
    begin raise exception 'fixture_review_failed'; end $$;
    create trigger reject_fixture_review before insert on public.ediel_rule_reviews
    for each row execute function public.reject_fixture_review()`)
  try {
    await expect(run(producer)).rejects.toThrow('fixture_review_failed')
    expect(await reviews()).toEqual([])
    expect(await snapshot()).toEqual(before)
  } finally {
    await db.exec('drop trigger reject_fixture_review on public.ediel_rule_reviews; drop function public.reject_fixture_review()')
  }
  await run(producer)
  await run(producer)
  expect(await reviews()).toMatchObject([{input_refs:{sourceMessageId:partial.source}}])
  expect(await snapshot()).toEqual(before)
},30_000)

it('requires current matching evidence and skips a request completed before the daily control',async()=>{
  const stale=await mixed(foreignProducer,slots(1))
  await seed('delete from public.fixture_current_effects where source_id=$1',[stale.source])
  expect(await sync(await answer(producer,slots(95),'production'))).toMatchObject({status:'partial'})
  expect(await sync(await answer(producer,[{slot:95,kwh:'0'}],'production'))).toMatchObject({status:'received'})
  for(const who of [producer,foreignProducer]) await run(who)
  expect(await reviews()).toEqual([])
},60_000)
