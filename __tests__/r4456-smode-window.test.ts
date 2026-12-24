// r4456: SV.10, NY.45
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, it, expect } from 'vitest'
import { at, pointA2, activate, caseA, claim, companyA, companyB, createSmodeDb, customerA, operatorA, pointA, prepare, preparedMessage, releaseHolds, ruleEditionBlock, seedCases, uid, z13s, type Row } from './helpers/smodeDb'
import { setupSharingRepeats } from './helpers/sharingRepeats'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

let db:PGlite
const april='2027-04-01T10:00Z'
beforeAll(async()=>{
  db=await createSmodeDb()
  await setupSharingRepeats(db)
  const prior=readMigration('20261230600000_energy_sharing_v_requests.sql')
  await db.exec(ruleEditionBlock(prior))
  await db.exec(functionDdl('public.gridex_energy_sharing_start_window_v1',prior))
  // Supply only the result of the separate verified contract reader.
  await db.exec(`create table evidence(company_id uuid,assignment_id uuid,start_day date);
    create function gridex_energy_sharing_network_start_v1(uuid,uuid) returns date language sql as
    $$select start_day from public.evidence where company_id=$1 and assignment_id=$2$$;`)
  await seedCases(db)
  await activate(db,companyA,'11111')
  await db.query("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ($1,'ediel_id','22222',true)",[uid(82)])
  await db.query(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,
    actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,
    data_start,valid_from,status,scope_basis_version)
    values ($1,$2,$3,gen_random_uuid(),gen_random_uuid(),$4,$5,'test','V','test',$6,array['8716867000030'],array['quantity'],'2027-01-01','2026-01-01','active',1)`,
    [uid(83),companyA,companyB,customerA,uid(82),[pointA]])
  await db.query('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values ($1,$2,$3,$4)',
    [companyA,caseA,uid(83),operatorA])
  await db.exec(readMigration('20270120430004_smode_window.sql'))
  await db.exec(readMigration('20270120493001_sharing_reassessment.sql'))
},60000)
afterAll(async()=>db.close())
beforeEach(async()=>{
  await db.exec("delete from ediel_energy_sharing_s_events;delete from ediel_energy_sharing_s_requests;delete from ediel_messages;delete from evidence;delete from gridex_service_permission.request_timing_receipts;delete from metering_permissions;set test.now='2027-04-01 10:00Z'")
  await db.query("insert into evidence values ($1,$2,'2026-01-01')",[companyA,uid(83)])
})
const ask=async(start:string,day=april,ref='R1')=>(await prepare(db,day,z13s(ref,start+'0000'))).request as Row
it.each([
  ['20261231',april,'held'],['20270101',april,'ready'],['20270401',april,'ready'],
  ['20270402',april,'held'],['20270401','2030-04-01T12:00Z','ready'],['20270331','2030-04-01T12:00Z','held'],
])('checks %s on %s',async(start,day,status)=>expect((await ask(start,day)).status).toBe(status))
it('requires a current contract for this company, customer and DSO',async()=>{
  await db.query('update evidence set company_id=$1',[companyB])
  expect(await ask('20270401')).toMatchObject({status:'held',hold_until:null})
})
it('uses the network date inclusively',async()=>{
  await db.exec("update evidence set start_day='2027-02-01'")
  expect((await ask('20270201')).status).toBe('ready')
})
it('blocks the day before the network start',async()=>{
  await db.exec("update evidence set start_day='2027-02-01'")
  expect((await ask('20270131')).status).toBe('held')
})
it('saves and releases at Stockholm midnight',async()=>{
  expect(await ask('20270402')).toMatchObject({status:'held',hold_reason:'future_start'})
  expect(await releaseHolds(db,'2027-04-01T21:59Z')).toBe(0)
  expect(await releaseHolds(db,'2027-04-01T22:00Z')).toBe(1)
})
it('replays the same reference but refuses another pending request',async()=>{
  const first=await ask('20270401')
  expect((await ask('20270401')).id).toBe(first.id)
  await expect(ask('20270401',april,'R2')).rejects.toThrow('ediel_smode_duplicate')
})
it.each([['2027-04-02T10:00Z','claimed'],['2030-04-02T10:00Z','held']])('rechecks under reservation lock %s',async(day,result)=>{
  const requestId=String((await ask('20270401')).id)
  const message=await preparedMessage(db,companyA,{}, {requestId})
  expect((await claim(db,day,requestId,message)).result).toBe(result)
})

const decide=(id:string,action:string,ref:string)=>at(db,april,
  "select gridex_ediel_smode_decide_retroactive_v1($1,$2,'test',$3,$4,$5) result",[companyA,operatorA,id,action,ref])
const evidence=(date:string|null)=>db.query('update evidence set start_day=$1',[date])
it('allows a new decision only after each new hold and keeps both approvals',async()=>{
  await evidence(null)
  const first=await ask('20270401'), id=String(first.id)
  expect(first).toMatchObject({hold_reason:'retroactive_sak_s07'})
  await db.query("insert into public.test_permissions values ($1,$2,'metering.write')",[operatorA,companyA])
  await db.query(`insert into public.ediel_rule_reviews(company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,locked_facts,rule_edition,review_hash)
    values ($1,'test','Sak.S07','sharing_start',$2,'action_required','{}','{}','{}','ed-1',repeat('a',64))`,[companyA,caseA+':'+id])
  const msg=await preparedMessage(db,companyA,{}, {requestId:id})
  for (const ref of ['proof-one','proof-two']) {
    if(ref==='proof-two') expect(await decide(id,'approved','proof-one')).toMatchObject({result:'existing',request:{status:'held'}})
    await expect(decide(id,'approved',ref)).rejects.toThrow('ediel_smode_start_unverified')
    await evidence('2027-01-01')
    expect(await decide(id,'approved',ref)).toMatchObject({request:{status:'ready'}})
    expect(await decide(id,'approved',ref)).toMatchObject({result:'existing'})
    await expect(decide(id,'rejected','other')).rejects.toThrow('already_decided')
    await evidence(null)
    expect(await claim(db,april,id,msg)).toMatchObject({result:'held',request:{hold_reason:'retroactive_sak_s07'}})
  }
  expect((await db.query("select resolution_reference from ediel_rule_reviews where subject_key=$1",[caseA+':'+id])).rows)
    .toEqual([{resolution_reference:'proof-one'}])
  expect(await decide(id,'rejected','final')).toMatchObject({request:{status:'withdrawn'}})
  expect((await db.query("select fields->>'reference' as source_reference from ediel_energy_sharing_s_events where request_id=$1 and reason='retroactive_reopened' order by 1",[id])).rows)
    .toEqual([{source_reference:'proof-one'},{source_reference:'proof-two'}])
})
it('can withdraw a repeat when a release cannot remove the duplicate',async()=>{
  await db.query("insert into ediel_messages(company_id,direction,message_family,message_code,environment,status,customer_id,receiver_ediel_id,message_sent_at,parsed_payload) values($1,'outbound','PRODAT','Z13','test','sent',$2,'22222','2027-03-31','{}')",[companyA,customerA])
  const req=await ask('20270401')
  expect(req.hold_reason).toBe('repeat_answer_pending')
  const repeat=(decision:string,ref=decision)=>at(db,april,"select gridex_ediel_smode_decide_repeat_hold_v1($1,$2,'test',$3,$4,$5) result",[companyA,operatorA,req.id,decision,ref])
  expect(await repeat('release')).toMatchObject({request:{status:'ready'}})
  const requestId=String(req.id),msg=await preparedMessage(db,companyA,{}, {requestId})
  await db.query("update ediel_service_assignments set object_ids=$1",[[pointA,pointA2]])
  await db.query("insert into metering_permissions(id,company_id,customer_id,status,permission_scope) values($1,$2,$3,'draft','V')",[uid(99),companyA,customerA])
  await db.query("update ediel_energy_sharing_s_requests set status='held',hold_reason='repeat_answer_pending',hold_until='2027-04-22' where id=$1",[requestId])
  await vReceipt()
  expect(await repeat('release')).toMatchObject({result:'existing',request:{status:'held'}})
  expect(await repeat('release','again')).toMatchObject({request:{status:'held'}})
  expect(await repeat('release','again')).toMatchObject({result:'existing',request:{status:'held'}})
  expect((await db.query("select fields->>'reference' ref from ediel_energy_sharing_s_events where reason='repeat_reopened' order by 1")).rows)
    .toEqual([{ref:'again'},{ref:'release'}])
  expect(await repeat('withdraw')).toMatchObject({request:{status:'withdrawn'}})
  await expect(claim(db,april,requestId,msg)).rejects.toThrow('not_ready')
})
function vReceipt(){
  return db.query(`insert into gridex_service_permission.request_timing_receipts(company_id,assignment_id,scope_basis_version,permission_id,scope,proof,request_day)
    values ($1,$2,1,$3,$4,'{}','2027-04-01')`,[companyA,uid(83),uid(99),{objects:[pointA,pointA2],environment:'test',customerId:customerA,mode:'V'}])
}
it('checks the S scope again at the V write even after an earlier gate passed',async()=>{
  await db.exec("delete from gridex_service_permission.request_timing_receipts;delete from metering_permissions")
  await db.query("update ediel_service_assignments set object_ids=$1",[[pointA,pointA2]])
  await db.query("insert into metering_permissions(id,company_id,customer_id,status,permission_scope) values($1,$2,$3,'draft','V')",[uid(99),companyA,customerA])
  expect(await ask('20270401')).toMatchObject({status:'ready'})
  await expect(vReceipt()).rejects.toThrow('z13_same_sites_open_or_approved')
  await db.exec('delete from ediel_energy_sharing_s_events;delete from ediel_energy_sharing_s_requests')
  await vReceipt()
  await expect(ask('20270401')).rejects.toThrow('ediel_smode_duplicate')
})
