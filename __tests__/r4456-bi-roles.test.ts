// r4456: NY.32, R5.25
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const id = (n: number) => '17400000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), user = id(2), actor = id(3)
const at = '2030-05-31T22:00:00Z'

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(readFileSync('supabase/migrations/20270110174000_bi_roles.sql','utf8'))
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
  await db.exec(`create or replace function gridex_network_registry_sources.network_for_company_v1(c uuid, network_id text, env text)
    returns jsonb language sql as $$
    select jsonb_build_object('status','authorized','basis',jsonb_build_object('companyId','${company}',
      'networkEdielId','54321','environment','test','validFrom','2020-01-01','validUntil','2031-01-01'))
    $$;`)
}
async function read(recipient='12345',network='54321',date=at,environment='test') {
  await db.exec('set local role service_role')
  const result = await db.query<{basis:unknown}>(`select public.gridex_bi_reconciliation_role_v1($1,$2,$3,$4,$5,$6) as basis`,
    [company,user,environment,recipient,network,date])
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
  expect(await read()).toMatchObject({roles:['electricity_supplier']})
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
  await expect(db.query('select public.gridex_bi_reconciliation_role_v1(null,null,null,null,null,null)')).rejects.toThrow('permission denied')
})
