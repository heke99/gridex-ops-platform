// r4456: NY.17, T13, T05
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { A,B,createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX,seed,uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { applyForwardMigration } from './helpers/forwardMigration'

let db:PGlite
const req=uid(917), original=uid(918), reply=uid(919), response=uid(920)
beforeAll(async()=>{
 db=await createRegisteredSupplyDatabase()
 await db.exec('set check_function_bodies=on')
 await applyForwardMigration(db,'20270110171000_switch_follow_up.sql')
 await seed(db,`
 insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
 insert into permissions(key,name,is_active) values ('switching.write','Byte',true) on conflict do nothing;
 insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
 select '${A.registrar}','${A.company}',id,key,'allow','active',true from permissions where key='switching.write';
 insert into ediel_messages(id,company_id,direction,message_family,message_code,metering_point_id,message_sent_at,message_received_at) values
 ('${original}','${A.company}','outbound','PRODAT','Z03','${A.point}','2026-03-19',null),
 ('${reply}','${A.company}','inbound','PRODAT','Z04','${A.point}',null,'2026-03-22'),
 ('${response}','${A.company}','inbound','PRODAT','Z10','${A.point}',null,now());
 update ediel_messages set sender_ediel_id=case when direction='inbound' then '54321' else '40001' end,receiver_ediel_id=case when direction='inbound' then '40001' else '54321' end where id in ('${original}','${reply}','${response}');
 insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id,z03_variant)
 values ('${req}','${A.company}','${A.customer}','${A.site}','${A.point}','Test','submitted','${original}','LK')`)
 await db.exec(addProductionConstraints(false))
},240000)
afterAll(async()=>{await db?.close()})
const record=(kind:string,company=A.company,actor=A.registrar,source=original,answer:string|null=null)=>
 db.query('select public.gridex_switch_follow_up_v1($1,$2,$3,$4,$5,$6,$7,$8)',[company,req,source,actor,kind,'Testreferens','2026-03-20',answer])
it('nekar fel bolag, handläggare och inaktuell Z03',async()=>{
 for(const co of [B.company,GRIDEX]) await expect(record('contact',co)).rejects.toThrow('switch_follow_up_denied')
 await expect(record('contact',A.company,B.registrar)).rejects.toThrow('switch_follow_up_denied')
 await expect(record('contact',A.company,A.registrar,reply)).rejects.toThrow('switch_follow_up_missing')
})
it('kontakt loggas, hinder pausar utan att godkänna och månadsuppgift kräver Z04',async()=>{
 await record('waiting')
 await record('contact')
 await record('obstacle')
 expect((await db.query('select status,paused_by from supplier_switch_requests where id=$1',[req])).rows)
  .toEqual([{status:'submitted',paused_by:A.registrar}])
 await expect(record('monthly')).rejects.toThrow('switch_follow_up_confirmation')
})
it('40 kalenderdagar över sommartid, en uppgift, enbart styrkt svar på samma punkt avslutar',async()=>{
 await seed(db,`update ediel_messages set message_sent_at='2026-03-19' where id='${original}';
 update supplier_switch_requests set inbound_z04_message_id='${reply}' where id='${req}'`)
 await record('monthly')
 await record('monthly')
 const tasks=()=>db.query("select status,due_at from customer_operation_tasks where company_id=$1 and metadata->>'originalId'=$2 and metadata->>'watch'='monthly'",[A.company,original])
 expect((await tasks()).rows).toEqual([{status:'open',due_at:new Date('2026-04-29T22:00:00Z')}])
 await expect(record('answer',A.company,A.registrar,original,reply)).rejects.toThrow('switch_follow_up_answer')
 await record('answer',A.company,A.registrar,original,response)
 expect((await tasks()).rows[0]).toMatchObject({status:'done'})
})
