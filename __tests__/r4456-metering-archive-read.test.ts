// r4456: NY.42
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db:PGlite
const id=(n:number)=>'217b0000-0000-4000-8000-'+String(n).padStart(12,'0')
const a=id(1),handler=id(6),owner=id(7),facility='735999000000000001'
const basis='Beslut AR-2027-15'
const login=(user:string)=>db.exec(`reset role; set local request.jwt.claims='{"sub":"${user}","role":"authenticated"}'; set local role authenticated`)
async function scalar(sql:string,args:unknown[]=[]){
  return (await db.query<{v:unknown}>('select '+sql+' v',args)).rows[0].v
}
const list=(company=a)=>scalar('public.gridex_list_metering_archive_v1($1)',[company])
const read=(why:string|null=basis,site=id(31),permission=id(21),from='2027-01-02',to=from)=>
  scalar('public.gridex_read_metering_archive_v1($1,$2,$3,$4,$5,$6)',[a,permission,site,from,to,why])

beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing`)
  for(const file of ['20270120170000_metering_permission_locks','20270120170001_metering_locked_reads',
    '20270120170100_metering_archive_access','20270120170101_metering_archive_read']) await applyForwardMigration(db,file)
  await db.exec('set session_replication_role=replica')
  for(const n of [1,2,3]){
    const c=id(n),customer=id(10+n),permission=id(20+n),site=id(30+n),point=id(40+n),message=id(50+n)
    await db.exec(`
      insert into companies(id,name,status) values('${c}','Test ${n}','active');
      insert into customers(id,company_id,customer_number) values('${customer}','${c}','A${n}');
      insert into metering_points(id,company_id,customer_id,site_id,metering_point_id)
        values('${point}','${c}','${customer}','${id(60+n)}','${facility}');
      insert into metering_permissions(id,company_id,customer_id,status) values('${permission}','${c}','${customer}','ended');
      insert into metering_permission_sites(id,company_id,metering_permission_id,customer_id,metering_point_id,facility_id,status,start_at,end_at)
        values('${site}','${c}','${permission}','${customer}','${point}','${facility}','ended','2026-12-01','2027-03-01');
      insert into gridex_ediel_ack_replay.metering_permission_limits(company_id,permission_id,permission_site_id,facility_id,history_delivered)
        values('${c}','${permission}','${site}','${facility}',false);
      insert into gridex_ediel_ack_replay.metering_permission_data_locks(company_id,permission_id,permission_site_id,facility_id,reason,locked_from)
        values('${c}','${permission}','${site}','${facility}','z15v',now());
      insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
        values('${message}','${c}','production','inbound','UTILTS','E66','23-DGI-E66-S','received');
      insert into customer_data_purge_policies(company_id,category,retention_months,basis,source)
        values('${c}','metering_values_other',36,'end_of_metering_calendar_year','Test');
    `)
    for(const k of [1,2,3]){
      const raw=id(100+10*n+k),normal=id(200+10*n+k),sid=id(300+10*n+k)
      const start=['','2027-01-01T22:45:00Z','2027-01-01T23:00:00Z','2027-01-02T23:00:00Z'][k]
      await db.exec(`
        insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
          values('${raw}','${c}','${customer}','${point}','${message}',now(),'${start}','${start}'::timestamptz+interval '15 min',${n}${k}.345);
        insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,facility_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id)
          values('${normal}','${c}','${customer}','${point}','${facility}','${start}','${start}'::timestamptz+interval '15 min',${n}${k}.345,'ediel_utilts','${message}','${raw}');
        insert into metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id)
          values('${sid}','${c}','${raw}','${normal}','${message}');
        insert into gridex_ediel_ack_replay.metering_value_permission_links(company_id,source_id,metering_value_id,normalized_metering_value_id,permission_id,permission_site_id,facility_id)
          values('${c}','${sid}','${raw}','${normal}','${permission}','${site}','${facility}');
      `)
    }
  }
  for(const user of [owner,handler]){
    await db.exec(`
      insert into auth.users(id,email_confirmed_at) values('${user}',now());
      insert into user_profiles(id,user_status) values('${user}','active');
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values('${a}','${user}','${user===owner?'owner':'member'}','active',true,now());`)
  }
  await db.exec('set session_replication_role=origin; begin')
  await login(owner)
  await scalar('public.gridex_set_metering_archive_access_v1($1,$2,true)',[a,handler])
  await db.exec('commit')
},180_000)
afterAll(async()=>{ await db?.close() })
beforeEach(async()=>{ await db.exec('begin'); await login(handler) })
afterEach(async()=>{ await db.exec('rollback') })

it('lists metadata only, reads one Swedish day and writes one scoped receipt without values',async()=>{
  const listing=await list()
  expect(listing).toMatchObject({companyId:a,items:[{permissionId:id(21),siteId:id(31),facilityId:facility,reason:'z15v'}],nextSiteId:null})
  expect(JSON.stringify(listing)).not.toContain('12.345')
  const result=await read()
  expect(result).toMatchObject({companyId:a,permissionId:id(21),siteId:id(31),earliestErasureDay:'2031-01-01',
    rows:[{kwh:'12.345',direction:'consumption',revisionStatus:'current'}]})
  await db.exec('reset role')
  const receipts=await scalar('(select jsonb_agg(to_jsonb(r)) from gridex_ediel_ack_replay.metering_archive_reads r)')
  expect(receipts).toMatchObject([{company_id:a,actor_user_id:handler,permission_site_id:id(31),permission_id:id(21),
    facility_id:facility,read_basis:basis,first_day:'2027-01-02',last_day:'2027-01-02',value_count:1}])
  expect(JSON.stringify(receipts)).not.toMatch(/kwh|12\.345/i)
})
it.each([null,'','  ','\t','12,345 kWh','12.345','3 KWH'])('denies invalid basis %s',async why=>{
  await expect(read(why)).rejects.toMatchObject({code:'22023'})
})
it.each([2,3])('denies metadata for another company %i',async n=>{
  await expect(list(id(n))).rejects.toMatchObject({code:'42501'})
})
it('refuses another site even with the same facility code',async()=>{
  await expect(read(basis,id(32))).rejects.toMatchObject({code:'42501'})
})
it('refuses an unrelated permission',async()=>{
  await expect(read(basis,id(31),id(22))).rejects.toMatchObject({code:'42501'})
})
it('does not imply archive access from ownership',async()=>{
  await login(owner)
  await expect(read()).rejects.toMatchObject({code:'42501'})
})
it('excludes protected customers even from the list',async()=>{
  await db.exec(`reset role; set local session_replication_role=replica;
    insert into customer_protected_identities(company_id,customer_id) values('${a}','${id(11)}');
    set local session_replication_role=origin; set local role authenticated`)
  expect(await list()).toEqual({companyId:a,items:[],nextSiteId:null})
  await expect(read()).rejects.toMatchObject({code:'42501'})
})
it('refuses a reopened site',async()=>{
  await db.exec('reset role; update gridex_ediel_ack_replay.metering_permission_data_locks set unlocked_at=now(),unlock_reason=\'z15c\'; set local role authenticated')
  expect(await list()).toEqual({companyId:a,items:[],nextSiteId:null})
  await expect(read()).rejects.toMatchObject({code:'42501'})
})
it('uses a passed deadline before a sweep and logs a zero-result read',async()=>{
  await db.exec('reset role; update gridex_ediel_ack_replay.metering_permission_data_locks set unlocked_at=now(),unlock_reason=\'z15c\'; update gridex_ediel_ack_replay.metering_permission_limits set received_data_until=now(); set local role authenticated')
  expect(await read(basis,id(31),id(21),'2027-01-05')).toMatchObject({reason:'time_limit_reached',rows:[],earliestErasureDay:null})
  await db.exec('reset role')
  expect(await scalar('(select value_count from gridex_ediel_ack_replay.metering_archive_reads)')).toBe(0)
})
it('does not return values if logging fails',async()=>{
  await db.exec(`reset role;
    create function pg_temp.refuse_log() returns trigger language plpgsql as $$ begin raise exception 'test_log_failure'; end $$;
    create trigger refuse_log before insert on gridex_ediel_ack_replay.metering_archive_reads for each row execute function pg_temp.refuse_log();
    set local role authenticated`)
  await expect(read()).rejects.toThrow('test_log_failure')
})
it('keeps archive receipts private',async()=>{
  await expect(db.query('select * from gridex_ediel_ack_replay.metering_archive_reads')).rejects.toMatchObject({code:'42501'})
})
it('refuses a reversed date range',async()=>{
  await expect(read(basis,id(31),id(21),'2027-01-03','2027-01-01')).rejects.toMatchObject({code:'22023'})
})
it('prevents a formerly designated actor from reopening a result',async()=>{
  await login(owner)
  await scalar('public.gridex_set_metering_archive_access_v1($1,$2,false)',[a,handler])
  await login(handler)
  await expect(read()).rejects.toMatchObject({code:'42501'})
})
it('omits a value still readable from a supplier source',async()=>{
  await db.exec(`reset role; set local session_replication_role=replica;
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
      values('${id(500)}','${a}','production','inbound','UTILTS','E66','23-DDQ-E66-S','received');
    insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id)
      values('${a}','${id(112)}','${id(212)}','${id(500)}');
    set local session_replication_role=origin; set local role authenticated`)
  expect(await read()).toMatchObject({rows:[]})
})
it('does not expose mismatched customer data or an unrelated facility',async()=>{
  await db.exec(`reset role; set local session_replication_role=replica;
    update normalized_metering_values set customer_id='${id(12)}' where id='${id(212)}';
    update normalized_metering_values set facility_id='735999000000000002' where id='${id(211)}';
    set local session_replication_role=origin; set local role authenticated`)
  expect(await read(basis,id(31),id(21),'2027-01-01','2027-01-02')).toMatchObject({rows:[]})
})
it('blocks service role and unverified session access',async()=>{
  await db.exec('reset role')
  for(const name of ['gridex_list_metering_archive_v1(uuid,uuid)','gridex_read_metering_archive_v1(uuid,uuid,uuid,date,date,text)']) {
    for(const role of ['anon','service_role']) expect(await scalar("has_function_privilege($1::name,$2::text,'execute')",[role,'public.'+name])).toBe(false)
  }
  await db.exec(`set local request.jwt.claims='{"sub":"${handler}","role":"authenticated","session_id":"${id(900)}"}'; set local role authenticated`)
  await expect(read()).rejects.toMatchObject({code:'42501'})
})
