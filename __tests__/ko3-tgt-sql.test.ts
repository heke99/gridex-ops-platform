import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const insert = (company: string, type = 'tgt_test') => db.query<{ id: string }>(
  "insert into ediel_test_runs(company_id, environment_type, test_suite, role_code, test_case_code, status) values ($1,$2,'PRODAT','supplier','1','running') returning id", [company, type])
const load = async (id: string) => (await db.query('select source from ediel_test_run_data where run_id=$1', [id])).rows

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create schema gridex_private;
    create table companies(id uuid primary key);
    insert into companies values ('${a}'), ('${b}');
    create table platform_table_classification(table_name text primary key, kind text, rationale text, null_company_meaning text, classified_by text);
    create table ediel_test_runs(id uuid primary key default gen_random_uuid(), company_id uuid, environment_type text, test_suite text, role_code text, test_case_code text, status text, unique(company_id,id));
    create table ediel_tgt_test_data(id uuid default gen_random_uuid(), company_id uuid, test_suite text, role_code text, test_case_code text,
      is_active boolean, updated_at timestamptz default now(), title text, source_note text, raw_text text, parsed_payload jsonb, unique(test_suite,role_code,test_case_code));
    insert into ediel_test_runs(company_id,environment_type,test_suite,role_code,test_case_code,status) values ('${a}','agt_test','PRODAT','supplier','1','passed');
  `)
  await db.exec(readFileSync('supabase/migrations/20270120680380_tgt_run_data.sql', 'utf8'))
}, 30_000)
afterAll(async () => { await db.close() })

it('PROD-166 fångar versionen och avvisar inaktiva underlag atomiskt utan att ändra äldre godkännanden', async () => {
  const empty = (await insert(a)).rows[0]
  await db.exec(`insert into ediel_tgt_test_data(company_id,test_suite,role_code,test_case_code,is_active,raw_text,parsed_payload)
    values ('${a}','PRODAT','supplier','1',true,'Första','{"title":"Första"}')`)
  const first = (await insert(a)).rows[0]
  await db.exec(`update ediel_tgt_test_data set is_active=false, raw_text='Andra', parsed_payload='{"title":"Andra"}'`)
  await expect(insert(a)).rejects.toThrow('ediel_tgt_data_inactive')
  expect(await load(empty.id)).toEqual([{ source: null }])
  expect(await load(first.id)).toMatchObject([{ source: { raw_text: 'Första', parsed_payload: { title: 'Första' } } }])
  expect((await db.query("select status from ediel_test_runs where status='passed'")).rows).toEqual([{ status: 'passed' }])
  expect((await db.query('select id from ediel_test_runs')).rows).toHaveLength(3)
  expect(await load((await insert(b)).rows[0].id)).toEqual([{ source: null }])
  await db.exec('update ediel_tgt_test_data set is_active=true, company_id=null')
  expect(await load((await insert(b, 'agt_test')).rows[0].id)).toMatchObject([{ source: { raw_text: 'Andra' } }])
  expect(await load((await insert(b, 'production')).rows[0].id)).toEqual([])
})

it('PROD-166 tillåter enbart tjänsterollen att läsa, inga direkta skrivningar eller anrop', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows } = await db.query(`select
      has_table_privilege($1,'ediel_test_run_data','select') as read,
      has_table_privilege($1,'ediel_test_run_data','insert,update,delete') as write,
      has_function_privilege($1,'gridex_private.capture_ediel_test_run_data()','execute') as execute`, [role])
    expect(rows).toEqual([{ read: role === 'service_role', write: false, execute: false }])
  }
})
