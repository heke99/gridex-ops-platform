// r4456: NY.53
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies=on')
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110002000_agent_evidence','20270110005000_lock_active_evidence']) {
    await db.exec(readFileSync('supabase/migrations/'+migration+'.sql','utf8'))
  }
  await seed(db,`
    insert into platform_market_actors(id,name,status,match_status) values ('${GRIDEX_ACTOR}','Ombud','active','verified');
    insert into ediel_agent_evidence(actor_id,agent_edi_reference,agent_edi_signed_on,svk_approval_reference,svk_approved_on,updated_by)
      values ('${GRIDEX_ACTOR}','EDI','2025-01-01','Beslut','2025-01-02','${PLATFORM_ADMIN}');
    update tenant_counterparty_relations set
      valid_from=case when company_id='${A}' then '2026-02-02'::timestamptz else '2026-01-05'::timestamptz end,
      mandate_roles=array['ELECTRICITY_SUPPLIER'],mandate_scope='Elhandel',mandate_functions='Leverantörsbyten',
      processing_reference='PUB',processing_signed_on='2025-01-03',assignment_reference='Uppdrag',
      assignment_signed_on='2025-01-04',notice_reference='Anmälan',agent_start_notice_on='2025-12-01',
      svk_approval_reference='Beslut',svk_approved_on='2025-01-02' where company_id in ('${A}','${B}');
  `)
},300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const lock = 'agent_active_evidence_required'
const patch = (change:Record<string,unknown>) => db.query('select gridex_admin_set_agent_evidence_v1($1,$2,$3,$4)',[A,uid(61),PLATFORM_ADMIN,change])
const disable = (company:string,id:number) => db.query("select gridex_admin_set_ediel_transport_agent_status_v1($1,$2,false,'Prov',$3)",[company,uid(id),PLATFORM_ADMIN])

it('skyddar varje bevis även när andra uppgifter skickas i samma anrop',async()=>{
  for (const key of ['agent_edi_reference','agent_edi_signed_on','svk_approval_reference','svk_approved_on','assignment_reference','assignment_signed_on','processing_signed_on','notice_reference']) {
    expect((await refusal(db,()=>patch({[key]:null})))?.message,key).toBe(lock)
  }
  expect((await refusal(db,()=>patch({agent_edi_reference:'Ändrad',notice_reference:'\t'})))?.message).toBe(lock)
  expect((await db.query('select agent_edi_reference from ediel_agent_evidence where actor_id=$1',[GRIDEX_ACTOR])).rows).toEqual([{agent_edi_reference:'EDI'}])
  expect((await refusal(db,()=>patch({assignment_signed_on:'2026-02-03'})))?.message).toBe(lock)
})

it('avstängt A får rensa sitt eget underlag men inte förstöra B:s gemensamma bevis',async()=>{
  await disable(A,61)
  await patch({notice_reference:null})
  expect((await refusal(db,()=>patch({svk_approved_on:'2026-01-06'})))?.message).toBe(lock)
  expect((await refusal(db,()=>patch({agent_edi_reference:'  '})))?.message).toBe(lock)
  expect((await refusal(db,()=>db.query('delete from ediel_agent_evidence where actor_id=$1',[GRIDEX_ACTOR])))?.message).toBe(lock)
  await disable(B,62)
  await patch({agent_edi_reference:null})
})

it('byter giltiga uppgifter utan att låna ut bolagets egna bevis',async()=>{
  await patch({agent_edi_reference:'Nytt EDI',svk_approved_on:'2025-12-01',assignment_reference:'Avtal A'})
  const result = await db.query(`select company_id,assignment_reference,
    gridex_admin_agent_evidence_v1(company_id,id)->>'agent_edi_reference' as shared
    from tenant_counterparty_relations where company_id=any($1) order by company_id`,[[A,B,GRIDEX]])
  expect(result.rows).toEqual([{company_id:A,assignment_reference:'Avtal A',shared:'Nytt EDI'},{company_id:B,assignment_reference:'Uppdrag',shared:'Nytt EDI'}])
})

it('hindrar rensning genom äldre skrivvägar och tillåter ändring av bolagets EDI-avtal',async()=>{
  for (const column of ['mandate_scope','mandate_functions','processing_reference','edi_agreement_reference','svk_approval_reference','agent_start_notice_on']) {
    expect((await refusal(db,()=>db.query('update tenant_counterparty_relations set '+column+'=null where company_id=$1',[A])))?.message,column).toBe(lock)
  }
  await db.query(`select gridex_admin_set_ediel_transport_agent_agreement_v2($1,$2,'Ändrat','2025-12-01',array['ELECTRICITY_SUPPLIER'],'Elhandel',$3)`,[A,uid(61),PLATFORM_ADMIN])
  expect((await db.query('select edi_agreement_reference,svk_approval_reference from tenant_counterparty_relations where company_id=$1',[A])).rows)
    .toEqual([{edi_agreement_reference:'Ändrat',svk_approval_reference:'Beslut'}])
})
