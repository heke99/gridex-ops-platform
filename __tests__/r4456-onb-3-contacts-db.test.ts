// r4456: NY.56
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const [a, b, gridex, actor] = [1, 2, 3, 4].map(id)
const db = new PGlite()
beforeAll(async () => {
  await db.exec(`
    SET check_function_bodies = on;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    CREATE TABLE public.audit_logs(company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, metadata jsonb);
    INSERT INTO public.companies VALUES ('${a}'), ('${b}'), ('${gridex}');
    INSERT INTO auth.users VALUES ('${actor}');
  `)
  await db.exec(readFileSync('supabase/migrations/20270110030000_agent_contacts.sql', 'utf8'))
})
beforeEach(async () => { await db.exec('BEGIN; SET LOCAL ROLE service_role') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db.close() })

const save = (company: string, type: string, name: string, email = 'kontakt@example.test') =>
  db.query('SELECT public.gridex_admin_save_ediel_contact_v1($1,$2,$3,$4,$5)', [company,type,name,email,actor])
const read = async (company: string, type: string) => (await db.query(
  'SELECT contact_name,contact_email,updated_by FROM public.ediel_contact_profiles WHERE company_id=$1 AND recipient_type=$2',
  [company,type])).rows

it('ändrar bara vald kontakt för valt bolag och hämtar aldrig från Gridex', async () => {
  await save(gridex,'Nätföretag','Gridex')
  await save(b,'Nätföretag','B')
  expect(await read(a,'Nätföretag')).toEqual([])
  await save(a,'Nätföretag','A')
  await save(a,'Annan mottagare','A2')
  await save(a,' Nätföretag ',' Ny A ','a@example.test')
  expect(await read(a,'Nätföretag')).toEqual([{contact_name:'Ny A',contact_email:'a@example.test',updated_by:actor}])
  expect(await read(a,'Annan mottagare')).toMatchObject([{contact_name:'A2'}])
  expect(await read(b,'Nätföretag')).toMatchObject([{contact_name:'B'}])
  expect(await read(gridex,'Nätföretag')).toMatchObject([{contact_name:'Gridex'}])
  await db.exec('RESET ROLE')
  expect((await db.query('SELECT company_id FROM audit_logs WHERE company_id=$1',[a])).rows).toHaveLength(3)
})

it.each([[' ','A','a@example.test'],['Nätföretag','A\nB','a@example.test'],['Nätföretag','A','a@']])(
  'stoppar ofullständig eller ogiltig kontakt %s %s %s', async (type,name,email) => {
    await expect(save(a,type,name,email)).rejects.toMatchObject({code:'23514'})
  })

for (const role of ['anon','authenticated']) {
  it('nekar läsning som ' + role, async () => {
    await db.exec('SET LOCAL ROLE ' + role)
    await expect(read(a,'Nätföretag')).rejects.toMatchObject({code:'42501'})
  })
  it('nekar registrering som ' + role, async () => {
    await db.exec('SET LOCAL ROLE ' + role)
    await expect(save(a,'Nätföretag','A')).rejects.toMatchObject({code:'42501'})
  })
}
