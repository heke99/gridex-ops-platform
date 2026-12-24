// r4456: V32 G17
import { afterAll,beforeAll,expect,it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { caseA, companyA, companyB, createSmodeDb, operatorA, operatorB, seedCases, uid } from './helpers/smodeDb'
import { readMigration } from './helpers/canonicalPgliteSchema'

let db:PGlite
const report={participant:true,scopeDecision:'scope-one',process:'measurementAccess',pointFunction:'production',
  role:'DGI',purpose:'S19',minutes:15,prodat:'E2SE7A',aperak:'E2SE7A',decision:'decision-one',reference:'report-one'}
const as=async(user:string)=>db.query("select set_config('test.uid',$1,false)",[user])
const save=(body:unknown,company=companyA,env='test',point=uid(90))=>db.query(
  'select public.gridex_sharing_point_test_v1($1,$2,$3,$4,$5::jsonb) result',[company,caseA,point,env,JSON.stringify(body)])
const list=async()=> (await db.query('select environment, evidence from energy_sharing_point_tests')).rows
beforeAll(async()=>{
  db=await createSmodeDb()
  await seedCases(db)
  await db.query('update energy_sharing_case_points set id=$1',[uid(90)])
  await db.exec(`ALTER TABLE energy_sharing_case_points ADD PRIMARY KEY(id);
    CREATE SCHEMA gridex_protected_customers;
    CREATE FUNCTION gridex_protected_customers.assert_caller_v1(uuid,uuid) returns void language sql as 'SELECT';
    CREATE FUNCTION gridex_protected_customers.hidden_owned_from_caller_v1(boolean) returns setof uuid language sql as 'SELECT null::uuid where false';
    GRANT USAGE ON SCHEMA gridex_protected_customers TO authenticated;`)
  await db.exec(readMigration('20270120440000_sharing_point_tests.sql'))
  await db.exec('set role authenticated')
  await as(operatorA)
},60000)
afterAll(async()=>db.close())
it('records participation, report and exact replay separately from activation',async()=>{
  await save({participant:true,scopeDecision:'scope-one'})
  await save(report);await save(report)
  await save({participant:false,scopeDecision:'other'},companyA,'production')
  expect(await list()).toHaveLength(3)
  expect((await db.query<{r:unknown[]} >('select gridex_sharing_point_tests_v1($1,$2) r',[companyA,[caseA]])).rows[0].r).toHaveLength(2)
  await db.exec('reset role')
  expect((await db.query('select * from ediel_energy_sharing_s_activations')).rows).toHaveLength(0)
  await db.exec('set role authenticated')
})
it.each([{minutes:60},{purpose:'S17'},{role:'DDQ'},{decision:''},{pointFunction:'consumption'},
  {process:'other'},{prodat:'E2SE6A'},{aperak:'E2SE6A'},{participant:false},{participant:null},{reference:' '}])('rejects mismatched proof %j',async patch=>{
  await expect(save({...report,...patch})).rejects.toThrow('sharing_test_invalid')
})
it('requires a single registered send version for the report, including its acknowledgement',async()=>{
  await db.exec('begin')
  try {
    await db.exec(`reset role;
      create or replace function gridex_ediel_rules.param(p_rule_id text,p_key text,p_at timestamptz)
      returns jsonb language sql stable as $$
        select case when p_rule_id='PRODAT-VERSION-SAND' and p_key='versioner'
          and p_at=timestamp '2027-04-01' at time zone 'Europe/Stockholm'
          then current_setting('test.versions')::jsonb end
      $$;
      set role authenticated`)
    await db.query("select set_config('test.versions',$1,false)",[JSON.stringify(['TEST'])])
    await save({...report,prodat:'TEST',aperak:'TEST'})
    for (const [versions,code] of [[[],null],[[null],null],[['TEST','OTHER'],'TEST']] as const) {
      await db.query("select set_config('test.versions',$1,false)",[JSON.stringify(versions)])
      await db.exec('savepoint invalid_edition')
      await expect(save({...report,prodat:code,aperak:code})).rejects.toThrow('sharing_test_invalid')
      await db.exec('rollback to invalid_edition')
    }
  } finally { await db.exec('rollback') }
})
it('prevents direct edits, cross-company writes and evidence reuse for another point',async()=>{
  await expect(db.exec('delete from energy_sharing_point_tests')).rejects.toThrow(/permission denied/)
  await expect(save(report,companyA,'test',uid(91))).rejects.toThrow()
  for(const user of [operatorB,uid(63)]){
    await as(user)
    expect(await list()).toEqual([])
    await expect(save(report)).rejects.toThrow()
    await expect(save(report,companyB)).rejects.toThrow()
  }
  await as(operatorA)
})
it('follows point retention',async()=>{
  await db.exec('reset role; delete from energy_sharing_case_points;set role authenticated')
  expect(await list()).toEqual([])
})
