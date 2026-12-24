// r4456: R19, F12, G2-ANGERFUNKTION
import { afterAll,afterEach,beforeAll,beforeEach,expect,it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'

let db:PGlite
const main=uid(871), own=uid(872)
beforeAll(async()=>{
 db=await createRegisteredSupplyDatabase()
 await db.exec('set check_function_bodies=on')
 await applyForwardMigration(db,'20270110110000_merge_signed.sql')
 await applyForwardMigration(db,'20270110165000_merged_read_ids.sql')
 await applyForwardMigration(db,'20270110167000_merge_pending_contracts.sql')
 await seed(db,`
   insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
   insert into customers(id,company_id,customer_type,full_name,customer_number,status) values
     ('${main}','${A.company}','private','Testkund','PROV-871','active'),
     ('${own}','${GRIDEX}','private','Egen kund','PROV-872','active')`)
 await db.exec(addProductionConstraints(false))
},300000)
beforeEach(async()=>{await db.exec(`begin;set local request.jwt.claims='{"role":"service_role"}'`)})
afterEach(async()=>{await db.exec('rollback')})
afterAll(async()=>{await db?.close()})
const merge=(to=main,from=A.customer)=>db.query("select gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett')",[A.company,to,[from],A.registrar])
const end=()=>seed(db,`update customer_contracts set status='terminated',ends_at=current_date-20 where id='${A.contract}'`)
async function blocked(){
 expect((await refusal(db,()=>merge()))?.message).toBe('customer_merge_contract_pending')
 expect((await db.query('select merged_into_customer_id from customers where id=$1',[A.customer])).rows)
  .toEqual([{merged_into_customer_id:null}])
}
it.each(['active','signed'])('stoppar %s och tillåter omvänd riktning',async status=>{
 await seed(db,`update customer_contracts set status='${status}',starts_at=case when '${status}'='signed' then current_date+10 else current_date-1 end where id='${A.contract}'`)
 await blocked()
 await merge(A.customer,main)
})
it('nekar båda riktningarna om båda har pågående avtal',async()=>{
 await seed(db,`insert into customer_contracts(company_id,customer_id,status) values ('${A.company}','${main}','active')`)
 await blocked()
 expect((await refusal(db,()=>merge(A.customer,main)))?.message).toBe('customer_merge_contract_pending')
})
it.each([
 "insert into customer_cases(company_id,customer_id,customer_contract_id,title) values ('"+A.company+"','"+A.customer+"','"+A.contract+"','Test')",
 `update customer_contracts set withdrawal_deadline_at=now()+interval '1 day' where id='${A.contract}'`,
 `insert into customer_operation_tasks(company_id,customer_id,metering_point_id,task_type,title) values ('${A.company}','${A.customer}','${A.point}','final_invoice_pending','Test')`,
 `insert into metering_series_watch(company_id,metering_point_id,measurement_day,preliminary_due_at,final_due_date) values ('${A.company}','${A.point}',current_date-20,now(),current_date)`,
 `insert into customer_legal_records(company_id,customer_id,contract_id,kind,occurred_on,legal_basis) values ('${A.company}','${A.customer}','${A.contract}','withdrawal_request',current_date,'Prov')`,
])('förhindrar avslut med kvarvarande arbete %s',async sql=>{
 await end()
 await seed(db,sql)
 await blocked()
})
it('historik kvar på avslutat kort, inga nya avtal där efteråt',async()=>{
 await end()
 for(const peer of [B.customer,own]) expect((await refusal(db,()=>merge(main,peer)))?.message).toBe('customer_merge_source_not_found_for_tenant')
 await merge()
 expect((await db.query('select gridex_merged_read_ids_v1($1,array[$2::uuid]) as ids',[A.company,main])).rows).toEqual([{ids:expect.arrayContaining([main,A.customer])}])
 expect((await db.query('select customer_id from customer_contracts where id=$1',[A.contract])).rows).toEqual([{customer_id:A.customer}])
 expect((await refusal(db,()=>db.query("insert into customer_contracts(company_id,customer_id,status) values ($1,$2,'draft')",[A.company,A.customer])))?.message).toBe('customer_merged_write_conflict')
})
