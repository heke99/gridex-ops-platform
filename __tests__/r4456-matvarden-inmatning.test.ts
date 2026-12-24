// r4456: PM.14, NY.61
// The complete schema.sql with every constraint in PGlite, the real coverage function, history reader and request
// writer. Declared ports with their own tests: the sent wire period, the sent/received source match and the retained
// primary evidence.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, ACTOR, B, billed, bootUnderlayDatabase, closeUnderlayDatabase, customer, db, deliver, foreign, one, own as consumer, resetUnderlays, seed, service, sha, uuid, type Row } from './helpers/billingUnderlayFixture'

const PRODUCTION = '735999100000000016', DAY = Date.UTC(2026, 5, 2, 23), QUARTER = 900_000
const at = (slot: number) => new Date(DAY + slot * QUARTER).toISOString()
const RANGE = `[${at(0)},${at(96)})`
type Point = typeof consumer
type Direction = 'consumption' | 'production'
const producer: Point = { ...customer(0x400), id: consumer.id }, foreignProducer: Point = { ...customer(0x500), company: B, id: foreign.id }
let serial = 0

type Value = { slot: number; kwh: string; reading?: Direction; stored?: Direction; replaces?: boolean }
/** One accepted E66 whose observations are stored with their receipts, as the metering writer stores them. */
async function answer(who: Point, values: Value[], direction: Direction) {
  const n = ++serial, source = uuid(0x60000 + n), series = uuid(0x70000 + n), transaction = `TX-${n}`, contractHash = sha(source), ids: string[] = []
  await seed(`insert into public.ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,grid_owner_data_request_id,metering_point_id,customer_id,site_id,raw_payload)
    values($1,$2,'inbound','edifact','UTILTS','E66','test',$3,$4,$5,$6,'synthetic')`, [source, who.company, who.request, who.point, who.id, who.site])
  await seed(`insert into public.meter_reading_series(id,company_id,source_ediel_message_id,source_transaction_reference,dedupe_key,message_code) values($1,$2,$3,$4,$4,'E66')`, [series, who.company, source, transaction])
  await seed(`insert into public.ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,syntax_result,guide_validation_result,processability_result,disposition,persistence_status,planned_response_type,persisted_series_id)
    values($1,'test',$2,$3,'positive','positive','positive','accepted','persisted','positive_aperak',$4)`, [who.company, source, transaction, series])
  await seed(`insert into gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_version,contract,contract_hash) values($1,$2,'test',$3,$4,2,$5,$6)`,
    [series, who.company, source, transaction, JSON.stringify({ metering: { capability: 'write', sourceRequestId: who.request, customerId: who.id, siteId: who.site, meteringPointId: who.point }, observations: values.map((_, ordinal) => ({ ordinal })) }), contractHash])
  for (const [ordinal, { slot, kwh, reading = direction, stored = direction, replaces }] of values.entries()) {
    const value = uuid(0x100000 + ++serial), normalized = uuid(0x200000 + serial), link = uuid(0x300000 + serial)
    if (replaces) {
      await seed(`update public.metering_values set is_current=false,revision_status='replaced' where metering_point_id=$1 and period_start=$2`, [who.point, at(slot)])
      await seed(`update public.normalized_metering_values set revision_status='replaced' where metering_point_id=$1 and period_start=$2`, [who.point, at(slot)])
    }
    await seed(`insert into public.metering_values(id,company_id,customer_id,site_id,metering_point_id,source_request_id,source_ediel_message_id,source_transaction_reference,source_transaction_id,source_system,reading_type,direction,value_kwh,period_start,period_end,read_at)
      values($1,$2,$3,$4,$5,$6,$7,$8,$8,'ediel_utilts',$9,$10,$11,$12,$13::timestamptz,$13::timestamptz)`, [value, who.company, who.id, who.site, who.point, who.request, source, transaction, reading, stored, kwh, at(slot), at(slot + 1)])
    await seed(`insert into public.normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,direction,source_transaction_reference)
      values($1,$2,$3,$4,$5,$6,$7,$8,'ediel_utilts',$9,$10,$11,$12)`, [normalized, who.company, who.id, who.site, who.point, at(slot), at(slot + 1), kwh, source, value, stored, `${transaction}|${ordinal}`])
    await seed(`insert into public.metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference) values($1,$2,$3,$4,$5,$6)`, [link, who.company, value, normalized, source, transaction])
    await seed(`insert into gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,contract_hash,value_id,normalized_id,source_link_id,value_hash,normalized_hash)
      select $1,'test',$2,$3,$4,decode($5,'hex'),m.id,n.id,$6,gridex_utilts_binding.application_value_hash_v1(m),gridex_utilts_binding.application_normalized_hash_v1(n)
      from public.metering_values m join public.normalized_metering_values n on n.source_metering_value_id=m.id where m.id=$7`, [who.company, source, transaction, ordinal, contractHash, link, value])
    ids.push(value)
  }
  return { source, transaction, ids, who, contractHash }
}
const slots = (count: number, extra: Partial<Value> = {}): Value[] => Array.from({ length: count }, (_, slot) => ({ slot, kwh: slot < 95 ? '0.129' : '0.145', ...extra }))
const covered = async (who: Point, company = who.company) => Number((await one<{ s: string }>(`select coalesce(sum(extract(epoch from upper(r)-lower(r))),0)::text s
  from unnest(gridex_utilts_binding.e66_protected_request_coverage_v1($1,$2,'test',$3::tstzrange)) r`, [company, who.request, RANGE])).s)
const sync = ({ source, ids, who }: Awaited<ReturnType<typeof answer>>) => service<Row>(`select public.gridex_sync_current_e66_request_v1($1,$2,$3,$4,$5::uuid[],$6::jsonb) r`,
  [who.company, who.request, ACTOR, source, ids, JSON.stringify({ edielMessageId: source, ingestedMeterValueId: ids[0], ingestedMeterValueIds: ids })])
const request = (who: Point) => one<{ status: string; coverage: Row | null }>(`select status,response_payload->'verifiedCoverage' coverage from public.grid_owner_data_requests where id=$1`, [who.request])

beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20261229600000_ediel_production_request_coverage')
  await db.exec(`create or replace function gridex_utilts_binding.e73_sent_request_range_v1(p_company_id uuid,p_request_id uuid,p_environment text) returns tstzrange language sql as $f$ select '${RANGE}'::tstzrange $f$;
    create or replace function gridex_utilts_binding.e66_sync_sources_match_v1(q public.grid_owner_data_requests,env text,actor uuid,source_id uuid,outbound_id uuid,value_ids uuid[]) returns boolean language sql as $f$ select true $f$;
    create or replace function gridex_utilts_binding.require_execution_actor_v1(p_company_id uuid, p_actor_user_id uuid) returns void language sql as $f$ select $f$;
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql as $f$ select true $f$;
    create or replace function gridex_e66_intake.request_upgrade_state_v1(p_source uuid) returns text language sql as $f$ select 'outside'::text $f$;
    create or replace function gridex_e66_intake.has_retained_e66_primary_v1(j gridex_e66_metering_stage.jobs,ordinal integer,m public.metering_values,n public.normalized_metering_values) returns boolean language sql as $f$ select true $f$`)
  for (const who of [producer, foreignProducer]) {
    await seed(`insert into public.customer_sites(id,company_id,customer_id,site_type) values($1,$2,$3,'production')`, [who.site, who.company, who.id])
    await seed(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type,product_direction) values($1,$2,$3,$4,$4,$5,'production','production')`, [who.point, who.company, who.id, who.site, PRODUCTION])
    await seed(`insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,request_scope,status) values($1,$2,$3,$4,$5,'meter_values','sent')`, [who.request, who.company, who.id, who.site, who.point])
  }
}, 180_000)
afterAll(closeUnderlayDatabase)
const clear = async () => {
  await resetUnderlays()
  for (const table of ['gridex_e66_metering_stage.effects', 'gridex_e66_metering_stage.jobs', 'gridex_e66_intake.completions', 'gridex_e66_intake.matched_request_basis']) await seed(`delete from ${table}`)
  await seed('delete from gridex_utilts_binding.metering_application_receipts'); await seed('delete from gridex_utilts_binding.contracts')
  await seed('delete from public.ediel_ack_transaction_results'); await seed('delete from public.ediel_messages')
  await seed(`update public.metering_points set product_direction='production',measurement_type='production' where id=any($1::uuid[])`, [[producer.point, foreignProducer.point]])
  await seed(`update public.metering_points set product_direction=null,measurement_type='consumption' where id=$1`, [consumer.point])
  await seed(`update public.grid_owner_data_requests set status='sent',request_scope=case when id=$1 then 'billing_underlay' else 'meter_values' end,response_payload='{}'`, [consumer.request])
}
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
