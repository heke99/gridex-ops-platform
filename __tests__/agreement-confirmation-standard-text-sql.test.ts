// The standard text "Avtalsbekräftelse" belongs to every contract, also an AB's, and says nothing about
// the right of withdrawal in its new version. Locked versions are never changed.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const file = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const ddl = (table: string) => schema.match(new RegExp(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, 's'))![0]
const functionOf = (sql: string, name: string) => sql.match(new RegExp(String.raw`create or replace function public\.${name}\(.*?\nend \$\$;`, 's'))![0]
const versions = file('20261224911000_legal_text_version_identity_and_audit.sql')
const [oldText] = file('20260716223000_legal_defaults_readiness_and_profile_repair.sql').match(/Avtalsbekräftelsen ska minst innehålla:[\s\S]*?(?=\$gridex\$)/)!
const newer = readdirSync('supabase/migrations').filter((name) => name.endsWith('_agreement_confirmation_text_without_withdrawal.sql'))

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
    set check_function_bodies = on;
    ${ddl('legal_templates')} ${ddl('legal_template_versions')} ${ddl('audit_logs')}
    ${['gridex_legal_text_audit_v1', 'gridex_publish_legal_template_version', 'gridex_create_legal_template_version'].map((name) => functionOf(versions, name)).join('\n')}
    create function refuse() returns trigger language plpgsql as $$ begin
      if old.locked_at is not null then raise exception 'immutable_version_locked'; end if; return new; end $$;
    create trigger locked before update or delete on legal_template_versions for each row execute function refuse();
    insert into legal_templates (module_key, name) values ('agreement_confirmation', 'Avtalsbekräftelse');`)
  await add(2, oldText)
})
afterEach(async () => { await db.close() })

const add = (number: number, body: string) => db.query(`insert into legal_template_versions (legal_template_id, version_number, version_label, title, body, content_sha256, status, published_at, locked_at)
  select id, $1::int, 'v' || $1::int, 'Avtalsbekräftelse', $2, md5($2), 'published', now(), now() from legal_templates`, [number, body])
const migrate = async () => { for (const name of newer) await db.exec(file(name)) }
const rows = async () => (await db.query<{ version_number: number; body: string; status: string; locked: boolean; variables: string[] }>(
  'select version_number, body, status, locked_at is not null as locked, variables from legal_template_versions order by 1')).rows

it('a new published and locked version without the withdrawal sentence; the earlier one is unchanged; repeatable', async () => {
  await migrate()
  await migrate()
  const [old, current, ...more] = await rows()
  expect(more).toEqual([])
  expect(old.body).toBe(oldText)
  expect(current).toMatchObject({ version_number: 3, status: 'published', locked: true, variables: ['customer_service_email', 'legal_name'] })
  expect(current.body).not.toMatch(/ånger|ångra/i)
  expect(current.body).toBe(oldText.replace('versioner och hash samt särskild information om ångerrätt när den gäller.', 'versioner och hash.'))
  expect((await db.query('select action from audit_logs')).rows.length).toBeGreaterThan(0)
})

it('leaves a newer text that the platform has written itself', async () => {
  await add(3, 'Plattformens egen text')
  await migrate()
  expect((await rows()).map((row) => row.version_number)).toEqual([2, 3])
})
