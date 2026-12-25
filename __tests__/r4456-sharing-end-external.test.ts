// r4456: GD1, GD2, GD3, GD4, GD5, GD6, NY.66, SV.10
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1,3,5,7]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) },
    ['ediel.energy_sharing.manage'])
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await applyForwardMigration(db,'20261229100000_ediel_production_company_settings')
  await applyForwardMigration(db,'20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient')
  await applyForwardMigration(db,'20270120409999_energy_sharing_pair_reviews')
  await applyForwardMigration(db,'20270120410002_sharing_review_reason')
  await applyForwardMigration(db,'20270120410003_energy_sharing_end_date')
  await applyForwardMigration(db,'20270120410004_energy_sharing_external_supplier')
  await db.exec(`grant usage on schema auth to authenticated;
    create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $$
      select '2027-03-01 11:00Z'::timestamptz $$;`)
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    for (const n of [1,2,3,5,6,7]) await tx.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${id(n+20)}','${id(n)}','K-${n}'),('${id(n+80)}','${id(n)}','M-${n}');
      insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id) values
        ('${id(n+40)}','${id(n)}','${id(n+20)}',gen_random_uuid(),'735000000000000001','735000000000000001'),
        ('${id(n+50)}','${id(n)}','${id(n+80)}',gen_random_uuid(),'735000000000000002','735000000000000002');
      insert into public.energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,sharing_start_date,confirmed_at,created_by)
       values ('${id(n+30)}','${id(n)}','${id(n+20)}','735000000000000001','bekraftad','2027-01-02','2027-01-01','2027-01-03','${id(n+10)}');
      insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values
       ('${id(n+60)}','${id(n)}','${id(n+30)}','735000000000000001','inmatning',0.8,'2027-01-01','${id(n+10)}'),
       ('${id(n+70)}','${id(n)}','${id(n+30)}','735000000000000002','uttag',0.6,'2027-01-01','${id(n+10)}');`)
  })
},300_000)
afterAll(async () => db?.close())
const checks = { GD1:true, GD2:true, GD3:true, GD4:true, GD5:true, GD6:true }
const base = { share:'0.3',validFrom:'2027-01-01',validTo:'2027-02-28',networkStart:'2026-01-01',requestDay:'2027-01-03',
  decisionReason:'Ny anmälan styrker fördelningen',evidenceReference:'Granskad handling A',checks,revoked:false }
async function asUser<T>(actor: number, sql: string, params: unknown[] = []) {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({ sub:id(actor),role:'authenticated' })])
    await tx.exec('set local role authenticated')
    return (await tx.query<{r:T}>(sql,params)).rows[0].r
  })
}
const save = (n: number, target = id(n+70)) =>
  asUser<string>(n+10,'select public.gridex_record_energy_sharing_pair_v1($1,$2,$3,$4,$5) r',
    [id(n),id(n+30),id(n+60),target,JSON.stringify(base)])
const read = async (n: number, on = '2027-01-04',target = id(n+70)) =>
  (await db.query<{ r: unknown }>('select gridex_production_settings.sharing_review_v1($1,$2,$3,$4,$5) r',
    [id(n),id(n+30),id(n+60),target,on])).rows[0].r

const end = (n:number, day:string|null, actor = n+10) => asUser(actor,
  'select public.gridex_energy_sharing_end_v1($1,$2,$3,$4) r',[id(n),id(n+30),day,'Avslut'])
const external = (n:number,point:string,evidence='Anmälan 14',actor=n+10) => asUser<string>(actor,
  "select public.gridex_energy_sharing_add_external_v1($1,$2,$3,0.2,'2027-01-01',null,$4) r",[id(n),id(n+30),point,evidence])

it('requires a final day even through the previous transition path', async () => {
  await expect(asUser(11,"select public.gridex_energy_sharing_transition_v1($1,$2,'avslutad',null) r",
    [id(1),id(31)])).rejects.toThrow('energy_sharing_end_date_required')
  await expect(end(1,null)).rejects.toThrow('energy_sharing_end_date_required')
  await expect(end(1,'2026-12-31')).rejects.toThrow('energy_sharing_end_date_required')
  await expect(end(1,'2027-01-08',12)).rejects.toThrow('energy_sharing_forbidden')
})

it('preserves reviewed days through the inclusive end but never reactivates a stale review', async () => {
  const reviewId = await save(1)
  await save(2)
  await db.query("update energy_sharing_cases set updated_at=updated_at+interval '1 second' where id=$1",[id(32)])
  expect(await end(1,'2027-01-08')).toMatchObject({ caseId:id(31),from:'bekraftad',to:'avslutad',lastDay:'2027-01-08' })
  expect(await read(1)).toMatchObject({ reviewId,share:'0.3' })
  expect(await read(1,'2027-01-08')).toMatchObject({ reviewId })
  expect(await read(1,'2027-01-09')).toBeNull()
  await end(2,'2027-01-12')
  expect(await read(2)).toBeNull()
  await expect(end(1,'2027-01-20')).rejects.toThrow('energy_sharing_transition_invalid')
})

it('registers a declared external recipient without adding a customer, supplier role or consumption', async () => {
  const recipient='735000000000000003'
  await expect(external(3,recipient,' ',13)).rejects.toThrow('energy_sharing_external_invalid')
  await expect(external(3,recipient,'Beslut',12)).rejects.toThrow('energy_sharing_forbidden')
  await expect(external(3,'735000000000000002')).rejects.toThrow('energy_sharing_external_conflict')
  const target=await external(3,recipient)
  expect(await read(3,'2027-01-02',target)).toBeNull()
  const reviewId=await save(3,target)
  expect(await read(3,'2027-01-02',target)).toMatchObject({reviewId,share:'0.3',external:true})
  expect((await db.query('select 1 from metering_points where company_id=$1 and ediel_metering_point_id=$2',[id(3),recipient])).rows).toEqual([])
  await end(3,'2027-01-18')
  expect(await read(3,'2027-01-18',target)).toMatchObject({reviewId,external:true})
  expect(await read(3,'2027-01-19',target)).toBeNull()
  await expect(external(3,'735000000000000004')).rejects.toThrow('energy_sharing_case_closed')
})

it('10.6 kräver särskild behörighet i rätt bolag för skyddad kund vid avslut och extern mottagare',async()=>{
  const owners = [5,6,7]
  const recipient='735000000000000003'
  await db.exec(`begin;set local session_replication_role=replica;
    insert into public.customer_protected_identities(company_id,customer_id)
      values ${owners.map(n=>"('"+id(n)+"','"+id(n+20)+"')").join(',')};commit`)
  for (const n of owners) {
    await expect(external(n,recipient)).rejects.toThrow('protected_customer_handler_required')
    await expect(end(n,'2027-01-18')).rejects.toThrow('protected_customer_handler_required')
  }
  for(const n of owners) {
    await db.exec(`begin;set local session_replication_role=replica;
      insert into public.permissions(key,name,is_active) values ('customers.protected_identity.manage','Skyddad kund',true) on conflict do nothing;
      insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${id(n+10)}','${id(n)}',id,key,'allow','active',true from public.permissions where key='customers.protected_identity.manage';
      commit`)
    const next = n === 7 ? 5 : n+1
    await expect(external(next,recipient,'Anmälan 14',n+10)).rejects.toThrow('energy_sharing_forbidden')
    await expect(end(next,'2027-01-18',n+10)).rejects.toThrow('energy_sharing_forbidden')
    expect((await db.query('select status from energy_sharing_cases where company_id=$1 and id=$2',[id(n),id(n+30)])).rows)
      .toEqual([{status:'bekraftad'}])
    expect((await db.query('select id from energy_sharing_case_points where company_id=$1 and case_id=$2 and metering_point_id=$3',
      [id(n),id(n+30),recipient])).rows).toEqual([])
    const target=await external(n,recipient)
    expect((await db.query('select company_id,case_id from energy_sharing_case_points where id=$1',[target])).rows)
      .toEqual([{company_id:id(n),case_id:id(n+30)}])
    expect(await end(n,'2027-01-18')).toMatchObject({caseId:id(n+30),to:'avslutad',lastDay:'2027-01-18'})
  }
},120_000)
