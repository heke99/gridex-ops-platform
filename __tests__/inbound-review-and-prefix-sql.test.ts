// PROD-11 och PROD-155: de verkliga funktionerna ur schemafilen, före och efter migreringen.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20270120679451_inbound_review_overdue_and_prefix_lock.sql', 'utf8')
const COMPANY = '10000000-0000-4000-8000-000000000001', OTHER = '10000000-0000-4000-8000-000000000002', NEW = '10000000-0000-4000-8000-000000000003'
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
  await db.exec(definition('canonical_run_architecture_reconciliation') + definition('gridex_update_company_and_rebuild_legal_profile'))
})
afterAll(() => db.close())
const overdue = async (company: string) => {
  await db.exec('delete from findings')
  await db.query('select canonical_run_architecture_reconciliation($1)', [company])
  return Number((await db.query<{ n: number }>("select n from findings where key='manual-review-over-sla'")).rows[0].n)
}
const save = (company: string, input: object) => db.query('select gridex_update_company_and_rebuild_legal_profile($1,null,$2)', [company, JSON.stringify(input)])
const prefix = async (company: string) => (await db.query<{ p: string }>('select customer_number_prefix p from companies where id=$1', [company])).rows[0].p

it('räknar passerade frister för inkommande meddelanden och nekar byte av prefix när kunder finns', async () => {
  // Schemafilen uppdateras vid exporten. Före den är felet synligt här.
  if (!schema.includes('Kundnummerprefix kan inte ändras efter att bolaget har fått kunder.')) {
    expect(await overdue(COMPANY)).toBe(1)
    await save(COMPANY, { customer_number_prefix: 'FEL' })
    expect(await prefix(COMPANY)).toBe('FEL')
    await save(COMPANY, { customer_number_prefix: 'ETT' })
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
it('avbryter i stället för att ändra en okänd version av funktionen', async () => {
  await expect(db.exec(migration.replaceAll('$old$', '$old$okänd'))).rejects.toThrow('text_changed')
})
