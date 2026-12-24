import { applyForwardMigration } from './forwardMigration'
import { ACTOR, B, bootUnderlayDatabase, customer, db, foreign, one, own as consumer, resetUnderlays, seed, service, sha, uuid, type Row } from './billingUnderlayFixture'

const PRODUCTION = '735999100000000016', DAY = Date.UTC(2026, 5, 2, 23), QUARTER = 900_000
const at = (slot: number) => new Date(DAY + slot * QUARTER).toISOString()
const RANGE = `[${at(0)},${at(96)})`
export type Point = typeof consumer
type Direction = 'consumption' | 'production'
export const producer: Point = { ...customer(0x400), id: consumer.id }, foreignProducer: Point = { ...customer(0x500), company: B, id: foreign.id }
export const thirdProducer: Point = {...customer(0x600), company:uuid(0x6ab)}
export let serial = 0

export type Value = { slot: number; kwh: string; reading?: Direction; stored?: Direction; replaces?: boolean; quality?: string; quarters?: number }
/** One accepted E66 whose observations are stored with their receipts, as the metering writer stores them. */
export async function answer(who: Point, values: Value[], direction: Direction) {
  const n = ++serial, source = uuid(0x60000 + n), series = uuid(0x70000 + n), transaction = `TX-${n}`, contractHash = sha(source), ids: string[] = []
  await seed(`insert into public.ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,grid_owner_data_request_id,metering_point_id,customer_id,site_id,raw_payload)
    values($1,$2,'inbound','edifact','UTILTS','E66','test',$3,$4,$5,$6,'synthetic')`, [source, who.company, who.request, who.point, who.id, who.site])
  await seed(`insert into public.meter_reading_series(id,company_id,source_ediel_message_id,source_transaction_reference,dedupe_key,message_code) values($1,$2,$3,$4,$4,'E66')`, [series, who.company, source, transaction])
  await seed(`insert into public.ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,syntax_result,guide_validation_result,processability_result,disposition,persistence_status,planned_response_type,persisted_series_id)
    values($1,'test',$2,$3,'positive','positive','positive','accepted','persisted','positive_aperak',$4)`, [who.company, source, transaction, series])
  await seed(`insert into gridex_utilts_binding.contracts(series_id,company_id,environment,source_message_id,transaction_id,contract_version,contract,contract_hash) values($1,$2,'test',$3,$4,2,$5,$6)`,
    [series, who.company, source, transaction, JSON.stringify({ metering: { capability: 'write', sourceRequestId: who.request, customerId: who.id, siteId: who.site, meteringPointId: who.point }, observations: values.map((_, ordinal) => ({ ordinal })) }), contractHash])
  for (const [ordinal, { slot, kwh, reading = direction, stored = direction, replaces, quality, quarters = 1 }] of values.entries()) {
    const value = uuid(0x100000 + ++serial), normalized = uuid(0x200000 + serial), link = uuid(0x300000 + serial)
    if (replaces) {
      await seed(`update public.metering_values set is_current=false,revision_status='replaced' where metering_point_id=$1 and period_start=$2`, [who.point, at(slot)])
      await seed(`update public.normalized_metering_values set revision_status='replaced' where metering_point_id=$1 and period_start=$2`, [who.point, at(slot)])
    }
    await seed(`insert into public.metering_values(id,company_id,customer_id,site_id,metering_point_id,source_request_id,source_ediel_message_id,source_transaction_reference,source_transaction_id,source_system,reading_type,direction,value_kwh,period_start,period_end,read_at,quality_code)
      values($1,$2,$3,$4,$5,$6,$7,$8,$8,'ediel_utilts',$9,$10,$11,$12,$13::timestamptz,$13::timestamptz,$14)`, [value, who.company, who.id, who.site, who.point, who.request, source, transaction, reading, stored, kwh, at(slot), at(slot + quarters), quality ?? null])
    await seed(`insert into public.normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,direction,source_transaction_reference,quality_status)
      values($1,$2,$3,$4,$5,$6,$7,$8,'ediel_utilts',$9,$10,$11,$12,$13)`, [normalized, who.company, who.id, who.site, who.point, at(slot), at(slot + quarters), kwh, source, value, stored, `${transaction}|${ordinal}`, quality ?? null])
    await seed(`insert into public.metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference) values($1,$2,$3,$4,$5,$6)`, [link, who.company, value, normalized, source, transaction])
    await seed(`insert into gridex_utilts_binding.metering_application_receipts(company_id,environment,source_message_id,transaction_id,observation_ordinal,contract_hash,value_id,normalized_id,source_link_id,value_hash,normalized_hash)
      select $1,'test',$2,$3,$4,decode($5,'hex'),m.id,n.id,$6,gridex_utilts_binding.application_value_hash_v1(m),gridex_utilts_binding.application_normalized_hash_v1(n)
      from public.metering_values m join public.normalized_metering_values n on n.source_metering_value_id=m.id where m.id=$7`, [who.company, source, transaction, ordinal, contractHash, link, value])
    ids.push(value)
  }
  return { source, transaction, ids, who, contractHash }
}
export const slots = (count: number, extra: Partial<Value> = {}): Value[] => Array.from({ length: count }, (_, slot) => ({ slot, kwh: slot < 95 ? '0.129' : '0.145', ...extra }))
export const covered = async (who: Point, company = who.company) => Number((await one<{ s: string }>(`select coalesce(sum(extract(epoch from upper(r)-lower(r))),0)::text s
  from unnest(gridex_utilts_binding.e66_protected_request_coverage_v1($1,$2,'test',$3::tstzrange)) r`, [company, who.request, RANGE])).s)
export const sync = ({ source, ids, who }: Awaited<ReturnType<typeof answer>>) => service<Row>(`select public.gridex_sync_current_e66_request_v1($1,$2,$3,$4,$5::uuid[],$6::jsonb) r`,
  [who.company, who.request, ACTOR, source, ids, JSON.stringify({ edielMessageId: source, ingestedMeterValueId: ids[0], ingestedMeterValueIds: ids })])
export const request = (who: Point) => one<{ status: string; coverage: Row | null }>(`select status,response_payload->'verifiedCoverage' coverage from public.grid_owner_data_requests where id=$1`, [who.request])

export async function boot() {
  await bootBeforeUpdate()
  await applyForwardMigration(db, '20270120312001_production_request_coverage')
}
export async function bootBeforeUpdate() {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20261229600000_ediel_production_request_coverage')
  await applyForwardMigration(db, '20261229700000_ediel_production_mixed_reply')
  // PM.14 uses the sealed reader since 20270120312004. Its real verifier and
  // actor checks are exercised in ediel-r443-e73-reply.test.ts. Leave receipt reads intact.
  await db.exec(`create table public.fixture_current_effects(source_id uuid, transaction_id text, company_id uuid, evidence jsonb);
    create or replace function gridex_utilts_binding.verify_sealed_e73_v1(p_company uuid,p_environment text,p_source uuid,p_actor uuid,p_transaction text)
    returns jsonb language sql as $f$ select evidence from public.fixture_current_effects
      where (company_id,source_id,transaction_id)=(p_company,p_source,p_transaction) and p_environment='test' and p_actor='${ACTOR}'::uuid $f$;
    create or replace function gridex_utilts_binding.e73_sent_request_range_v1(p_company_id uuid,p_request_id uuid,p_environment text) returns tstzrange language sql as $f$ select '${RANGE}'::tstzrange $f$;
    create or replace function gridex_utilts_binding.e66_sync_sources_match_v1(q public.grid_owner_data_requests,env text,actor uuid,source_id uuid,outbound_id uuid,value_ids uuid[]) returns boolean language sql as $f$ select true $f$;
    create or replace function gridex_utilts_binding.require_execution_actor_v1(p_company_id uuid, p_actor_user_id uuid) returns void language sql as $f$ select $f$;
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql as $f$ select true $f$;
    create or replace function gridex_e66_intake.request_upgrade_state_v1(p_source uuid) returns text language sql as $f$ select 'outside'::text $f$;
    create or replace function gridex_e66_intake.has_retained_e66_primary_v1(j gridex_e66_metering_stage.jobs,ordinal integer,m public.metering_values,n public.normalized_metering_values) returns boolean language sql as $f$ select true $f$`)
  await seed("insert into public.companies(id,name,status,is_active) values ($1,'Gamma','active',true)",[thirdProducer.company])
  await seed("insert into public.customers(id,company_id,customer_number) values ($1,$2,$3)", [thirdProducer.id,thirdProducer.company,thirdProducer.id])
  for (const who of [producer, foreignProducer, thirdProducer]) {
    await seed(`insert into public.customer_sites(id,company_id,customer_id,site_type) values($1,$2,$3,'production')`, [who.site, who.company, who.id])
    await seed(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type,product_direction) values($1,$2,$3,$4,$4,$5,'production','production')`, [who.point, who.company, who.id, who.site, PRODUCTION])
    await seed(`insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,request_scope,status) values($1,$2,$3,$4,$5,'meter_values','sent')`, [who.request, who.company, who.id, who.site, who.point])
  }
}
export const clear = async () => {
  await resetUnderlays()
  await seed('delete from gridex_e66_intake.mixed_e73_request_basis')
  await seed('delete from public.fixture_current_effects')
  for (const table of ['gridex_e66_metering_stage.effects', 'gridex_e66_metering_stage.jobs', 'gridex_e66_intake.completions', 'gridex_e66_intake.matched_request_basis']) await seed(`delete from ${table}`)
  await seed('delete from gridex_utilts_binding.metering_application_receipts'); await seed('delete from gridex_utilts_binding.contracts')
  await seed('delete from public.ediel_ack_transaction_results'); await seed('delete from public.ediel_messages')
  await seed(`update public.metering_points set product_direction='production',measurement_type='production' where id=any($1::uuid[])`, [[producer.point, foreignProducer.point, thirdProducer.point]])
  await seed(`update public.metering_points set product_direction=null,measurement_type='consumption' where id=$1`, [consumer.point])
  await seed(`update public.grid_owner_data_requests set status='sent',request_scope=case when id=$1 then 'billing_underlay' else 'meter_values' end,response_payload='{}'`, [consumer.request])
}
export { consumer }


// The test port supplies the result of the separate, current mixed-IDE review.
// Exercises the actual request-basis digest and matching of every child effect.
export async function mixed(who: Point, values: Value[]) {
  const reply=await answer(who,values,'production')
  await seed('update public.ediel_messages set grid_owner_data_request_id=null where id=$1',[reply.source])
  await seed('update public.metering_values set source_request_id=null where source_ediel_message_id=$1',[reply.source])
  await seed(`insert into public.fixture_current_effects
    select $1::uuid,$2::text,$3::uuid,jsonb_build_object('status','correlated_unattributed','transactionId',$2::text,
      'requestId',$4::uuid,'requestScope','meter_values','sentSourceId',$5::uuid,'requestedFrom',$6::text,'requestedUntil',$7::text,
      'childEffects',jsonb_agg(jsonb_build_object('ordinal',observation_ordinal,'meteringId',value_id,
      'normalizedId',normalized_id,'sourceLinkId',source_link_id) order by observation_ordinal))
    from gridex_utilts_binding.metering_application_receipts where company_id=$3 and source_message_id=$1`,
    [reply.source,reply.transaction,who.company,who.request,uuid(0x72000),at(0),at(96)])
  await seed(`insert into gridex_e66_intake.mixed_e73_request_basis
    (source_id,transaction_id,company_id,environment,actor_id,request_id,sent_source_id,evidence,evidence_sha256)
    select source_id,transaction_id,company_id,'test',$2,(evidence->>'requestId')::uuid,(evidence->>'sentSourceId')::uuid,
      evidence,encode(sha256(convert_to(evidence::text,'UTF8')),'hex') from public.fixture_current_effects where source_id=$1`,[reply.source,ACTOR])
  return reply
}
