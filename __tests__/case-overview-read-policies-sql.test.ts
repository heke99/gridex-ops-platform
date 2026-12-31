// Bolaget prövas en gång per fråga i fem läsregler. Provet visar att varje person ser exakt samma rader före och efter.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'

const MIGRATION = readFileSync('supabase/migrations/20270120679901_case_read_policies_once_per_query.sql', 'utf8')
// Reglerna som de var före migreringen, så att provet jämför samma sak även när schemafilen har den nya texten.
const PER_ROW = `(select public.gridex_user_is_platform_admin()) or ((company_id is not null) and public.gridex_can_read_company(company_id))`
const BEFORE = `alter policy gridex_db1_customer_operation_tasks_select on public.customer_operation_tasks using (${PER_ROW});
  alter policy gridex_db1_grid_owner_data_requests_select on public.grid_owner_data_requests using (${PER_ROW});
  alter policy gridex_db1_outbound_requests_select on public.outbound_requests using (${PER_ROW});
  alter policy customer_operation_events_tenant_read on public.customer_operation_events using (public.gridex_user_is_platform_admin() or ((visibility = 'tenant') and public.gridex_can_read_company(company_id)));
  alter policy customer_operation_jobs_tenant_read on public.customer_operation_jobs using (public.gridex_user_is_platform_admin() or public.gridex_can_read_company(company_id));`
const uid = (group: string, number: number) => `${group.padEnd(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`
const A = uid('aa', 1), B = uid('bb', 1), OWNER_A = uid('aa', 10), OWNER_B = uid('bb', 10), KEEPER_A = uid('aa', 11), SUPER = uid('cc', 10)
const ANNA = uid('aa', 20), HIDDEN = uid('aa', 21), BO = uid('bb', 20)
const TABLES = ['customer_operation_tasks', 'grid_owner_data_requests', 'outbound_requests', 'customer_operation_events', 'customer_operation_jobs']
let db: PGlite

async function rows(user: string | null, table: string): Promise<string> {
  const role = user ? 'authenticated' : 'anon'
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(user ? { role, sub: user, aud: role, aal: 'aal2', session_id: user } : { role })])
    await db.exec(`set local role ${role}`)
    return (await db.query<{ id: string }>(`select id from public.${table} order by id`)).rows.map(row => row.id).join()
  } catch (error) { return `fel ${(error as { code?: string }).code}` } finally { await db.exec('rollback') }
}
const raw = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin`)
/** Alla personer mot alla tabeller i varje läge som bolag, medlemskap och inloggning kan ha. */
async function everyone(): Promise<Record<string, string>> {
  const seen: Record<string, string> = {}
  for (const company of ['active', 'onboarding', 'paused', 'suspended', 'closed']) for (const member of ['active', 'inactive', 'removed']) for (const ended of [false, true]) {
    try {
      await raw(`update public.companies set status='${company}' where id='${A}';
        update public.company_memberships set status='${member === 'inactive' ? 'active' : member}', is_active=${member !== 'inactive'} where company_id='${A}'`)
    } catch { await db.exec('set session_replication_role = origin'); continue }
    await db.exec(`update auth.sessions set not_after=${ended ? "'2020-01-01'" : 'null'}`)
    for (const [name, user] of [['ägare A', OWNER_A], ['skyddsansvarig A', KEEPER_A], ['ägare B', OWNER_B], ['superadmin', SUPER], ['utloggad', null]] as const) {
      for (const table of TABLES) seen[[company, member, ended, name, table].join('/')] = await rows(user, table)
    }
  }
  await raw(`update public.companies set status='active'; update public.company_memberships set status='active', is_active=true; update auth.sessions set not_after=null`)
  return seen
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(BEFORE)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  const users = [OWNER_A, KEEPER_A, OWNER_B, SUPER]
  const each = [[1, A, ANNA], [2, A, HIDDEN], [3, B, BO]] as const
  await db.exec('set row_security = on; grant usage on schema auth to authenticated, anon')
  await raw(`insert into public.companies(id,name,status,is_active) values ('${A}','Bolag A','active',true),('${B}','Bolag B','active',true);
    ${users.map((id, n) => `insert into auth.users(id,email,email_confirmed_at) values ('${id}','p${n}@prov.invalid',now()); insert into auth.sessions(id,user_id) values ('${id}','${id}');
      insert into public.user_profiles(id,user_status,email) values ('${id}','active','p${n}@prov.invalid');`).join('\n')}
    insert into public.admin_users(user_id,role,is_active) values ('${SUPER}','super_admin',true);
    insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active) values
      ('${A}','${OWNER_A}','owner','company_owner','active',true),('${A}','${KEEPER_A}','admin','company_admin','active',true),('${B}','${OWNER_B}','owner','company_owner','active',true);
    insert into public.permissions(id,key,name) values ('${uid('ff', 1)}','customers.protected_identity.manage','Skyddade') on conflict do nothing;
    insert into public.user_permissions(company_id,user_id,permission_id,permission_key,effect,status,is_active) select '${A}','${KEEPER_A}', p.id, p.key, 'allow', 'active', true from public.permissions p where p.key='customers.protected_identity.manage';
    insert into public.customers(id,company_id,customer_number,first_name,status) values ('${ANNA}','${A}','A-1','Anna','active'),('${HIDDEN}','${A}','A-2','Skyddad','active'),('${BO}','${B}','B-1','Bo','active');
    insert into public.customer_protected_identities(company_id,customer_id,registered_by) values ('${A}','${HIDDEN}','${SUPER}');
    ${each.map(([n, company, customer]) => `
      insert into public.customer_operation_tasks(id,company_id,customer_id,task_type,status,title) values ('${uid('70', n)}','${company}','${customer}','x','open','x');
      insert into public.grid_owner_data_requests(id,company_id,customer_id,request_scope,status) values ('${uid('71', n)}','${company}','${customer}','meter_values','sent');
      insert into public.outbound_requests(id,company_id,customer_id,request_type,status) values ('${uid('81', n)}','${company}','${customer}','meter_values','failed');
      insert into public.customer_operation_jobs(id,company_id,customer_id,job_type,status,idempotency_key) values ('${uid('80', n)}','${company}','${customer}','x','failed','k${n}');
      insert into public.customer_operation_events(id,company_id,customer_id,event_code,title,message,visibility) values ('${uid('82', n)}','${company}','${customer}','x','x','m','tenant'),('${uid('83', n)}','${company}','${customer}','x','x','m','platform');`).join('')}
    insert into public.customer_operation_tasks(id,customer_id,task_type,status,title) values ('${uid('70', 9)}','${BO}','x','open','utan bolag');
    insert into public.outbound_requests(id,customer_id,request_type,status) values ('${uid('81', 9)}','${ANNA}','meter_values','failed')`)
}, 600_000)
afterAll(async () => { await db?.close() })

it('avbryter när en regel inte har den väntade texten, och ändrar då inget', async () => {
  const texts = async () => (await db.query(`select tablename, policyname, qual from pg_policies where tablename = any($1) order by 1,2`, [TABLES])).rows
  const before = await texts()
  await db.exec(`begin; alter policy customer_operation_jobs_tenant_read on public.customer_operation_jobs using (public.gridex_user_is_platform_admin())`)
  await expect(db.exec(MIGRATION)).rejects.toMatchObject({ code: '55000' })
  await db.exec('rollback')
  expect(await texts()).toEqual(before)
})

it('ger exakt samma rader före och efter, även för skyddade kunder, spärrade bolag och avslutade inloggningar', async () => {
  const before = await everyone()
  const normal = (name: string, table: string) => before[`active/active/false/${name}/${table}`]
  // Underlaget är inte tomt: bolagen, den dolda kunden och raderna utan bolag skiljer sig mellan personerna.
  expect(normal('ägare A', 'customer_operation_tasks')).toBe(uid('70', 1))
  expect(normal('ägare A', 'customer_operation_events')).toBe(uid('82', 1))
  expect(normal('skyddsansvarig A', 'customer_operation_tasks')).toBe([uid('70', 1), uid('70', 2)].join())
  expect(normal('ägare B', 'outbound_requests')).toBe(uid('81', 3))
  expect(normal('superadmin', 'customer_operation_tasks').split(',').length).toBeGreaterThanOrEqual(3)
  expect(before['suspended/active/false/ägare A/customer_operation_tasks']).toBe('')
  expect(before['active/active/true/ägare A/customer_operation_tasks']).toBe('')
  await db.exec(MIGRATION)
  expect(await everyone()).toEqual(before)
}, 300_000)

it('prövar bolaget en gång, inte för varje rad', async () => {
  const { rows: policies } = await db.query<{ policyname: string; qual: string }>(`select policyname, qual from pg_policies where tablename = any($1) and permissive = 'PERMISSIVE' and cmd = 'SELECT'`, [TABLES])
  expect(policies.filter(policy => policy.qual.includes('gridex_can_read_company'))).toEqual([])
})
