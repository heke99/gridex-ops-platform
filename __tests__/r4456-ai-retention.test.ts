// r4456: NY.32
import type { PGlite } from '@electric-sql/pglite'
import { afterAll,beforeAll,afterEach,beforeEach,it,expect } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { CLIENT_A as A,CLIENT_B as B,GRIDEX,REGISTRAR,seed,uid } from './helpers/newBusinessGateDatabase'
let db:PGlite
beforeAll(async()=>{
 db=await createFullCanonicalDatabase()
 await db.exec('set check_function_bodies=on')
 await applyForwardMigration(db,'20270110173000_ai_retention.sql')
},240000)
afterAll(async()=>{await db?.close()})
beforeEach(async()=>{
 await db.exec('begin')
 await seed(db,`
 insert into auth.users(id) values ('${REGISTRAR}');
 insert into companies(id,name,status,is_active) values ('${A}','A','active',true),('${B}','B','active',true),('${GRIDEX}','Egen','active',true);
 insert into customers(id,company_id,customer_type,full_name,customer_number,status)
 values ('${uid(40)}','${A}','private','Testkund','PROV-40','active')`)
})
afterEach(async()=>{await db.exec('rollback')})
async function list(n:number,co=A,days=0,kind='AI') {
 const id=uid(n),ref=uid(n+100),row=uid(n+200),day="(now() at time zone 'Europe/Stockholm')::date + "+days
 await seed(db,`
 insert into ediel_messages(id,company_id,direction,message_family,message_code,raw_payload)
 values ('${ref}','${co}','inbound','AI_LIST','${kind}','test');
 insert into gridex_ai_processing.decisions(id,company_id,list_type,purpose,revision,gdpr_basis,retention_days,valid_from,
 source_reference,source_sha256,decision_owner_registry_id,decision_owner_registry_version)
 values ('${ref}','${co}','${kind}','ediel_list_reconciliation',${n},'test',1,now()-interval '10 days',
 'test',encode(sha256(convert_to('${id}','UTF8')),'hex'),'${ref}','1');
 insert into gridex_ai_purpose_sources.artifacts(id,company_id,environment,claims,claims_hash,source_bytes,source_hash,source_reference,source_version,submitted_by)
 values ('${id}','${co}','test',jsonb_build_object('retentionUntil',${day},'listType','${kind}','purpose','ediel_list_reconciliation'),encode(sha256(convert_to('${id}','UTF8')),'hex'),'x',repeat('b',64),'test','1','${REGISTRAR}');
 insert into gridex_ai_purpose_sources.origins(artifact_id,review_id,decision_id,company_id) values ('${id}','${ref}','${ref}','${co}');
 insert into gridex_ai_processing.reconciliation_receipts(source_message_id,company_id,source_payload_hash,import_id,processing_decision_id,actor_user_id,header_basis,result)
 values ('${ref}','${co}',encode(sha256(convert_to('test','UTF8')),'hex'),'${id}','${ref}','${REGISTRAR}','{}','{"rowCount":1}');
 insert into ai_list_imports(id,company_id,list_type,filename,status,row_count,raw_payload,retention_until,processing_decision_id,source_ediel_message_id)
 values ('${id}','${co}','${kind}','test','matched',1,'test',${day},'${ref}','${ref}');
 insert into ai_list_import_rows(id,company_id,import_id,row_number,raw_columns,metering_point_external_id,matched_customer_id)
 values ('${row}','${co}','${id}',1,'{"value":"test"}','test',${co===A?"'"+uid(40)+"'":'null'})`)
 return id
}
async function run(dry=false){
 return (await db.query('select gridex_ai_retention_v1($1,$2) result',[A,dry])).rows[0]
}
const raw=async()=> (await db.query('select id from ai_list_imports where raw_payload is not null order by id')).rows
it('gallrar bara färdig AI på beslutad svensk dag och bara en gång',async()=>{
 const id=await list(50)
 for(const [i,c] of [[51,B],[52,GRIDEX]] as const) await list(i,c)
 await list(53,A,1)
 await list(54,A,0,'BI')
 await run(true)
 expect(await raw()).toHaveLength(5)
 expect(await run()).toMatchObject({result:{purged:1}})
 expect(await raw()).toEqual([51,52,53,54].map(i=>({id:uid(i)})))
 expect((await db.query('select raw_columns,matched_customer_id,metering_point_external_id from ai_list_import_rows where import_id=$1',[id])).rows)
  .toEqual([{raw_columns:{},matched_customer_id:null,metering_point_external_id:null}])
 expect(await run()).toMatchObject({result:{purged:0}})
})
it('avvaktar öppna avvikelser och rättslig spärr, gallrar även avvikelsens kopior efteråt',async()=>{
 const id=await list(60,A,-1)
 await seed(db,`insert into ai_list_discrepancies(company_id,import_id,import_row_id,discrepancy_type,imported_values)
 values ('${A}','${id}','${uid(260)}','test','{"value":"test"}')`)
 await run()
 expect(await raw()).toHaveLength(1)
 await seed(db,`update ai_list_discrepancies set status='rejected',resolution='rejected',resolved_at=now(),resolved_by='${REGISTRAR}';
 update customers set legal_hold=true where id='${uid(40)}'`)
 await run()
 expect(await raw()).toHaveLength(1)
 await seed(db,`update customers set legal_hold=false where id='${uid(40)}'`)
 await run()
 expect((await db.query('select imported_values,resolution from ai_list_discrepancies')).rows).toEqual([{imported_values:{},resolution:'rejected'}])
})
it('litar inte på tidigarelagt datum och nekar klientrollen',async()=>{
 await list(61,A,4)
 await seed(db,"update ai_list_imports set retention_until=current_date-1")
 await run()
 expect(await raw()).toHaveLength(1)
 await db.exec('set local role authenticated')
 await expect(run()).rejects.toThrow('permission denied')
})
