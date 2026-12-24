// r4456: PM.14, NY.61
// The complete schema.sql with every constraint in PGlite, the real coverage function, history reader and request
// writer. Declared ports with their own tests: the sent wire period, the sent/received source match and the retained
// primary evidence.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, ACTOR, B, billed, closeUnderlayDatabase, db, deliver, one, seed, service, type Row } from './helpers/billingUnderlayFixture'
import { answer, bootBeforeUpdate, clear, consumer, covered, foreignProducer, mixed, producer, request, serial, slots, sync, thirdProducer, type Point, type Value } from './helpers/productionRequestCoverage'
type Direction = 'consumption' | 'production'
let compared: Row[]
beforeAll(async()=>{
  await bootBeforeUpdate()
  await clear()
  await seed("update public.grid_owner_data_requests set request_scope='meter_values' where id=$1",[consumer.request])
  const reply=await answer(consumer,invalid,'consumption')
  const snapshot=async()=>({sync:await sync(reply),history:await history(consumer),request:await request(consumer)})
  compared=[await snapshot()]
  await applyForwardMigration(db, '20270120312001_production_request_coverage')
  compared.push(await snapshot())
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(clear, 60_000)

describe('a request for fed-in energy', () => {
  it('is received when all 96 quarters of the day are stored as production', async () => {
    const reply = await answer(producer, slots(96), 'production')
    expect((await one<{ kwh: number }>(`select sum(value_kwh)::float8 kwh from public.metering_values where metering_point_id=$1`, [producer.point])).kwh).toBeCloseTo(12.4, 9)
    expect(await sync(reply)).toMatchObject({ status: 'received' })
    expect(await request(producer)).toMatchObject({ status: 'received', coverage: { coveredSeconds: 86_400, remainingSeconds: 0, remainingGapCount: 0 } })
  }, 60_000)
  it('stays open with 900 seconds left when one quarter is missing', async () => {
    expect(await sync(await answer(producer, slots(95), 'production'))).toMatchObject({ status: 'partial' })
    expect(await request(producer)).toMatchObject({ status: 'sent', coverage: { remainingSeconds: 900, remainingGapCount: 1 } })
  }, 60_000)
  it('keeps the same coverage when one quarter is corrected, and counts only the new value', async () => {
    await answer(producer, slots(96), 'production')
    await answer(producer, [{ slot: 10, kwh: '0.5', replaces: true }], 'production')
    expect(await covered(producer)).toBe(86_400)
    await seed(`update public.metering_values set is_current=false where metering_point_id=$1 and value_kwh=0.5`, [producer.point])
    expect(await covered(producer)).toBe(85_500)
  }, 60_000)
})

describe('the direction comes from the metering point, not from the value', () => {
  it.each<[string, string | null, string, Direction]>([['production', 'production', 'production', 'production'], ['product direction wins', 'production', 'consumption', 'production'], ['only measurement type', null, 'production', 'production'],
    ['consumption', 'consumption', 'consumption', 'consumption'], ['nothing stated', null, 'consumption', 'consumption'], ['mixed', 'mixed', 'mixed', 'consumption'], ['mixed measurement type', null, 'mixed', 'consumption']])('%s', async (_name, product, measurement, counted) => {
    await seed('update public.metering_points set product_direction=$1,measurement_type=$2 where id=$3', [product, measurement, consumer.point])
    await answer(consumer, [{ slot: 0, kwh: '1' }], 'consumption'); await answer(consumer, [{ slot: 1, kwh: '1' }, { slot: 2, kwh: '1' }], 'production')
    expect(await covered(consumer)).toBe(counted === 'production' ? 1800 : 900)
  })
  it.each<[string, Partial<Value>]>([['reading type', { reading: 'consumption' }], ['direction', { stored: 'consumption' }]])('a production point needs the right %s too', async (_name, wrong) => {
    await answer(producer, slots(4, wrong), 'production')
    expect(await covered(producer)).toBe(0)
  })
})

it('a value kept from an earlier answer to the same request counts by the direction of the point', async () => {
  for (const [who, direction, expected] of [[producer, 'production', 900], [producer, 'consumption', 0], [consumer, 'consumption', 900], [consumer, 'production', 0]] as const) {
    await clear(); await seed(`update public.grid_owner_data_requests set request_scope='meter_values'`)
    const first = await answer(who, [{ slot: serial % 90, kwh: '1' }], direction), later = await answer(who, [], direction)
    await seed('delete from gridex_utilts_binding.metering_application_receipts')
    const normalized = (await one<{ id: string }>('select id from public.normalized_metering_values where source_metering_value_id=$1', [first.ids[0]])).id
    await seed(`insert into public.metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference) values($1,$2,$3,$4,$5)`, [who.company, first.ids[0], normalized, later.source, later.transaction])
    await seed(`insert into gridex_e66_intake.matched_request_basis(source_id,company_id,environment,request_id,source_sha256,transaction_id,contract_hash,basis_digest,parsed_digest,actor_id) values($1,$2,'test',$3,$4,$5,$4,'\\x00','\\x00',$6)`, [later.source, who.company, who.request, later.contractHash, later.transaction, ACTOR])
    await seed(`insert into gridex_e66_intake.completions(source_id,company_id,environment,source_sha256,transaction_id,contract_hash,observation_count,seal_actor,seal_lease) values($1,$2,'test',$3,$4,$3,1,$5,$5)`, [later.source, who.company, later.contractHash, later.transaction, ACTOR])
    await seed(`insert into gridex_e66_metering_stage.jobs(source_id,company_id,environment,transaction_id,raw_hash,contract_hash,observation_count,next_ordinal,ready_ordinal) values($1,$2,'test',$3,$4,$4,1,1,1)`, [later.source, who.company, later.transaction, later.contractHash])
    await seed(`insert into gridex_e66_metering_stage.effects(source_id,ordinal,metering_id,normalized_id) values($1,0,$2,$3)`, [later.source, first.ids[0], normalized])
    expect(await covered(who)).toBe(expected)
  }
})

it('a customer with both facilities is billed for the withdrawn energy only', async () => {
  const month = { from: new Date(Date.UTC(2026, 9, 31, 23)).toISOString(), until: new Date(Date.UTC(2026, 10, 30, 23)).toISOString() }
  await deliver([{ ...month, kwh: 300 }])
  await answer(producer, slots(96, { kwh: '2.083333' }), 'production')
  expect(await covered(producer)).toBe(86_400); expect(await covered(consumer)).toBe(0)
  expect(await billed()).toBe(300)
}, 60_000)

it('the same facility id in another company covers nothing, and a foreign request gives nothing', async () => {
  await answer(producer, slots(8), 'production')
  expect(await covered(producer)).toBe(7200); expect(await covered(foreignProducer)).toBe(0)
  expect(await covered(producer, B)).toBe(0); expect(await covered(foreignProducer, A)).toBe(0)
})

it('nobody but the owner can run the coverage function', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) expect((await one<{ ok: boolean }>("select has_function_privilege($1,'gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)','EXECUTE') ok", [role])).ok).toBe(false)
})

it('prövar mottagna mätvärden i en skrivskyddad transaktion inom rätt bolag', async () => {
  await answer(producer, slots(1), 'production')
  await db.exec('begin read only')
  try {
    expect(await covered(producer)).toBe(900)
    expect(await covered(producer, B)).toBe(0)
  } finally { await db.exec('rollback') }
}, 60_000)

// r4456: PM.14, NY.61
const history = (who: Point) => service<{coverage:{coveredSeconds:number}}>(
  `select public.gridex_read_e66_request_response_history_v1($1,$2,'test',100) r`, [who.company,who.request])
const invalid: Value[] = [
  {slot:0,kwh:'0',quality:'46'}, {slot:1,kwh:'-1'}, {slot:2,kwh:'1',quarters:4}, {slot:6+1/15,kwh:'1'},
]
it.each(invalid)('keeps production open for %j without changing the technical receipt',async value=>{
  await answer(producer,[value],'production')
  const before=await covered(producer)
  expect(before).toBe(900*(value.quarters??1))
  expect((await history(producer)).coverage.coveredSeconds).toBe(0)
  expect(await covered(producer)).toBe(before)
})
it('keeps the same consumption coverage as the receipt reader including non-quarterly intervals',async()=>{
  expect(compared[0]).toMatchObject({sync:{status:'partial'},history:{coverage:{coveredSeconds:6300}}})
  expect(compared[1]).toEqual(compared[0])
  await answer(consumer,invalid,'consumption')
  expect((await history(consumer)).coverage.coveredSeconds).toBe(await covered(consumer))
})
it('reports one outstanding production quarter on repeated sync even if a missing marker spans it',async()=>{
  const reply=await answer(producer,[...slots(95),{slot:95,kwh:'0',quality:'46'}],'production')
  expect(await covered(producer)).toBe(86400)
  for(let attempt=0;attempt<2;attempt++) {
    expect(await sync(reply)).toMatchObject({status:'partial'})
    expect(await request(producer)).toMatchObject({ status:'sent', coverage:{remainingSeconds:900,remainingGapCount:1} })
  }
}, 60_000)
it('mixes only currently verified quarters with the ordinary answer, never across companies', async()=>{
  await answer(producer,slots(1),'production')
  const reply=await mixed(producer,[{slot:1,kwh:'0'},{slot:2,kwh:'0',quality:'46'},{slot:3,kwh:'-5'},{slot:4,kwh:'1',quarters:4}])
  expect((await history(producer)).coverage.coveredSeconds).toBe(1800)
  await answer(thirdProducer,slots(3),'production')
  expect((await history(foreignProducer)).coverage.coveredSeconds).toBe(0)
  expect((await history(thirdProducer)).coverage.coveredSeconds).toBe(2700)
  expect(await covered(producer)).toBe(900)
  await seed('delete from public.fixture_current_effects where source_id=$1',[reply.source])
  expect((await history(producer)).coverage.coveredSeconds).toBe(900)
})
