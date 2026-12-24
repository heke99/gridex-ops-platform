// r4456: NY.42. Synthetic companies and accepted transaction scopes. No transport.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n:number) => `d2170000-0000-4000-8000-${String(n).padStart(12,'0')}`
const point = '735999000000000001', product = '8716867000030'
let db: PGlite
async function scalar(sql:string,args:unknown[]=[]){
  return (await db.query<{v:unknown}>(`select ${sql} v`,args)).rows[0].v
}
const refresh = (n=1) => scalar('public.gridex_refresh_metering_permission_locks_v1($1)',[id(n)])
const raw = 'metering_values_readable_v1', normal = 'normalized_metering_values_readable_v1', original = 'meter_reading_values_readable_v1'
async function visible(n=1) {
  await db.exec('set local role service_role')
  try {
    const page = async (view:string) => (await db.query(`select id from public.${view}
      where company_id=$1 order by read_at desc,id asc`,[id(n)])).rows
    expect(await page('metering_values_list_readable_v1')).toEqual(await page(raw))
    return await scalar(`jsonb_build_array(${[raw,normal,original].map(view=>`(select count(*) from public.${view} where company_id=$1)`).join(',')})`,[id(n)])
  } finally { await db.exec('reset role') }
}
const projection = (n:number) => JSON.stringify({version:2,transactions:[{transactionId:'T',seriesId:id(100+n),scopes:[{
  permission:{id:id(20+n)},site:{id:id(30+n),facility_id:point},grant:{id:id(60+n)},assignment:{id:id(40+n)}
}]}]})
beforeAll(async()=>{
  db = await createFullCanonicalDatabase()
  await db.exec('alter role service_role bypassrls; grant select on public.metering_values to service_role; set session_replication_role=replica')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  for(const n of [1,2,3]){
    const c=id(n), customer=id(10+n), p=id(20+n), s=id(30+n), a=id(40+n), l=id(50+n), g=id(60+n), m=id(70+n), v=id(80+n), z=id(90+n), series=id(100+n)
    await db.exec(`
      insert into companies(id,name,status) values('${c}','Test ${n}','active');
      insert into customers(id,company_id,customer_number) values('${customer}','${c}','C${n}');
      insert into metering_permissions(id,company_id,customer_id,status,data_erase_at)
       values('${p}','${c}','${customer}','active',now()+interval '60 days');
      insert into metering_permission_sites(id,company_id,metering_permission_id,customer_id,facility_id,status,start_at,end_at,metadata)
       values('${s}','${c}','${p}','${customer}','${point}','approved',now()-interval '30 days',now()+interval '30 days','{"mode":"S17","product":"${product}"}');
      insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
       values('${a}','${c}','${id(4)}',gen_random_uuid(),gen_random_uuid(),'${customer}',gen_random_uuid(),'test','V','analys',array['${point}'],array['${product}'],array['quantity'],'2020-01-01','2020-01-01','active',1);
      insert into ediel_assignment_permission_links(id,company_id,assignment_id,permission_id) values('${l}','${c}','${a}','${p}');
      insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
       values('${g}','${c}','${id(4)}','${a}','${l}',array['${point}'],array['${product}'],array['quantity'],'analys','2020-01-01','2020-01-01','active');
      insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
       values('${m}','${c}','test','inbound','UTILTS','E66','23-DGI-E66-T','received');
      insert into meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id,dedupe_key,source_transaction_reference,product_id,period_start,period_end)
       values('${series}','${c}','${m}','${point}','S${n}','T','${product}',now()-interval '15 minutes',now());
      insert into meter_reading_values(company_id,series_id,quantity) values('${c}','${series}',12.345);
      insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
       values('${v}','${c}','${customer}','${id(n+110)}','${m}',now(),now()-interval '15 minutes',now(),12.345);
      insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,facility_id)
       values('${z}','${c}','${customer}','${id(n+110)}',now()-interval '15 minutes',now(),12.345,'ediel_utilts','${m}','${v}','${point}');
      insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
       values('${c}','${v}','${z}','${m}','T');
      insert into gridex_ediel_ack_replay.positive_service_scope_receipts(company_id,environment,source_message_id,actor_user_id,ack_raw_hash,projection)
       values('${c}','test','${m}','${id(5)}',repeat('a',64),'${projection(n)}');
    `)
  }
  await db.exec(`insert into metering_points(id,company_id,customer_id,metering_point_id,site_id,customer_site_id)
     select metering_point_id,company_id,customer_id,'${point}',customer_id,customer_id from metering_values; set session_replication_role=origin`)
  await db.exec(readFileSync('supabase/migrations/20270120170000_metering_permission_locks.sql','utf8'))
  await db.exec(readFileSync('supabase/migrations/20270120170001_metering_locked_reads.sql','utf8'))
  await db.exec(readFileSync('supabase/migrations/20270120170003_metering_list_indexes.sql','utf8'))
  await db.exec(readFileSync('supabase/migrations/20270120180003_metering_list_permissions.sql','utf8'))
},180_000)
afterAll(async()=>{ await db?.close() })
// Run the actual lock triggers on synthetic graph changes, without invoking transport.
beforeEach(async()=>{
  await db.exec('begin')
  const rows = await db.query<{cmd:string}>(`select format('alter table %s enable always trigger %I',tgrelid::regclass,tgname) cmd
    from pg_trigger where tgfoid='gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1()'::regprocedure`)
  for(const r of rows.rows) await db.exec(r.cmd)
  await db.exec('set local session_replication_role=replica')
})
afterEach(async()=>{ await db.exec('rollback') })
it('backfills 3 tenants and seals only the revoked one, without changing readings',async()=>{
  for(const n of [1,2,3]) expect(await visible(n)).toEqual([1,1,1])
  await db.exec(`update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}'`)
  expect(await visible()).toEqual([0,0,0])
  for(const n of [2,3]) expect(await visible(n)).toEqual([1,1,1])
  expect(await scalar('(select quantity_kwh::text from metering_values where id=$1)',[id(81)])).toMatch(/^12.345/)
  expect(await scalar('(select kwh::float from metering_point_monthly_consumption where company_id=$1)',[id(1)])).toBe(0)
  expect(await refresh()).toEqual({companyId:id(1),changed:0})
})
it.each(['B79','B80'])('stops at verified %s before an outbound termination',async reason=>{
  await db.exec(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_termination_reason,permission_termination_at)
   values('${id(1)}','${id(41)}','service_contract','Test',repeat('a',64),'1','2020-01-01','verified','${id(5)}',now(),1,'${reason}',now())`)
  expect(await visible()).toEqual([0,0,0])
})
it('applies Z15V on receipt even for a future end and follows a permitted Z15C',async()=>{
  await db.exec(`update metering_permission_sites set permission_end_at=now()+interval '1 day' where id='${id(31)}'`)
  expect(await visible()).toEqual([0,0,0])
  await db.exec(`update metering_permission_sites set permission_end_at=null where id='${id(31)}'`)
  expect(await visible()).toEqual([1,1,1])
  expect(await scalar('(select kwh::float from metering_point_monthly_consumption where company_id=$1)',[id(1)])).toBe(12.345)
  expect(await scalar('(select unlock_reason from gridex_ediel_ack_replay.metering_permission_data_locks where company_id=$1)',[id(1)])).toBe('z15c')
})
it('continues reading a supplier copy without opening DGI originals',async()=>{
  await db.exec(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
    values('${id(125)}','${id(1)}','test','inbound','UTILTS','E66','23-DDQ-E66-S','received');
    insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
    values('${id(1)}','${id(81)}','${id(91)}','${id(125)}','DDQ');
    update ediel_service_assignments set status='ended' where id='${id(41)}'`)
  expect(await visible()).toEqual([1,1,0])
})
it('denies access before the daily refresh and journals expiry once without quantities',async()=>{
  await db.exec(`update metering_permissions set data_erase_at=statement_timestamp()+interval '200 ms' where id='${id(21)}'`)
  await new Promise(resolve=>setTimeout(resolve,250))
  expect(await visible()).toEqual([0,0,0])
  expect(await refresh()).toEqual({companyId:id(1),changed:1})
  expect(await refresh()).toEqual({companyId:id(1),changed:0})
  const log = await scalar('(select to_jsonb(l) from gridex_ediel_ack_replay.metering_permission_data_locks l where company_id=$1)',[id(1)])
  expect(log).toMatchObject({reason:'time_limit_reached'})
  expect(JSON.stringify(log)).not.toContain('12.345')
})
it('cannot restore access after own withdrawal by removing the network end',async()=>{
  await db.exec(`update metering_permission_sites set permission_end_at=now() where id='${id(31)}';
    update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}';
    update metering_permission_sites set permission_end_at=null where id='${id(31)}'`)
  expect(await visible()).toEqual([0,0,0])
})
it('distinguishes delivered history from an ended permission',async()=>{
  await db.exec(`update ediel_service_assignments set mode='VH' where id='${id(41)}';
    update metering_permission_sites set status='ended',metadata=metadata||'{"mode":"S18"}',
    end_at=now()-interval '1 day',permission_end_at=now() where id='${id(31)}';
    update metering_permissions set status='ended' where id='${id(21)}';
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status)
      values('${id(122)}','${id(1)}','test','inbound','PRODAT','Z15','received');
    insert into gridex_received_sources.permission_transitions(source_message_id,company_id,permission_id,payload_hash,previous_state,previous_sites,resulting_state,actor_user_id,qualified_expected_message_code)
      values('${id(122)}','${id(1)}','${id(21)}',repeat('a',64),'{}','[]',
      '{"market_state_version":2,"metadata":{"z15":{"objects":[{"point":"${point}","reason":"S18","endReason":"B77"}]}}}','${id(5)}','Z15')`)
  expect(await visible()).toEqual([1,1,1])
  await db.exec(`update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}'`)
  expect(await visible()).toEqual([0,0,0])
})
it('does not use an unrelated active grant for the same site',async()=>{
  await db.exec(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
    select '${id(130)}',company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status
    from ediel_data_access_grants where id='${id(61)}';
    update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}'`)
  expect(await visible()).toEqual([0,0,0])
  expect(await scalar('(select kwh::float from metering_point_monthly_consumption where company_id=$1)',[id(1)])).toBe(0)
})
it('captures a second accepted grant at receipt and respects its scope',async()=>{
  await db.exec(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
    select '${id(130)}',company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status
    from ediel_data_access_grants where id='${id(61)}';
    insert into gridex_ediel_ack_replay.positive_service_scope_receipts(company_id,environment,source_message_id,actor_user_id,ack_raw_hash,projection)
     values('${id(1)}','test','${id(71)}','${id(5)}',repeat('c',64),'${projection(1).replace(id(61),id(130))}');
    update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}'`)
  expect(await visible()).toEqual([1,1,1])
})

it('keeps the ordered projection behind the barrier and grants only the service reader access',async()=>{
  for (const role of ['anon','authenticated','service_role']) {
    expect(await scalar("has_table_privilege($1,'public.metering_values_list_readable_v1','select')",[role])).toBe(role==='service_role')
  }
  expect(await scalar(`(select reloptions @> array['security_barrier=true','security_invoker=true']
    from pg_class where oid='public.metering_values_list_readable_v1'::regclass)`)).toBe(true)
})
