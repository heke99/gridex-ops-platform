// r4456: NY.12, Z03L-SANDFONSTER
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) },
    ['switching.write','contracts.write'])
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001012305_ediel_customer_record_class_retention.sql','20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await db.exec(`insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    for (const n of [1,2,3]) await tx.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${id(n+20)}','${id(n)}','K-${n}');
      insert into public.customer_sites(id,company_id,customer_id) values ('${id(n+40)}','${id(n)}','${id(n+20)}');
      insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id)
        values ('${id(n+50)}','${id(n)}','${id(n+20)}','${id(n+40)}','735000000000000001','735000000000000001');
      insert into public.customer_contracts(id,company_id,customer_id,customer_site_id,site_id,metering_point_id,status,signed_at,requested_start_mode,requested_start_date)
      values ('${id(n+30)}','${id(n)}','${id(n+20)}','${id(n+40)}','${id(n+40)}','${id(n+50)}','signed',now(),'${n===1?'specific_date':'earliest_possible'}','2026-03-01');
      insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,
        status,request_type,requested_start_date,incoming_supplier_name,lifecycle_blocked,lifecycle_block_source)
      values ('${id(n+60)}','${id(n)}','${id(n+20)}','${id(n+40)}','${id(n+40)}','${id(n+50)}','${id(n+30)}','${id(n+30)}',
      'manual_followup_required','switch','2026-03-01','Test',true,'supplier_switch_send_window_expired');
      insert into public.customer_operation_tasks(company_id,customer_id,site_id,task_type,title,metadata)
      values ('${id(n)}','${id(n+20)}','${id(n+40)}','customer_data_review','Test',
      '{"reason":"supplier_switch_send_window_expired","supplier_switch_request_id":"${id(n+60)}"}');
    `)
    await tx.exec(`insert into public.ediel_messages(company_id,switch_request_id,direction,message_family,message_code)
      values ('${id(3)}','${id(63)}','outbound','PRODAT','Z03')`)
  })
  await applyForwardMigration(db,'20270120540090_switch_start_retry')
},300000)
afterAll(async()=>{await db?.close()})
function save(n:number, confirmed:boolean, company=n) {
  return db.query(`select public.gridex_retry_switch_start_v1('${id(company)}','${id(n+20)}','${id(n+40)}','${id(n+50)}',
    '${id(n+30)}','${id(n+60)}','2026-03-01','2026-03-02','2026-03-02',${confirmed ? "'"+id(n+10)+"'" : 'null'}) as changed`).catch(e=>{throw new Error(e.message+" "+e.where)})
}
it('does not move a chosen date automatically or a prepared Z03 at all',async()=>{
  expect((await save(2,true)).rows).toEqual([{changed:false}])
  for (const [n,c] of [[1,1],[2,1],[3,3]]) expect((await save(n,false,c)).rows).toEqual([{changed:false}])
})
it('records the new customer choice once and moves only the unsent earliest request',async()=>{
  for(const n of [1,2]){
    expect((await save(n,n===1)).rows).toEqual([{changed:true}])
    expect((await save(n,n===1)).rows).toEqual([{changed:false}])
    expect((await db.query(`select c.requested_start_date::text as contract,s.requested_start_date::text as request,t.status,e.payload->>'previous' as old
    from public.supplier_switch_requests s join public.customer_contracts c on s.contract_id=c.id join public.supplier_switch_events e on e.switch_request_id=s.id
    join public.customer_operation_tasks t on t.company_id=s.company_id where s.company_id='${id(n)}' and e.event_type='switch_start_revised'`)).rows)
      .toEqual([{contract:n===1?'2026-03-02':'2026-03-01',request:'2026-03-02',status:'done',old:'2026-03-01'}])
  }
})
