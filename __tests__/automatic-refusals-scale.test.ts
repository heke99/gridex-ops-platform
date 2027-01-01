// Automatiska nej och kunduppgifter att kontrollera ska gå att läsa även när det finns många.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const uid = (group: string, number: number) => `${group.padEnd(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`
const A = uid('aa', 1), B = uid('bb', 1), OWNER_A = uid('aa', 10), OWNER_B = uid('bb', 10), SUPER = uid('cc', 10)
const COUNT = 300
let db: PGlite

async function as<T>(user: string, work: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ role: 'authenticated', sub: user, aud: 'authenticated', aal: 'aal2', session_id: user })])
    await db.exec(`set local track_functions='all'; ${role ? `set local role ${role}` : ''}`)
    return await work()
  } finally { await db.exec('rollback') }
}

// Räknaren kan innehålla tidigare frågor i samma anslutning. Jämför därför före och efter.
const callsOf = async (name: string) => (await db.query<{ calls: number }>(
  `select coalesce(sum(calls),0)::int calls from pg_stat_xact_user_functions where funcname=$1`, [name])).rows[0].calls

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120680642_automatic_refusals')
  await db.exec(`set row_security = on; set session_replication_role = replica; grant usage on schema auth to authenticated;
    insert into public.companies(id,name,status,is_active) values ('${A}','Bolag A','active',true),('${B}','Bolag B','active',true);
    insert into auth.users(id,email,email_confirmed_at) values ('${OWNER_A}','a@prov.invalid',now()),('${OWNER_B}','b@prov.invalid',now()),('${SUPER}','s@prov.invalid',now());
    insert into auth.sessions(id,user_id) values ('${OWNER_A}','${OWNER_A}'),('${OWNER_B}','${OWNER_B}'),('${SUPER}','${SUPER}');
    insert into public.user_profiles(id,user_status,email) values ('${OWNER_A}','active','a@prov.invalid'),('${OWNER_B}','active','b@prov.invalid'),('${SUPER}','active','s@prov.invalid');
    insert into public.admin_users(user_id,role,is_active) values ('${SUPER}','super_admin',true);
    insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active) values
      ('${A}','${OWNER_A}','owner','company_owner','active',true),('${B}','${OWNER_B}','owner','company_owner','active',true);
    insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,test_flag,status,created_at)
      select ('fe000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${A}','inbound','PRODAT','Z04','production',0,'validated','2027-01-01' from generate_series(1,${COUNT}) n;
    insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,test_flag,status,related_message_id,source_operation_id,ack_outcome,created_at,raw_payload)
      select ('fd000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${A}','outbound','APERAK','APERAK','production',0,'draft',m,'ediel_ack:'||m||':APERAK:message','negative','2027-01-01','FTX+AAO++105::260'
      from (select n,('fe000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid m from generate_series(1,${COUNT}) n) x;
    insert into public.ediel_outbox(company_id,ediel_message_id,lock_key,environment,status)
      select '${A}',('fd000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'nej-'||n,'production','sent' from generate_series(1,${COUNT}) n;
    insert into public.customers(id,company_id,customer_number,first_name,last_name,status)
      select ('aa000000-0000-4000-8001-'||lpad(n::text,12,'0'))::uuid,'${A}','A-'||n,'Anna','Prov','active' from generate_series(1,60) n;
    insert into public.tenant_customer_sync_requests(id,company_id,status,customer_number,created_at)
      select ('fa000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${A}','pending_review','A-'||n,'2026-12-01'::timestamptz + n * interval '1 minute' from generate_series(1,60) n;
    set session_replication_role = origin`)
}, 600_000)
afterAll(async () => { await db?.close() })

it('prövar bolagsrätt och skyddade kunder en gång för hela urvalet, inte en gång per svar', async () => {
  const overview = (user: string, company: string | null) => as(user, async () => {
    const before = await callsOf('automatic_refusal_v1')
    const { rows } = await db.query<{ value: { counts: { arkiv: number }; rows: unknown[] } | null }>(
      `select public.gridex_case_overview_v1($1,null,'{automatiskt_nej}','{"tab":"arkiv","part":"arkiv"}','[]',50,0) as value`, [company])
    return { value: rows[0].value, calls: await callsOf('automatic_refusal_v1') - before }
  })
  const own = await overview(OWNER_A, A)
  expect(own.value?.counts.arkiv).toBe(COUNT)
  expect(own.value?.rows).toHaveLength(50)
  expect(own.calls).toBe(1)
  // Motprov: det andra bolaget ser inget, varken för sitt eget bolag, alla sina bolag eller det här.
  expect((await overview(OWNER_B, B)).value?.counts.arkiv).toBe(0)
  expect((await overview(OWNER_B, null)).value?.counts.arkiv).toBe(0)
  expect((await overview(OWNER_B, A)).value).toBeNull()
  const direct = (user: string) => as(user, async () => {
    const before = await callsOf('hidden_messages_from_caller_v1')
    const { rows } = await db.query(`select id from gridex_case_overview.automatic_refusal_v1(null,null)`)
    return { rows: rows.length, calls: await callsOf('hidden_messages_from_caller_v1') - before }
  })
  expect(await direct(OWNER_A)).toEqual({ rows: COUNT, calls: 1 })
  expect((await direct(OWNER_B)).rows).toBe(0)
}, 60_000)

it('visar högst 50 kunder och de 50 äldsta inläsningarna åt gången', async () => {
  const gaps = await as(SUPER, async () => (await db.query<{ gaps: { missing: boolean; pending: boolean; customerIds: string[]; imports: { id: string; candidate: string | null }[] } }>(
    'select gridex_ediel_answers.customer_gaps_v1($1) gaps', [A])).rows[0].gaps, '')
  expect(gaps).toMatchObject({ missing: true, pending: true })
  expect(gaps.customerIds).toHaveLength(50)
  expect(gaps.imports).toHaveLength(50)
  expect(gaps.imports[0]).toMatchObject({ id: uid('fa', 1), candidate: 'aa000000-0000-4000-8001-000000000001' })
  expect(gaps.imports.at(-1)?.id).toBe(uid('fa', 50))
})
