// r4456: NY.45, SV.10
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest'
import { activate, at, caseA, companyA, companyB, createSmodeDb, customerA, customerB, markSent, operatorA, operatorB, pointA, prepare, releaseHolds, seedCases, uid, z13s } from './helpers/smodeDb'
import { setupSharingRepeats } from './helpers/sharingRepeats'

let db: PGlite
const march='2027-03-31T10:00Z', april='2027-04-01T10:00Z'
const dso=uid(82), extra='735999999999999007'
async function assignment(points=[pointA], mode='V', sharing=true) {
  const aid=randomUUID()
  await db.query(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,
    actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,
    data_start,valid_from,status,scope_basis_version)
    values ($1,$2,$3,gen_random_uuid(),gen_random_uuid(),$4,$5,'test',$6,'test',$7,array['8716867000030'],array['quantity'],'2027-01-01','2026-01-01','active',1)`,
    [aid,companyA,companyB,customerA,dso,mode,points])
  if(sharing) await db.query('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values ($1,$2,$3,$4)',
    [companyA,caseA,aid,operatorA])
  return aid
}

async function priorV(status:string,mode='V',sharing=true,sent=march) {
  const aid=await assignment([pointA],mode,sharing)
  const message=randomUUID(), permission=randomUUID()
  await db.query(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,status,customer_id,
    receiver_ediel_id,message_sent_at,parsed_payload) values($1,$2,'outbound','PRODAT','Z13','test','sent',$3,'22222',$4,'{}')`,
    [message,companyA,customerA,sent])
  await db.query(`insert into metering_permissions(id,company_id,customer_id,status,outbound_z13_message_id,permission_scope)
    values ($1,$2,$3,$4,$5,$6)`,[permission,companyA,customerA,status,message,mode])
  await db.query(`insert into gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,actor_user_id,
    message_code,command_key,basis,message_id) values(gen_random_uuid(),$1,$2,$3,$4,'Z13',$5,$6,$7)`,
    [companyA,aid,permission,operatorA,aid,{mode,environment:'test',customerId:customerA,legalReceiverId:'22222'},message])
  await db.query(`insert into gridex_service_permission.request_timing_receipts(company_id,assignment_id,scope_basis_version,
    permission_id,scope,proof,request_day) values ($1,$2,1,$3,$4,'{}','2027-03-31')`,[companyA,aid,permission,
    {environment:'test',customerId:customerA,mode,objects:[pointA]}])
  if(status==='approved') await db.query(`insert into metering_permission_sites(company_id,metering_permission_id,customer_id,facility_id,status)
    values ($1,$2,$3,$4,'approved')`,[companyA,permission,customerA,pointA])
}

const ask=async (ref:string,receiver='22222',now=april)=>
  (await prepare(db,now,z13s(ref,now===april?'202704010000':'202704230000',{'208':receiver}))).request
const vGate=async (aid:string)=>(await db.query<{r:unknown}>('select gridex_energy_sharing_request_gate_v1($1,$2) r',[companyA,aid])).rows[0].r

beforeAll(async()=>{
  db=await createSmodeDb()
  await setupSharingRepeats(db)
  await seedCases(db)
  await db.query('delete from energy_sharing_case_points where case_id=$1',[caseA])
  await db.query("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ($1,'ediel_id','22222',true)",[dso])
  await activate(db,companyA,'11111')
  await activate(db,companyB,'33333')
},60_000)
beforeEach(async()=>{
  await db.exec(`delete from ediel_energy_sharing_s_events;delete from ediel_energy_sharing_s_requests;delete from ediel_outbox;
    delete from energy_sharing_case_points;delete from gridex_service_permission.request_timing_receipts;
    delete from gridex_service_permission.origins;delete from energy_sharing_service_links;
    delete from ediel_service_assignments;delete from metering_permission_sites;delete from metering_permissions;
    delete from ediel_messages;set test.now='2027-03-31 10:00Z';`)
})
afterAll(async()=>{ await db.close() })

it.each(['rejected_active','rejected_passive_timeout'])('shares March V denials with S through day 21 only (%s)',async status=>{
  await priorV(status)
  expect(await ask('elsewhere','44444')).toMatchObject({status:'ready'})
  expect(await ask('day21','22222','2027-04-21T21:59:59Z')).toMatchObject({status:'held',hold_reason:'repeat_21_days',hold_until:'2027-04-22'})
  expect(await releaseHolds(db,'2027-04-21T21:59:59Z')).toBe(0)
  expect(await releaseHolds(db,'2027-04-21T22:00:00Z')).toBe(1)
  expect((await db.query("select status from ediel_energy_sharing_s_requests where reference='day21'")).rows).toEqual([{status:'ready'}])
})
it.each([['V',false],['VH',false]] as const)('leaves unrelated %s out of the sharing window',async(mode,sharing)=>{
  await priorV('rejected_active',mode,sharing)
  expect(await vGate(await assignment())).toMatchObject({status:'authorized'})
  expect(await ask('separate')).toMatchObject({status:'ready'})
})
it.each(['approved','waiting_for_customer_approval'])('keeps %s V coverage beyond the 21-day window',async status=>{
  await priorV(status,'V',true,'2027-03-01T10:00Z')
  expect(await ask('same')).toMatchObject({status:'held',hold_reason:'repeat_answer_pending'})
  expect(await vGate(await assignment())).toMatchObject({status:'held',missing:['z13_same_sites_open_or_approved']})
  expect(await vGate(await assignment([pointA,extra]))).toMatchObject({status:'authorized'})
})
it('keeps the original set when a point is added and isolates companies and DSOs',async()=>{
  expect(await ask('one')).toMatchObject({status:'ready'})
  expect(await ask('one-again')).toMatchObject({status:'held'})
  expect(await ask('other-grid','44444')).toMatchObject({status:'ready'})
  await db.query(`insert into energy_sharing_case_points(company_id,case_id,metering_point_id,point_type,share,valid_from,created_by)
    values($1,$2,$3,'uttag',1,'2027-04-01',$4)`,[companyA,caseA,extra,operatorA])
  expect(await ask('extra')).toMatchObject({status:'ready'})
  await db.query(`insert into energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,confirmed_at,created_by)
    values($1,$2,$3,$4,'bekraftad','2027-01-10','2027-01-20',$5)`,[uid(91),companyB,customerB,pointA,operatorB])
  expect((await prepare(db,april,z13s('one','202704010000',{'207':'33333'}),companyB,operatorB,uid(91))).request)
    .toMatchObject({status:'ready'})
})

it('uses the Swedish day across daylight saving time in the V gate',async()=>{
  await priorV('rejected_active','V',true,'2027-03-08T23:00:00Z')
  const aid=await assignment()
  await db.exec("set test.now='2027-03-30 21:59:59Z'")
  expect(await vGate(aid)).toMatchObject({status:'held',missing:['z13_repeat_within_21_days']})
  await db.exec("set test.now='2027-03-30 22:00:00Z'")
  expect(await vGate(aid)).toMatchObject({status:'authorized'})
})

it('shares a denial between S requests but only for the original DSO and customer',async()=>{
  const first=await ask('original') as {id:string}
  expect(await markSent(db,april,first.id)).toMatchObject({result:'sent'})
  await db.query("update ediel_energy_sharing_s_requests set status='denied', sent_at=$1, decided_at='2027-04-04'",[april])
  expect(await ask('elsewhere','44444')).toMatchObject({status:'ready'})
  expect(await ask('again','22222','2027-04-22T21:59:59Z')).toMatchObject({status:'held',hold_until:'2027-04-23'})
  expect(await releaseHolds(db,'2027-04-22T22:00:00Z')).toBe(1)
})

it('does not allow a manual release past an approved S scope',async()=>{
  const first=await ask('first') as {id:string}
  expect(await markSent(db,april,first.id)).toMatchObject({result:'sent'})
  await db.query("update ediel_energy_sharing_s_requests set status='approved', sent_at=$1, decided_at='2027-04-02'",[april])
  const held=await ask('again','22222','2027-04-23T09:00:00Z') as {id:string}
  expect(held).toMatchObject({status:'held',hold_reason:'repeat_answer_pending'})
  const result=await at(db,'2027-04-23T09:01:00Z',`
    select gridex_ediel_smode_decide_repeat_hold_v1($1,$2,'test',$3,'release','test') result`,
    [companyA,operatorA,held.id])
  expect(result).toMatchObject({request:{status:'held',hold_reason:'repeat_answer_pending'}})
})

it.each(['unattached','missing receipt'] as const)('holds %s Z13 for review until a decision',async kind=>{
  if(kind==='unattached') {
    await db.query(`insert into ediel_messages(company_id,direction,message_family,message_code,environment,status,customer_id,
      receiver_ediel_id,message_sent_at,parsed_payload) values($1,'outbound','PRODAT','Z13','test','sent',$2,'22222',$3,'{}')`,
      [companyA,customerA,march])
  } else {
    await priorV('z13_sent')
    await db.exec('delete from gridex_service_permission.request_timing_receipts')
  }
  const held=await ask('unknown') as {id:string}
  expect(held).toMatchObject({status:'held',hold_reason:'repeat_answer_pending',hold_until:'2027-04-22'})
  const result=await at(db,april,`select gridex_ediel_smode_decide_repeat_hold_v1($1,$2,'test',$3,'release','review') result`,
    [companyA,operatorA,held.id])
  expect(result).toMatchObject({request:{status:'ready'}})
})
