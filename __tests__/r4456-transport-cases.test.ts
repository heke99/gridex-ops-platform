// r4456: TR.05, TR.06, TR.07, TR.19, TR.23, TR.24, TR.26, C08
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'
import { CLIENT_A as A,CLIENT_B as B,GRIDEX,REGISTRAR,APPROVER,seed } from './helpers/newBusinessGateDatabase'

let db:PGlite
beforeAll(async()=>{
 db=await createFullCanonicalDatabase()
 await db.exec('set check_function_bodies=on')
 await applyForwardMigration(db,'20270110172000_transport_reviews.sql')
 await seedTwoTenants(db,{companyA:A,companyB:B,adminA:REGISTRAR,adminB:APPROVER},['communication.write'])
 await seed(db,`
 insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
 insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
 values ('${GRIDEX}','${APPROVER}','admin','active',true,now());
 insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
 select '${APPROVER}','${GRIDEX}',id,key,'allow','active',true from permissions where key='communication.write'`)
 await db.exec(addProductionConstraints(false))
 await db.exec('set role service_role')
},240000)
afterAll(async()=>{await db?.close()})
const actor=(company:string)=>company===A?REGISTRAR:APPROVER
async function review(company:string,warning:string|null,prior:string|null=null,environment='test',rule='TR.24'){
 const data={rule,warning,facts:{offsetSeconds:warning?3:1,atomicSource:true},reference:'test-basis',environment,prior}
 return (await db.query<{id:string}>('select gridex_transport_review_v1($1,$2,$3) id',[company,actor(company),data])).rows[0].id
}
const read=async(company:string,user=actor(company))=>(await db.query<{data:{id:string,open:boolean}[]}>(
 'select gridex_transport_reviews_v1($1,$2) data',[company,user])).rows[0].data
it('tre åtskilda ärendelistor och ingen åtkomst med annan handläggare',async()=>{
 for(const co of [A,B,GRIDEX]){
  const id=await review(co,'Kontrollera klockan')
  expect(await read(co)).toMatchObject([{id,open:true}])
 }
 await expect(read(A,APPROVER)).rejects.toThrow('transport_review_denied')
})
it('kräver rätt bolag, miljö och regel för uppföljning. Historiken finns kvar',async()=>{
 const id=await review(A,'Ny kontroll')
 for(const args of [[B,'test','TR.24'],[A,'production','TR.24'],[A,'test','TR.05']]){
  await expect(review(args[0],null,id,args[1],args[2])).rejects.toThrow('transport_review_prior')
 }
 await review(A,null,id)
 expect(await read(A)).toContainEqual(expect.objectContaining({id,open:false}))
 await expect(review(A,null,id)).rejects.toThrow('transport_review_prior')
})
it('nekar direkt skrivning och anrop från klient',async()=>{
 await expect(db.exec('delete from gridex_transport_reviews.observations')).rejects.toThrow()
 await db.exec('set role authenticated')
 try{await expect(read(A)).rejects.toThrow('permission denied')}finally{await db.exec('reset role')}
})
