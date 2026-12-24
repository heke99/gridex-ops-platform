// r4456: SV.10, NY.45
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, it, expect } from 'vitest'
import { activate, caseA, claim, companyA, companyB, createSmodeDb, customerA, operatorA, pointA, prepare, preparedMessage, releaseHolds, ruleEditionBlock, seedCases, uid, z13s, type Row } from './helpers/smodeDb'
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
},60000)
afterAll(async()=>db.close())
beforeEach(async()=>{
  await db.exec('delete from ediel_energy_sharing_s_events;delete from ediel_energy_sharing_s_requests;delete from ediel_messages;delete from evidence')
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
