// PROD-11, PROD-155 och behörighet att ändra bolaget: de verkliga funktionerna ur schemafilen, före och efter migreringen.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20270120679451_inbound_review_overdue_and_prefix_lock.sql', 'utf8')
const COMPANY = '10000000-0000-4000-8000-000000000001', OTHER = '10000000-0000-4000-8000-000000000002', NEW = '10000000-0000-4000-8000-000000000003'
const ADMIN = '20000000-0000-4000-8000-000000000001', MANAGER = '20000000-0000-4000-8000-000000000002', READER = '20000000-0000-4000-8000-000000000003'
const DENIED = '20000000-0000-4000-8000-000000000004', NOBODY = '20000000-0000-4000-8000-000000000005'
function definition(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  const tag = /AS (\$[a-z_]*\$)/i.exec(schema.slice(start))![1]
  const body = schema.indexOf(tag, start) + tag.length
  return `${schema.slice(start, schema.indexOf(tag, body) + tag.length)};`
}
const columns = (table: string) => {
  const start = schema.indexOf(`CREATE TABLE public.${table} (`)
  return schema.slice(start, schema.indexOf('\n);', start)).split('\n').slice(1)
    .map((line) => /^ {4}([a-z_0-9]+) ([a-z ]+(?:\[\])?)/.exec(line)).filter((found) => found && found[1] !== 'CONSTRAINT')
    .map((found) => `${found![1]} ${found![2].replace(/ (DEFAULT|NOT NULL).*| not null.*/i, '').trim()}`).join(',')
}
let db: PGlite
beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(`set check_function_bodies=off;
    create table companies(${columns('companies')}, primary key(id));
    create table customers(id uuid, company_id uuid);
    create table customer_operation_jobs(company_id uuid,status text,review_resolved_at timestamptz,review_sla_due_at timestamptz);
    create table inbound_processing_jobs(company_id uuid,status text,review_resolved_at timestamptz,review_sla_due_at timestamptz,review_owner text,review_reason text);
    create table findings(company_id uuid,key text,n bigint);
    create function canonical_set_architecture_finding(a uuid,b text,c text,d text,e text,f bigint,g text,h text,i text) returns void language sql as 'insert into findings values(a,b,f)';
    create function gridex_normalize_country_code(a text,b text) returns text language sql as 'select coalesce(a,b)';
    create function gridex_normalize_swedish_organization_number(a text) returns text language sql as 'select a';
    create function gridex_normalize_postal_code(a text,b text) returns text language sql as 'select a';
    create function gridex_rebuild_company_legal_profile(a uuid,b uuid,c boolean) returns jsonb language sql as $$select '{}'::jsonb$$;
    insert into companies(id,name,customer_number_prefix) values('${COMPANY}','Ett','ETT'),('${OTHER}','Två','TVA'),('${NEW}','Tre','TRE');
    insert into customers values(gen_random_uuid(),'${COMPANY}');
    insert into customer_operation_jobs values('${COMPANY}','needs_review',null,now()-interval '1 day');
    insert into inbound_processing_jobs values('${COMPANY}','manual_review',null,now()-interval '1 day','a','b'),
      ('${COMPANY}','manual_review',now(),now()-interval '1 day','a','b'),('${COMPANY}','manual_review',null,now()+interval '1 day','a','b'),
      ('${COMPANY}','queued',null,now()-interval '1 day','a','b'),('${OTHER}','manual_review',null,now()-interval '1 day','a','b');`)
  const tables = ['admin_users', 'user_profiles', 'user_roles', 'roles', 'permissions', 'role_permissions', 'company_memberships', 'user_permissions', 'user_permission_overrides']
  await db.exec(`create schema auth; create table auth.users(id uuid, deleted_at timestamptz, banned_until timestamptz, email_confirmed_at timestamptz);
    ${tables.map((table) => `create table ${table}(${columns(table)});`).join('\n')}`)
  for (const name of ['gridex_normalize_platform_role', 'gridex_get_user_permissions_in_company', 'canonical_actor_is_platform_admin', 'gridex_actor_has_company_permission']) await db.exec(definition(name))
  await db.exec(`insert into auth.users(id,email_confirmed_at) select unnest(array['${ADMIN}','${MANAGER}','${READER}','${DENIED}','${NOBODY}']::uuid[]),now();
    insert into user_profiles(id,user_status) select id,'active' from auth.users;
    insert into admin_users(user_id,role,is_active) values('${ADMIN}','platform_admin',true);
    insert into permissions(id,key,is_active) values('30000000-0000-4000-8000-000000000001','users.write',true),('30000000-0000-4000-8000-000000000002','customers.read',true);
    insert into roles(id,key,is_active) values('40000000-0000-4000-8000-000000000001','company_admin',true),('40000000-0000-4000-8000-000000000002','support',true);
    insert into role_permissions(role_id,permission_id) values('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001'),('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002');
    insert into company_memberships(user_id,company_id,status,is_active) select unnest(array['${MANAGER}','${READER}','${DENIED}']::uuid[]),'${COMPANY}','active',true;
    insert into user_roles(user_id,company_id,role_id,status,is_active) values('${MANAGER}','${COMPANY}','40000000-0000-4000-8000-000000000001','active',true),
      ('${DENIED}','${COMPANY}','40000000-0000-4000-8000-000000000001','active',true),('${READER}','${COMPANY}','40000000-0000-4000-8000-000000000002','active',true);
    insert into user_permissions(user_id,company_id,permission_key,effect,status,is_active) values('${DENIED}','${COMPANY}','users.write','deny','active',true);
    create table audit_logs(actor_user_id uuid,company_id uuid,entity_type text,entity_id uuid,action text,new_values jsonb,metadata jsonb);`)
  await db.exec(definition('canonical_run_architecture_reconciliation') + definition('gridex_update_company_and_rebuild_legal_profile'))
})
afterAll(() => db.close())
const overdue = async (company: string) => {
  await db.exec('delete from findings')
  await db.query('select canonical_run_architecture_reconciliation($1)', [company])
  return Number((await db.query<{ n: number }>("select n from findings where key='manual-review-over-sla'")).rows[0].n)
}
const save = (company: string, input: object, actor: string | null = ADMIN) => db.query('select gridex_update_company_and_rebuild_legal_profile($1,$2,$3)', [company, actor, JSON.stringify(input)])
const companyName = async (company: string) => (await db.query<{ n: string }>('select name n from companies where id=$1', [company])).rows[0].n
const prefix = async (company: string) => (await db.query<{ p: string }>('select customer_number_prefix p from companies where id=$1', [company])).rows[0].p

it('räknar passerade frister för inkommande meddelanden och nekar byte av prefix när kunder finns', async () => {
  // Schemafilen uppdateras vid exporten. Före den är felet synligt här.
  if (!schema.includes('Kundnummerprefix kan inte ändras efter att bolaget har fått kunder.')) {
    expect(await overdue(COMPANY)).toBe(1)
    await save(COMPANY, { customer_number_prefix: 'FEL' })
    expect(await prefix(COMPANY)).toBe('FEL')
    await save(COMPANY, { customer_number_prefix: 'ETT' })
    // Före rättningen kunde en person utan koppling till bolaget ändra det.
    await save(OTHER, { name: 'Fel person' }, MANAGER)
    expect(await companyName(OTHER)).toBe('Fel person')
    await db.exec(migration)
  }
  expect(await overdue(COMPANY)).toBe(2)
  expect(await overdue(OTHER)).toBe(1)
  expect(await overdue(NEW)).toBe(0)

  await expect(save(COMPANY, { customer_number_prefix: 'NYTT' })).rejects.toThrow('Kundnummerprefix kan inte ändras')
  expect(await prefix(COMPANY)).toBe('ETT')
  // Samma prefix och andra uppgifter går att spara. Ett bolag utan kunder får byta.
  await save(COMPANY, { customer_number_prefix: 'ett', name: 'Nytt namn' })
  await save(NEW, { customer_number_prefix: 'NYTT' })
  expect(await prefix(NEW)).toBe('NYTT')
})
it('låter bara den som får hantera bolaget ändra uppgifterna', async () => {
  const before = await companyName(OTHER)
  const missing = '10000000-0000-4000-8000-00000000000f'
  for (const [company, actor] of [[OTHER, MANAGER], [missing, MANAGER], [COMPANY, READER], [COMPANY, DENIED], [COMPANY, NOBODY], [COMPANY, null], [COMPANY, missing]] as const) {
    await expect(save(company, { name: 'Otillåtet' }, actor)).rejects.toMatchObject({ code: '42501', message: 'company_profile_actor_not_authorized' })
  }
  expect(await companyName(OTHER)).toBe(before)
  await save(COMPANY, { name: 'Ändrat av bolaget' }, MANAGER)
  expect(await companyName(COMPANY)).toBe('Ändrat av bolaget')
  await save(OTHER, { name: 'Ändrat av plattformen' }, ADMIN)
  expect(await companyName(OTHER)).toBe('Ändrat av plattformen')
})
it('avbryter i stället för att ändra en okänd version av funktionen', async () => {
  await expect(db.exec(migration.replaceAll('$old$', '$old$okänd'))).rejects.toThrow('text_changed')
})
