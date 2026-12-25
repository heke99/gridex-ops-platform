// r4456: NY.42, NY.46
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { productionForm } from './helpers/r443ProductionForm'
import { randomUUID } from 'node:crypto'
import { beforeAll, afterEach, beforeEach, expect, it } from 'vitest'
import { A, CUSTOMER_A, DSO, ESCO, PRODUCT, db, ends, id, openPermission, query, seed, network, provider, publish, setupApproval, revoke, setupLateValueScope } from './helpers/lateValueScope'

setupLateValueScope(['20270120190001_late_grant_set','20270120190002_late_periodic_reason','20270120190003_renewed_periodic_reason','20270120190004_periodic_customer_change'])
setupApproval()
const app='23-DGI-E66-T', point='735999000000000001'
const ctx={companyId:A,environment:'test',actorRole:'esco',family:'UTILTS',code:'E66',applicationReference:app,
  legalEdielId:ESCO[A],legalActorId:provider[A],facts:{profile:{id:''}}}
let p:Awaited<ReturnType<typeof openPermission>>
let g:Awaited<ReturnType<typeof publish>>

// Only the approved sender role, assignment assessment and the bilateral
// reason agreement are synthetic. Apply real grants, Z14, Z15 and revocations.
beforeAll(async()=>{
  for(const {table,name,definition} of productionForm.constraints.filter(x=>x.table==='public.ediel_messages')){
    await db.exec(`alter table ${table} drop constraint if exists "${name}";
      alter table ${table} add constraint "${name}" ${definition} not valid`)
  }
  p=await openPermission({facilities:[point]})
  g=await publish(p,{assignment:id(500)})
  await seed("insert into tenant_ediel_profiles(id,company_id,environment,is_enabled) values ($1,$2,'test',true)",[g.profile,A])
  await seed("insert into platform_market_actors(id,name) values ($1,'Ombud'),($2,'Nätägare')",[provider[A],network])
  ctx.facts.profile.id=g.profile
  await db.exec(`create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid,env text,source_id uuid)
    returns jsonb language sql as $$ select '${JSON.stringify(ctx)}'::jsonb $$;
    create or replace function gridex_ediel_services.current_periodic_reason_agreement_v1(a public.ediel_service_assignments,app text,sender text,receiver text)
    returns jsonb language sql as $$ select '[{"reasonCode":"E23","reviewId":"${id(244)}"},{"reasonCode":"E23","reviewId":"${id(245)}"}]'::jsonb $$;`)
  expect(await storage('2026-12-08T23:00Z','2026-12-09T23:00Z')).toHaveLength(1)
})
beforeEach(async()=>{ await db.exec('begin') })
afterEach(async()=>{ await db.exec('rollback') })
async function close(){
  expect((await ends(p,p.points,'202612100000','B79')).result.applied).toBe(true)
}
async function storage(start:string,end:string,grants:string[]|null=null,contract:object={}){
  const [row]=await query<{proof:unknown[]}>("select gridex_ediel_ack_replay.current_service_grant_set_v2($1,'test',$2,$3,$4,$5,$6,$7,$8,$9) proof",[A,ctx,DSO,point,PRODUCT,start,end,contract,grants])
  return row.proof
}
async function period(range:string,msg=randomUUID()){
  const raw=`UNB+UNOC:3+${DSO}:ZZ+${ESCO[A]}:ZZ+261215:1200+PERIODIC++${app}++++1'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+PERIODIC+9+AB'DTM+137:202612151200:203'DTM+735:?+0100:406'MKS+23+E02::260'NAD+MS+${DSO}:SVK:260'NAD+MR+${ESCO[A]}:SVK:260'NAD+DGI'IDE+24+tx'LOC+172+${point}::9'LIN+++${PRODUCT}:::9'DTM+324:${range}:719'STS+7++E23::260'SEQ++1'QTY+136:1'UNT+16+1'UNZ+1+PERIODIC'`
  if (!(await query('select id from ediel_messages where company_id=$1 and id=$2',[A,msg])).length) await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,status,raw_payload)
    values($1,$2,'test','inbound','edifact','UTILTS','E66',$3,'received',$4)`,[msg,A,app,raw])
  return (await query<{r:unknown}>("select public.gridex_read_periodic_dgi_e66_reason_v1($1,$2) r",[A,msg]))[0].r
}
it('before network end',async()=>{
 await close()
 expect(await period('202612090000202612100000')).toMatchObject({status:'qualified'})
 expect(await storage('2026-12-08T23:00Z','2026-12-09T23:00Z')).toHaveLength(1)
})
it.each(['202612100000202612110000','202612110000202612120000'])('outside %s',async range=>{
 await close()
 expect(await period(range)).toMatchObject({status:'held',holdReason:'ediel_periodic_reason_object_period_not_assigned'})
 await query("update ediel_service_assignments set status='ended' where id=$1",[g.assignment])
 expect(await period(range)).toMatchObject({status:'held',holdReason:'ediel_periodic_reason_object_period_not_assigned'})
})

it('holds crossing period and opens review',async()=>{
 await close()
 expect(await period('202612092345202612100015')).toMatchObject({status:'held',expectedReasons:[]})
 expect(await query("select status from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A])).toEqual([{status:'action_required'}])
})

it.each([true,false])('keeps the intervening day out of storage, network end recorded %s',async networkEnd=>{
 await revoke(p,g,'2026-12-08T23:00:00Z')
 if(networkEnd) await close()
 expect(await period('202612080000202612090000')).toMatchObject({status:'qualified'})
 expect(await storage('2026-12-07T23:00Z','2026-12-08T23:00Z')).toHaveLength(1)
 const msg=randomUUID()
 for(let n=0;n<2;n++) expect(await period('202612090000202612100000',msg))
   .toMatchObject({status:'held',expectedReasons:[],holdReason:'ediel_periodic_reason_permission_review'})
 expect(await query("select status, input_refs->>'edielMessageId' msg from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A]))
   .toEqual([{status:'action_required',msg}])
 await expect(storage('2026-12-08T23:00Z','2026-12-09T23:00Z')).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
})

it('explains why the case needs a person, without any quantities',async()=>{
 await close()
 await period('202612092345202612100015')
 const [review]=await query<{rule_id:string,result:string}>("select rule_id,outcome->>'result' result from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A])
 expect(RULE_REVIEW_LABELS[review.rule_id]).toContain('Mätperiod')
 expect(RULE_REVIEW_RESULTS[review.result]).toContain('Kontrollera')
})

async function renew(assignment:string,old:'ended'|'active'|'revoked'|'overlap'='ended',customer=CUSTOMER_A){
  if(old==='revoked') await revoke(p,g,'2026-12-09T23:00:00Z')
  if(old!=='overlap') await close()
  if(old!=='active' && old!=='overlap') await query('update ediel_service_assignments set status=$2 where id=$1',[g.assignment,old])
  if(customer!==CUSTOMER_A) {
    await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name)
      values($1,$2,'private','active','K-4','Ny kund')`,[customer,A])
    await seed('update metering_points set customer_id=$1 where company_id=$2 and metering_point_id=$3',[customer,A,point])
  }
  const next=await openPermission({customer,facilities:[point],start:'202612120000',permissionId:'NEW-CONSENT'})
  const current=await publish(next,{assignment,profile:g.profile,dataStart:'2026-12-11T23:00:00Z'})
  return {next,current}
}

it.each([
  ['ended',499],['ended',501],['active',499],['active',501],['revoked',499],['revoked',501],
] as const)('uses the renewed Z14 with old assignment %s and new assignment %i',async(old,n)=>{
  const {next,current}=await renew(id(n),old)
  expect(await storage('2026-12-11T23:00Z','2026-12-12T23:00Z')).toMatchObject([
    {grant:{id:current.grant},assignment:{id:current.assignment},permission:{id:next.id}},
  ])
  expect(await period('202612120000202612130000')).toMatchObject({status:'qualified'})
  expect(await query("select status from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A])).toEqual([])
})

it.each([
  ['202612100000202612110000','2026-12-09T23:00Z','2026-12-10T23:00Z'],
  ['202612110000202612120000','2026-12-10T23:00Z','2026-12-11T23:00Z'],
  ['202612092345202612100015','2026-12-09T22:45Z','2026-12-09T23:15Z'],
  ['202612112345202612120015','2026-12-11T22:45Z','2026-12-11T23:15Z'],
  ['202612090000202612130000','2026-12-08T23:00Z','2026-12-12T23:00Z'],
])('holds the gap and crossing intervals %s after renewal',async(range,start,stop)=>{
  await renew(id(499))
  expect(await period(range)).toMatchObject({status:'held',expectedReasons:[]})
  await expect(storage(start,stop)).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
})

it('does not use the former assignment to override local revocation after renewal',async()=>{
  const {next,current}=await renew(id(501))
  await revoke(next,current,'2026-12-12T08:00:00Z')
  expect(await period('202612120000202612130000')).toMatchObject({status:'held',holdReason:'ediel_periodic_reason_permission_review'})
  await expect(storage('2026-12-11T23:00Z','2026-12-12T23:00Z')).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
})

it.each([499,501])('keeps customer-specific grants separate for a reused facility, assignment %i',async n=>{
  const customer=id(700)
  const {next,current}=await renew(id(n),'ended',customer)
  const msg=randomUUID()
  for(let i=0;i<2;i++) expect(await period('202612120000202612130000',msg)).toMatchObject({status:'qualified'})
  expect(await query("select status from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A])).toEqual([])
  const from='2026-12-11T23:00Z',to='2026-12-12T23:00Z'
  const proof=await storage(from,to)
  expect(proof).toMatchObject([{grant:{id:current.grant},assignment:{id:current.assignment,customer_id:customer},
    permission:{id:next.id,customer_id:customer},site:{facility_id:point,customer_id:customer}}])
  const [{meter}]=await query<{meter:string}>('select id meter from metering_points where company_id=$1 and metering_point_id=$2 and customer_id=$3',[A,point,customer])
  const write={metering:{capability:'write',customerId:customer,meteringPointId:meter}}
  expect(await storage(from,to,[current.grant],write)).toEqual(proof)
  const denied='ediel_ack_service_scope_current_grant_required'
  await db.exec('savepoint new_customer')
  await expect(storage(from,to,[g.grant],write)).rejects.toThrow(denied)
  await db.exec('rollback to savepoint new_customer')
  await expect(storage(from,to,[current.grant],{metering:{...write.metering,customerId:CUSTOMER_A}})).rejects.toThrow(denied)
  await db.exec('rollback to savepoint new_customer')
  await expect(storage('2026-12-08T23:00Z','2026-12-09T23:00Z',null,write)).rejects.toThrow(denied)
})

it.each([499,501])('holds two customers covering the same period, assignment %i',async n=>{
  await renew(id(n),'overlap',id(700))
  const msg=randomUUID()
  for(let i=0;i<2;i++) expect(await period('202612120000202612130000',msg)).toMatchObject({status:'held',expectedReasons:[]})
  expect(await query("select status from ediel_rule_reviews where company_id=$1 and rule_id='NY.46'",[A]))
    .toEqual([{status:'action_required'}])
  await expect(storage('2026-12-11T23:00Z','2026-12-12T23:00Z')).rejects.toThrow('ediel_ack_service_scope_upstream_relation_ambiguous')
})

it.each([
  ['202612100000202612110000','2026-12-09T23:00Z','2026-12-10T23:00Z'],
  ['202612092345202612100015','2026-12-09T22:45Z','2026-12-09T23:15Z'],
  ['202612112345202612120015','2026-12-11T22:45Z','2026-12-11T23:15Z'],
  ['202612090000202612130000','2026-12-08T23:00Z','2026-12-12T23:00Z'],
])('holds an uncovered or crossing period %s on a customer change',async(range,start,stop)=>{
  await renew(id(501),'ended',id(700))
  expect(await period(range)).toMatchObject({status:'held',expectedReasons:[]})
  await expect(storage(start,stop)).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
})

it('does not bypass local revocation when the previous customer has left',async()=>{
  const {next,current}=await renew(id(499),'ended',id(700))
  await revoke(next,current,'2026-12-12T08:00:00Z')
  expect(await period('202612120000202612130000')).toMatchObject({status:'held',holdReason:'ediel_periodic_reason_permission_review'})
  await expect(storage('2026-12-11T23:00Z','2026-12-12T23:00Z')).rejects.toThrow('ediel_ack_service_scope_current_grant_required')
})
