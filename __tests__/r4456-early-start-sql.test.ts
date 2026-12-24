// r4456: NY.12
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
let db: PGlite
const id = (n: number) => '94940000-0000-4000-8000-'+String(n).padStart(12,'0')
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db,'20270120499001_early_start_request')
  await db.exec(`set session_replication_role=replica;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    insert into auth.users(id,email,email_confirmed_at) values ('${id(60)}','test@example.test',now());
    insert into public.user_profiles(id,email,full_name,user_status) values ('${id(60)}','test@example.test','Prov','active');
    insert into public.companies(id,name,status,is_active) values ('${id(5)}','Prov','active',true);
    insert into public.company_memberships(company_id,user_id,accepted_at,status,is_active) values ('${id(5)}','${id(60)}',now(),'active',true);
    insert into public.permissions(key,name,is_active) values ('contracts.write','Avtal',true),('customers.read','Kund',true) on conflict do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${id(60)}','${id(5)}',id,key,'allow','active',true from public.permissions where key in ('contracts.write','customers.read');`)
  for (const n of [1,2,3,4,5,6,7]) {
    await db.exec(`insert into public.customers(id,company_id,customer_type) values ('${id(n+10)}','${id(n)}','${n===4?'business':'private'}');
      insert into public.customer_contracts(id,company_id,customer_id,is_distance_agreement,requested_start_date,signed_at,status,signature_snapshot)
      values ('${id(n+20)}','${id(n)}','${id(n+10)}',${n!==7},current_date+1,${n===7?'null':'now()'},'${n===7?'pending_signature':'signed'}',
      jsonb_build_object('schema','gridex_website_contract_signature_v2','application_id','${id(n+30)}','company_id','${id(n)}','customer_id','${id(n+10)}','contract_id','${id(n+20)}',
        'early_start_request',jsonb_build_object('requested',${n!==5},'version',1)));
      insert into public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,recipient_email,expires_at,used_at)
      values ('${id(n+40)}','${id(n)}','${id(n+10)}','${id(n+20)}',repeat('${n}',64),'test@example.test',now()+interval '1 day',${n===7?'null':'now()'});`)
  }
  await db.exec(`insert into gridex_ediel_readiness.waiting_new_business
    (company_id,customer_id,customer_contract_id,action,channel,reason_code,reason_text,request_key,contract_fingerprint)
    values ('${id(7)}','${id(17)}','${id(27)}','contract_sign','online_link','test','test','${id(47)}','test');
    set session_replication_role=origin;set role service_role`)
},300000)
afterAll(async()=>{ await db?.close() })
async function save(n:number,source='signing',version=1,company=n,ref=id(n+(source==='signing'?40:30))) {
  return (await db.query<{ok:boolean}>(`select public.gridex_record_early_start_v1($1,$2,$3,$4,$5,$6,null,null) ok`,
    [id(company),id(n+10),id(n+20),source,version,ref])).rows[0].ok
}
it('nekar fel version, bevis, bolag, ombud, saknat val och företag',async()=>{
  for (const attempt of [()=>save(1,'signing',2),()=>save(1,'signing',1,2),()=>save(1,'signing',1,1,id(42)),
    ()=>save(1,'operator'),()=>save(5,'website'),()=>save(4)]) expect(await attempt()).toBe(false)
})
it('en orubblig begäran för var och en av två uppdragsgivare och Gridex',async()=>{
  for (const n of [1,2,3]) {
    expect(await save(n,n===2?'website':'signing')).toBe(true)
    expect(await save(n,'website')).toBe(false)
    const result = await db.query<{ids:string[]}>('select public.gridex_early_start_contracts_v1($1,$2) ids',[id(n),[id(21),id(22),id(23)]])
    expect(result.rows).toEqual([{ids:[id(n+20)]}])
  }
  await expect(db.exec('delete from gridex_contract_notice_receipts.early_start_requests')).rejects.toThrow(/permission denied/)
  await db.exec('reset role')
  await expect(db.exec("update gridex_contract_notice_receipts.early_start_requests set version=2")).rejects.toThrow(/early_start_immutable/)
  await expect(db.exec('delete from gridex_contract_notice_receipts.early_start_requests')).rejects.toThrow(/early_start_immutable/)
  const { rows } = await db.query(`select version,source,customer_id,requested_by,body=(select body from gridex_contract_notice_receipts.early_start_texts where version=1) exact
    from gridex_contract_notice_receipts.early_start_requests order by company_id`)
  expect(rows).toEqual([1,2,3].map(n=>({version:1,source:n===2?'website':'signing',customer_id:id(n+10),requested_by:id(n+10),exact:true})))
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role)
    await expect(save(1)).rejects.toThrow(/permission denied/)
    await expect(db.query('select public.gridex_early_start_contracts_v1($1,$2)',[id(1),[id(21)]])).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
  }
})
it('handläggaren behöver behörighet i rätt bolag, hänvisning och giltigt datum', async()=>{
  await db.exec('reset role')
  expect((await db.query(`select public.gridex_actor_has_company_permission('${id(60)}','${id(5)}','contracts.write') canwrite,
    public.gridex_actor_has_company_permission('${id(60)}','${id(5)}','customers.read') canread,
    gridex_protected_customers.is_protected_v1('${id(5)}','${id(15)}') restricted`)).rows).toEqual([{canread:true,canwrite:true,restricted:false}])
  await db.exec('set role service_role')
  const record=async(n:number,reference:string,days:number)=>(await db.query<{ok:boolean}>(
    "select public.gridex_record_early_start_v1($1,$2,$3,'operator',1,$4,$5,(now() at time zone 'Europe/Stockholm')::date + $6::int) ok",
    [id(n),id(n+10),id(n+20),reference,id(60),days])).rows[0].ok
  expect(await record(6,'annat bolag',0)).toBe(false)
  expect(await record(5,' ',0)).toBe(false)
  expect(await record(5,'underlag',1)).toBe(false)
  expect(await record(5,'underlag',-1)).toBe(true)
  expect(await record(5,'nytt',0)).toBe(false)
  await db.exec('reset role')
  expect((await db.query("select reference, recorded_by from gridex_contract_notice_receipts.early_start_requests where source='operator'")).rows)
    .toEqual([{reference:'underlag',recorded_by:id(60)}])
})

it('tidsstämplar ett godkännande som väntar och bevarar texten när en ny version publiceras',async()=>{
  await db.exec('set role service_role')
  expect(await save(7)).toBe(true)
  await db.exec('reset role')
  await db.exec("insert into gridex_contract_notice_receipts.early_start_texts values (2,'Ny provtext')")
  await expect(db.exec("update gridex_contract_notice_receipts.early_start_texts set body='ändrad'")).rejects.toThrow(/early_start_immutable/)
  const { rows }=await db.query(`select r.version,r.body=t.body as exact,r.requested_at=w.requested_at as date_matches
    from gridex_contract_notice_receipts.early_start_requests r join gridex_contract_notice_receipts.early_start_texts t using(version)
    join gridex_ediel_readiness.waiting_new_business w on w.company_id=r.company_id and w.customer_contract_id=r.contract_id`)
  expect(rows).toEqual([{version:1,exact:true,date_matches:true}])
  await db.exec('set role service_role')
  expect((await db.query('select public.gridex_early_start_text_v1() as offer')).rows).toEqual([{offer:{version:2,text:'Ny provtext'}}])
  expect(await save(6,'signing',1)).toBe(false)
  expect(await save(6,'website',1)).toBe(true)
})
