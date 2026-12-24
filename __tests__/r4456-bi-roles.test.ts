// r4456: NY.32, R5.25
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const id = (n: number) => '17400000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), user = id(2), actor = id(3)
const at = '2030-05-31T22:00:00Z'

async function shared() {
  const { rows } = await db.query(`select proname, encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex') as digest
    from pg_proc where (pronamespace='gridex_ai_purpose_sources'::regnamespace and proname='legal_scope_v1')
    or (pronamespace='gridex_network_registry_sources'::regnamespace and proname in ('current_v1','claims_v1','network_for_company_v1'))
    order by proname`)
  return rows
}
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // 176000 was merged after the collection 11 capture despite its lower number.
  const capture = JSON.parse(readFileSync('scripts/supabase-types-manifest.json','utf8'))
  if (capture.sha256==='ed3e7dad1780a5e3ad6cd14f652824779101452a604df4da6ef06b4f20bd90bb')
    await db.exec(readFileSync('supabase/migrations/20270110176000_bi_supplier_point_identity.sql','utf8'))
  const before = await shared()
  expect(before).toHaveLength(4)
  for(const name of ['20270110174500_bi_points','20270110175500_bi_network', '20270110176000_bi_supplier_point_identity','20270120492000_review_limits']) {
    await applyForwardMigration(db, name)
  }
  expect(await shared()).toEqual(before)
  console.info('BI före och efter',before)
  await db.exec(`begin; set local session_replication_role=replica;
    insert into auth.users(id,email) values ('${user}','test@bi.test');
    insert into public.user_profiles(id,email,full_name,user_status) values ('${user}','test@bi.test','Prov','active');
    insert into public.companies(id,name,status,is_active) values ('${company}','BI','active',true);
    insert into public.company_memberships(company_id,user_id,accepted_at) values ('${company}','${user}',now());
    insert into public.permissions(key,name,is_active) values ('communication.read','Läs',true),('customers.read','Kund',true) on conflict do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${user}','${company}',id,key,'allow','active',true from public.permissions where key in ('communication.read','customers.read');
    insert into public.tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values ('${company}','test',true,'2020-01-01');
    insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${company}','test','${actor}','EdielId','12345','2020-01-01');
    insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${company}','test','${actor}','energy_service_company','2020-01-01');
    commit;`)
},300000)
beforeEach(async()=>{ await db.exec('begin') })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

// Bara registersvaret simuleras i positiva fall. Aktör, läsrätter och bolag prövas i databasen.
async function networkFixture() {
  for (const fn of ['network_for_company_v1','bi_network_for_company_v1'])
    await db.exec(`create or replace function gridex_network_registry_sources.${fn}(c uuid, network_id text, env text)
    returns jsonb language sql as $$
    select jsonb_build_object('status','authorized','basis',jsonb_build_object('companyId','${company}',
      'networkEdielId','54321','environment','test','validFrom','2020-01-01','validUntil','2031-01-01'))
    $$;`)
}
async function read(recipient='12345',network='54321',date=at,environment='test',role='DGI') {
  await db.exec('set local role service_role')
  const result = await db.query<{basis:unknown}>(`select public.gridex_bi_reconciliation_role_v2($1,$2,$3,$4,$5,$6,$7,'[{"area":"AAA","point":"P1","agency":"89"}]') as basis`,
    [company,user,environment,recipient,network,date,role])
  await db.exec('reset role')
  return result.rows[0].basis
}
it('kräver även nätets aktuella registerkälla',async()=>{ expect(await read()).toBeNull() })
it('DGI kan prövas för BI men inte som leverantör i AI',async()=>{
  await networkFixture()
  expect(await read()).toMatchObject({actorId:actor,companyId:company,roles:['energy_service_company'],network:'54321',recipient:'12345'})
  await expect(db.query(`select gridex_ai_processing.header_tenant_basis_v1($1,'test','12345')`,[company])).rejects.toThrow('ai_bi_header_supplier_tenant_mismatch')
})
it('DDQ gäller också, en avslutad roll får inte följa med',async()=>{
  await networkFixture()
  await db.exec(`set local session_replication_role=replica;
    insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${company}','test','${actor}','electricity_supplier','2020-01-01');
    update public.tenant_actor_roles set valid_to='${at}' where role_code='energy_service_company';`)
  expect(await read('12345','54321',at,'test','DDQ')).toMatchObject({roles:['electricity_supplier']})
})
it('isolerar miljö, datum, avsändare och juridisk mottagare',async()=>{
  await networkFixture()
  expect(await read('11223')).toBeNull()
  expect(await read('12345','55555')).toBeNull()
  expect(await read('12345','54321',at,'production')).toBeNull()
  expect(await read('12345','54321','2032-05-31T22:00:00Z')).toBeNull()
})
it('stoppar handläggare utan kundläsning',async()=>{
  await db.exec("set local session_replication_role=replica; update public.user_permissions set is_active=false where permission_key='customers.read'")
  await expect(read()).rejects.toThrow('ediel_tenant_actor_forbidden')
})
it('saknar publik körbehörighet',async()=>{
  await db.exec('set local role authenticated')
  await expect(db.query('select public.gridex_bi_reconciliation_role_v2(null,null,null,null,null,null,null,null)')).rejects.toThrow('permission denied')
})

async function binding(role:string, tenant=company) {
  await db.exec('set local role service_role')
  const result = await db.query<{basis:unknown}>(`select public.gridex_bi_reconciliation_role_v2($1,$2,'test','12345','54321',$3,$4,$5) as basis`,
    [tenant,user,at,role,JSON.stringify([{area:'AAA',point:'P1',agency:'89'}])])
  await db.exec('reset role')
  return result.rows[0].basis
}
it('DGI börjar på giltighetsdagen, DDQ får inte ärva rollen eller tillståndet',async()=>{
  await db.exec(`set local session_replication_role=replica;
    update public.tenant_actor_roles set valid_from='${at}' where company_id='${company}';`)
  expect(await binding('DGI')).toBeNull()
  await db.exec(`create or replace function gridex_network_registry_sources.bi_network_for_company_v1(c uuid, network_id text, env text)
    returns jsonb language sql as $$
    select jsonb_build_object('status','authorized','basis',jsonb_build_object('companyId','${company}',
      'networkEdielId','54321','environment','test','validFrom','2020-01-01','validUntil','2031-01-01'))
    $$;`)
  expect(await binding('DGI')).toMatchObject({roles:['energy_service_company'],allowed:[]})
  expect(await binding('DDQ')).toBeNull()
  await expect(db.query(`select gridex_ai_processing.header_tenant_basis_v1($1,'test','12345')`,[company])).rejects.toThrow('ai_bi_header_supplier_tenant_mismatch')
})
it('DDQ får eget svar även om DGI upphör på giltighetsdagen',async()=>{
  await networkFixture()
  await db.exec(`set local session_replication_role=replica;
    insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${company}','test','${actor}','electricity_supplier','2020-01-01');`)
  expect(await binding('DDQ')).toMatchObject({roles:['electricity_supplier','energy_service_company'],allowed:[]})
  await db.exec(`insert into gridex_correction_process.epochs(table_name) values ('metering_points'),('customer_supply_periods') on conflict do nothing;
    insert into public.metering_points(company_id,id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
      values ('${company}','${id(51)}','${id(52)}','P1','54321','AAA');
    insert into public.customer_supply_periods(company_id,id,customer_id,metering_point_id,start_date)
      values ('${company}','${id(53)}','${id(54)}','${id(51)}','2030-06-01');
    create or replace function gridex_received_sources.supply_period_source_basis_v1(
      p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz) returns jsonb language sql as $$
      select jsonb_build_object('qualified',true,'legalActorId','${actor}','initialSourceMessageId','${id(55)}',
        'dsoEdielId','54321','sourceObjects','[{"point":"P1","identityAgency":"89","gridArea":"AAA"}]'::jsonb)
        where p_period_id='${id(53)}' and p_company_id='${company}' and p_start='${at}' and p_end=p_start+interval '1 day'
    $$;
    insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload)
      values ('${id(55)}','${company}','test','inbound','PRODAT','Z04','received','TEST');`)
  await db.exec(`update public.tenant_actor_roles set valid_to='${at}' where role_code='energy_service_company'`)
  expect(await binding('DGI')).toBeNull()
  expect(await binding('DDQ')).toMatchObject({roles:['electricity_supplier'],allowed:[0]})
  // BI ska jämföra den identifierare som användes i Ediel, även när
  // mätpunkten också har ett annat internt id. Det äldre fältet får
  // inte ersätta en avvikande Ediel-identitet.
  await db.exec(`update public.metering_points set metering_point_id='internal',
    meter_point_id='legacy',ediel_metering_point_id='P1' where id='${id(51)}'`)
  expect(await binding('DDQ')).toMatchObject({roles:['electricity_supplier'],allowed:[0]})
  await db.exec(`update public.metering_points set meter_point_id='P1',
    ediel_metering_point_id='OTHER' where id='${id(51)}'`)
  expect(await binding('DDQ')).toMatchObject({roles:['electricity_supplier'],allowed:[]})
  await expect(binding('DDQ',id(44))).rejects.toThrow()
})

it('has no unbounded legacy service entry', async()=>{
  expect((await db.query("select to_regprocedure('public.gridex_bi_reconciliation_role_v1(uuid,uuid,text,text,text,timestamptz)') old")).rows).toEqual([{old:null}])
})
it.each(['DDQ','DGI'])('checks row count before graph lock for %s',async role=>{
  await db.exec(`create or replace function gridex_ediel_ack_replay.lock_current_graph_v2()
    returns void language plpgsql as $$ begin raise exception 'lock attempted'; end $$; set local role service_role`)
  const check=(length:number)=>db.query(`select public.gridex_bi_reconciliation_role_v2($1,$2,'test','12345','54321',$3,$4,$5) basis`,
    [company,user,at,role,JSON.stringify(Array(length).fill({point:'P1',area:'AAA',agency:'89'}))])
  expect((await check(501)).rows).toEqual([{basis:null}])
  await expect(check(500)).rejects.toThrow('lock attempted')
})
