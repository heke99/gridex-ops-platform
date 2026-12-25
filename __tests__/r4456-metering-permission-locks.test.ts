// r4456: NY.42. Synthetic companies and accepted transaction scopes. No transport.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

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
async function seed(db:PGlite) {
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
}
const locks = '20270120170000_metering_permission_locks'
it('backfills historical values for three companies on the pre-lock capture',async()=>{
  const prior = await createFullCanonicalDatabase('e07ce03c2da16ace038cc3427c85fa6091eceaa6')
  try {
    await seed(prior)
    expect((await prior.query("select to_regclass('gridex_ediel_ack_replay.metering_value_permission_links') r")).rows).toEqual([{r:null}])
    await prior.exec(readFileSync(`supabase/migrations/${locks}.sql`,'utf8'))
    const links = await prior.query(`select company_id,permission_id,grant_id,series_id,metering_value_id,normalized_metering_value_id
      from gridex_ediel_ack_replay.metering_value_permission_links order by company_id`)
    expect(links.rows).toEqual([1,2,3].map(n=>({company_id:id(n),permission_id:id(20+n),grant_id:id(60+n),
      series_id:id(100+n),metering_value_id:id(80+n),normalized_metering_value_id:id(90+n)})))
  } finally { await prior.close() }
},180_000)

beforeAll(async()=>{
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120170000_metering_permission_locks')
  await applyForwardMigration(db, '20270120170001_metering_locked_reads')
  await applyForwardMigration(db, '20270120170003_metering_list_indexes')
  await applyForwardMigration(db, '20270120180003_metering_list_permissions')
  await applyForwardMigration(db, '20270120575001_metering_list_common_rule')
  // Start with a complete grant graph, then let the live receipt trigger bind the values.
  await db.exec('alter table gridex_ediel_ack_replay.positive_service_scope_receipts enable always trigger permission_access')
  await seed(db)
  for(const n of [1,2,3]) await refresh(n)
  // The capture already contains the triggers. Exercise them on arrival of the fixtures.
  const rows = await db.query<{cmd:string}>(`select format('alter table %s enable always trigger %I',tgrelid::regclass,tgname) cmd
    from pg_trigger where tgfoid='gridex_ediel_ack_replay.refresh_permission_lock_trigger_v1()'::regprocedure`)
  for(const r of rows.rows) await db.exec(r.cmd)
},180_000)
afterAll(async()=>{ await db?.close() })
// Run the actual lock triggers on synthetic graph changes, without invoking transport.
beforeEach(async()=>{
  await db.exec('begin')
  await db.exec('set local session_replication_role=replica')
})
afterEach(async()=>{ await db.exec('rollback') })
it('on the current capture seals only the revoked tenant, without changing readings',async()=>{
  for(const n of [1,2,3]) expect(await visible(n)).toEqual([1,1,1])
  await db.exec(`update ediel_data_access_grants set status='revoked',revoked_at=now() where id='${id(61)}'`)
  expect(await visible()).toEqual([0,0,0])
  for(const n of [2,3]) expect(await visible(n)).toEqual([1,1,1])
  expect(await scalar('(select quantity_kwh::text from metering_values where id=$1)',[id(81)])).toMatch(/^12.345/)
  expect(await scalar('(select kwh::float from metering_point_monthly_consumption where company_id=$1)',[id(1)])).toBe(0)
  expect(await refresh()).toEqual({companyId:id(1),changed:0})
})
it.each([1,2,3])('closes all views immediately when company %i cancels the permission with an active grant',async n=>{
  expect(await visible(n)).toEqual([1,1,1])
  await db.query("update metering_permissions set status='cancelled' where company_id=$1 and id=$2",[id(n),id(20+n)])
  for(const other of [1,2,3]) expect(await visible(other)).toEqual(other===n?[0,0,0]:[1,1,1])
  expect(await scalar('(select status from ediel_data_access_grants where id=$1)',[id(60+n)])).toBe('active')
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
it('requires a delivery receipt in addition to the B77 transition since 20270120180000',async()=>{
  await db.exec(`update ediel_service_assignments set mode='VH' where id='${id(41)}';
    update metering_permission_sites set status='ended',metadata=metadata||'{"mode":"S18"}',
    end_at=now()-interval '1 day',permission_end_at=now() where id='${id(31)}';
    update metering_permissions set status='ended' where id='${id(21)}';
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status)
      values('${id(122)}','${id(1)}','test','inbound','PRODAT','Z15','received');
    insert into gridex_received_sources.permission_transitions(source_message_id,company_id,permission_id,payload_hash,previous_state,previous_sites,resulting_state,actor_user_id,qualified_expected_message_code)
      values('${id(122)}','${id(1)}','${id(21)}',repeat('a',64),'{}','[]',
      '{"market_state_version":2,"metadata":{"z15":{"objects":[{"point":"${point}","reason":"S18","endReason":"B77"}]}}}','${id(5)}','Z15')`)
  expect(await visible()).toEqual([0,0,0])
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

// r4456: NY.46, NY.42. Simulate the storage rows and receipt in separate
// statements in the same transaction. The production lock and source triggers
// run between statements, including before the receipt resolves the scope.
async function periodReading(n: number, ref: number, supplier = false) {
  const company = id(n), customer = id(n+10), meter = id(n+110)
  const message = id(ref), series = id(ref+1), value = id(ref+2), normalized = id(ref+3), source = id(ref+4)
  const app = supplier ? '23-DDQ-E66-S' : '23-DGI-E66-T'
  const start = supplier ? '2024-12-01T11:00Z' : '2024-12-01T10:00Z'
  const end = supplier ? '2024-12-01T11:15Z' : '2024-12-01T10:15Z'
  const quantity = supplier ? 3 : 7
  await db.exec(`
    insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,application_reference,status)
      values('${message}','${company}','test','inbound','UTILTS','E66','${app}','received');
    insert into meter_reading_series(id,company_id,source_ediel_message_id,external_metering_point_id,dedupe_key,source_transaction_reference,product_id,period_start,period_end)
      values('${series}','${company}','${message}','${point}','S${ref}','T','${product}','${start}','${end}');
    insert into meter_reading_values(company_id,series_id,quantity,reading_at)
      values('${company}','${series}',${quantity},'${start}');
    insert into metering_values(id,company_id,customer_id,metering_point_id,source_message_id,read_at,period_start,period_end,quantity_kwh)
      values('${value}','${company}','${customer}','${meter}','${message}','${end}','${start}','${end}',${quantity});
    insert into normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,facility_id)
      values('${normalized}','${company}','${customer}','${meter}','${start}','${end}',${quantity},'ediel_utilts','${message}','${value}','${point}');
  `)
  const linkSource = () => db.exec(`insert into metering_value_sources(id,company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
    values('${source}','${company}','${value}','${normalized}','${message}','T')`)
  const receipt = () => db.exec(`insert into gridex_ediel_ack_replay.positive_service_scope_receipts(company_id,environment,source_message_id,actor_user_id,ack_raw_hash,projection)
    values('${company}','test','${message}','${id(5)}',repeat('b',64),'${projection(n).replace(id(100+n),series)}')`)
  return { linkSource, receipt, source, value, normalized, series }
}

async function monthly(n: number, kwh: number) {
  for (const table of ['public.metering_point_monthly_consumption','gridex_ediel_ack_replay.readable_months_v1']) {
    expect(await scalar(`(select jsonb_build_array(kwh,value_count) from ${table}
      where company_id=$1 and metering_point_id=$2 and month='2024-12-01')`,[id(n),id(n+110)])).toEqual([kwh,1])
  }
}

it.each([false,true])('NY.46 keeps Sunday sealed from arrival after Wednesday closure (Monday revocation: %s)', async revoked => {
  await db.exec(`update metering_permission_sites set start_at='2024-11-01' where id in ('${id(31)}','${id(32)}')`)
  if (revoked) await db.exec(`update ediel_data_access_grants set status='revoked',revoked_at='2024-12-02T09:00+01' where id='${id(61)}'`)
  await db.exec(`update metering_permission_sites set status='ended',end_at='2024-12-04T00:00+01',
    permission_end_at='2024-12-04T00:00+01' where id='${id(31)}';
    update metering_permissions set status='ended' where id='${id(21)}'`)
  // A also buys electricity on its own account. B has an active DGI on
  // the same facility and C receives an independent supplier series.
  const own = await periodReading(1, 210, true)
  await own.linkSource()
  const other = await periodReading(3, 230, true)
  await other.linkSource()
  const b = await periodReading(2, 240)
  await b.linkSource()
  await b.receipt()
  for (const n of [1,2,3]) await scalar("public.gridex_rebuild_metering_monthly_consumption($1,'2024-12-01','2024-12-01')",[id(n)])
  const check = async () => {
    await db.exec('set local role service_role')
    try {
      expect(await scalar(`jsonb_build_array(
        (select id from public.metering_values_readable_v1 where company_id=$1),
        (select id from public.normalized_metering_values_readable_v1 where company_id=$1),
        (select series_id from public.meter_reading_values_readable_v1 where company_id=$1))`, [id(1)]))
        .toEqual([own.value,own.normalized,own.series])
    } finally { await db.exec('reset role') }
    await monthly(1,3)
    expect(await visible(2)).toEqual([2,2,2])
    await monthly(2,7)
    expect(await visible(3)).toEqual([2,2,2])
    await monthly(3,3)
  }
  await check()
  const late = await periodReading(1, 250)
  await check()
  await late.linkSource()
  await check()
  await late.receipt()
  await check()
  expect(await scalar(`(select jsonb_build_array(l.permission_id,l.permission_site_id,l.grant_id,l.series_id,l.normalized_metering_value_id,v.quantity_kwh)
    from gridex_ediel_ack_replay.metering_value_permission_links l
    join metering_values v on v.company_id=l.company_id and v.id=l.metering_value_id
    where l.company_id=$1 and l.source_id=$2 and l.metering_value_id=$3 and l.permission_id is not null)`,
  [id(1),late.source,late.value])).toEqual([id(21),id(31),id(61),late.series,late.normalized,7])
  await scalar("public.gridex_rebuild_metering_monthly_consumption($1,'2024-12-01','2024-12-01')",[id(1)])
  await check()
})

it('keeps the ordered projection behind the barrier and grants only the service reader access',async()=>{
  for (const role of ['anon','authenticated','service_role']) {
    expect(await scalar("has_table_privilege($1,'public.metering_values_list_readable_v1','select')",[role])).toBe(role==='service_role')
  }
  expect(await scalar(`(select reloptions @> array['security_barrier=true','security_invoker=true']
    from pg_class where oid='public.metering_values_list_readable_v1'::regclass)`)).toBe(true)
})

it.each([1,2,3])('follows a live change of the common read rule for company %i without changing grants', async n => {
  const user = id(200+n)
  await db.exec(`insert into auth.users(id,email_confirmed_at) values('${user}',now());
    insert into user_profiles(id,user_status) values('${user}','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values('${id(n)}','${user}','owner','active',true,now());
    set local row_security=on; set local request.jwt.claims='{"sub":"${user}","role":"authenticated"}'`)
  async function scope(denied: boolean) {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`set local role ${role}`)
      const read = (view: string) => db.query(`select company_id,id from public.${view} order by company_id,id`)
      async function forbidden(view: string) {
        await db.exec('savepoint denied')
        await expect(read(view)).rejects.toMatchObject({code: '42501'})
        await db.exec('rollback to savepoint denied; release savepoint denied')
      }
      if (role !== 'service_role') await forbidden('metering_values_list_readable_v1')
      if (role === 'anon') await forbidden(raw)
      else {
        const expected = [1,2,3].filter(i => (role === 'service_role' || i === n) && (!denied || i !== n))
          .map(i => ({company_id: id(i), id: id(80+i)}))
        expect((await read(raw)).rows).toEqual(expected)
        if (role === 'service_role') expect((await read('metering_values_list_readable_v1')).rows).toEqual(expected)
      }
      await db.exec('reset role')
    }
  }
  await scope(false)
  // Narrow the decision inside this test transaction, with every underlying row unchanged.
  await db.exec(`create or replace function gridex_ediel_ack_replay.metering_value_readable_v1(c uuid,v uuid,kind text)
    returns boolean language sql stable security definer set search_path to pg_catalog as $$
     select c <> '${id(n)}'::uuid
    $$`)
  await scope(true)
})

it('only treats a reading as unlinked when no direct or attached source or permission remains', async () => {
  for (const n of [1,2,3]) {
    const c = id(n)
    await db.query('update metering_permissions set status=$1 where company_id=$2', ['cancelled', c])
    await db.query('update metering_values set source_message_id=null where company_id=$1', [c])
    expect(await visible(n)).toEqual([0,0,0]) // Attached DGI source still restricts the reading.
    await db.query('delete from metering_value_sources where company_id=$1', [c])
    await db.query('update metering_values set permission_id=$1 where company_id=$2', [id(20+n), c])
    expect(await visible(n)).toEqual([0,0,0])
    await db.query('update metering_values set permission_id=null,source_ediel_message_id=$1 where company_id=$2', [id(70+n), c])
    expect(await visible(n)).toEqual([0,0,0])
    await db.query('update metering_values set source_ediel_message_id=null where company_id=$1', [c])
    expect(await visible(n)).toEqual([1,0,0])
    expect(await scalar("gridex_ediel_ack_replay.metering_value_readable_v1($1,$2,'metering_values')",[c,id(500+n)])).toBe(false)
  }
})
