// r4456: NY.42, NY.46
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { productionForm } from './helpers/r443ProductionForm'
import { randomUUID } from 'node:crypto'
import { beforeAll, afterEach, beforeEach, expect, it } from 'vitest'
import { A, DSO, ESCO, PRODUCT, db, ends, id, openPermission, query, seed, network, provider, publish, setupApproval, revoke, setupLateValueScope } from './helpers/lateValueScope'

setupLateValueScope(['20270120190001_late_grant_set','20270120190002_late_periodic_reason','20270120190003_renewed_periodic_reason'])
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
async function storage(start:string,end:string){
  const [row]=await query<{proof:unknown[]}>("select gridex_ediel_ack_replay.current_service_grant_set_v2($1,'test',$2,$3,$4,$5,$6,$7,'{}') proof",[A,ctx,DSO,point,PRODUCT,start,end])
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

async function renew(assignment:string,old:'ended'|'active'='ended'){
  await close()
  if(old==='ended') await query("update ediel_service_assignments set status='ended' where id=$1",[g.assignment])
  const next=await openPermission({facilities:[point],start:'202612120000',permissionId:'NEW-CONSENT'})
  const current=await publish(next,{assignment,profile:g.profile,dataStart:'2026-12-11T23:00:00Z'})
  return {next,current}
}

it.each([
  ['ended',499],['ended',501],['active',499],['active',501],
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
