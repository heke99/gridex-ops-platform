import { readFileSync, readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'

const uid = (n: number) => '31900000-0000-4000-8000-' + String(n).padStart(12, '0')
const files = readdirSync('supabase/migrations').filter(name => /^\d{14}_ediel_unresolved_notice_columns\.sql$/.test(name))
const migration = readFileSync('supabase/migrations/' + files[0], 'utf8')
let db: PGlite
let initialState: unknown

async function snapshot() {
  return (await db.query(`select
    (select jsonb_agg(p order by p.polname) from pg_policy p where polrelid='public.ediel_unresolved_items'::regclass) policies,
    (select jsonb_agg(i order by i.id) from public.ediel_unresolved_items i) cases,
    (select count(*) from public.ediel_messages) messages,
    (select count(*) from public.inbound_email_messages) mail,
    (select count(*) from public.ediel_outbox) outbox,
    (select count(*) from public.outbound_requests) requests`)).rows
}

async function seed() {
  for (const n of [1, 2]) {
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active)
      values ($1,$2,'active','active',true)`, [uid(n), 'Synthetic ' + n])
  }
  for (const n of [3, 4, 5]) {
    const email = 'staff-' + n + '@example.invalid'
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [uid(n), email])
    await db.query(`insert into auth.sessions(id,user_id,not_after,aal) values($1,$2,now()+interval '1 day','aal2')`, [uid(n + 10), uid(n)])
    await db.query(`insert into public.user_profiles(id,user_status,email,active_company_id) values($1,'active',$2,$3)`,
      [uid(n), email, n === 5 ? null : uid(n - 2)])
    if (n === 5) await db.query(`insert into public.admin_users(user_id,role,is_active) values ($1,'platform_admin',true)`, [uid(n)])
    else await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ($1,$2,'member','active',true,now())`, [uid(n - 2), uid(n)])
  }
  for (const n of [21, 22, 23, 24, 25]) {
    await db.query(`insert into public.ediel_unresolved_items
      (id,company_id,status,environment,issue_type,reason,message_code,inbound_email_message_id,extracted_identifiers,raw_payload,raw_sender)
      values ($1,$2,$3,'test',$4,'Synthetic notice','Z04',$5,$6,'Synthetic original','Synthetic sender')`,
    [uid(n), n > 23 ? uid(n - 23) : null, n === 23 ? 'resolved' : n === 22 ? 'manual_review' : 'open',
      n === 22 ? 'ediel_wrong_recipient_notice' : 'tenant_not_found', uid(n + 10),
      JSON.stringify(n === 21 ? { responseRisk: { dueAt: '2026-12-29T10:00:00Z' } } : {})])
  }
}

function read(role: 'authenticated' | 'anon' | 'service_role', sql: string, user = 5, session = user + 10) {
  return db.transaction(async tx => {
    await tx.exec('set local role ' + role)
    const claims = role === 'authenticated' ? { role, sub: uid(user), session_id: uid(session), aal: 'aal2' } : { role }
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)])
    return (await tx.query(sql)).rows
  })
}

beforeAll(async () => {
  expect(files).toHaveLength(1)
  db = await createFullCanonicalDatabase()
  await db.exec(`set row_security=on; set check_function_bodies=on; alter role service_role with bypassrls;
    grant usage on schema auth to authenticated, service_role;`)
  await insertMigrationReferenceRows(db, [
    'gridex_ediel_retention.record_class_catalog', 'gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog',
  ], name => /^(20260924073337|20261001012305|20261001015945)_/.test(name))
  await db.exec('begin')
  await seed()
  await db.exec('commit')
  initialState = await snapshot()
  await db.exec(migration)
}, 180_000)

afterAll(async () => { await db?.close() })

it('preserves policies, cases and outbound queues, including repeated application', async () => {
  expect(await snapshot()).toEqual(initialState)
  await db.exec(migration)
  expect(await snapshot()).toEqual(initialState)
})

it('allows exactly the current notice, case and count columns with existing RLS', async () => {
  const predicate = ` from public.ediel_unresolved_items where company_id is null and status in ('open','manual_review')`
  const notices = await read('authenticated', `select id,environment,reason,message_code,inbound_email_message_id,created_at,extracted_identifiers`
    + predicate + ` and extracted_identifiers->>'responseRisk' is not null order by created_at desc,id desc limit 100`)
  expect(notices).toMatchObject([{ id: uid(21), extracted_identifiers: { responseRisk: { dueAt: '2026-12-29T10:00:00Z' } } }])
  const cases = await read('authenticated', `select id,environment,issue_type,reason,inbound_email_message_id,source_message_id,
    ediel_message_id,extracted_identifiers,created_at,updated_at` + predicate
    + ` and extracted_identifiers->>'responseRisk' is null order by created_at,id limit 100`)
  expect(cases).toMatchObject([{ id: uid(22), issue_type: 'ediel_wrong_recipient_notice', reason: 'Synthetic notice' }])
  expect(await read('authenticated', 'select count(id)::int n' + predicate)).toEqual([{ n: 2 }])
})

it('keeps company users and invalid sessions outside the platform queue', async () => {
  const sql = 'select id from public.ediel_unresolved_items'
  for (const n of [3, 4]) expect(await read('authenticated', sql, n)).toEqual([])
  expect(await read('authenticated', sql, 5, 99)).toEqual([])
  await expect(read('anon', sql)).rejects.toMatchObject({ code: '42501' })
})

it('limits the authenticated role to the 13 required columns and closes the view for both user roles', async () => {
  const allowed = await db.query<{ name: string }>(`select attname as name from pg_attribute
    where attrelid='public.ediel_unresolved_items'::regclass and attnum>0 and not attisdropped
      and has_column_privilege('authenticated',attrelid,attnum,'SELECT')`)
  expect(allowed.rows.map(x => x.name).sort()).toEqual([
    'created_at', 'updated_at', 'company_id', 'environment', 'id', 'status', 'issue_type', 'reason', 'extracted_identifiers',
    'message_code', 'inbound_email_message_id', 'source_message_id', 'ediel_message_id',
  ].sort())
  for (const role of ['anon', 'authenticated'] as const) {
    await expect(read(role, 'select id from public.ediel_unresolved_messages')).rejects.toMatchObject({ code: '42501' })
    await expect(read(role, 'select raw_payload from public.ediel_unresolved_items')).rejects.toMatchObject({ code: '42501' })
    await expect(read(role, 'select * from public.ediel_unresolved_items')).rejects.toMatchObject({ code: '42501' })
  }
})

it('preserves original material on the server path', async () => {
  for (const relation of ['ediel_unresolved_items', 'ediel_unresolved_messages']) {
    const rows = await read('service_role', 'select raw_payload from public.' + relation)
    expect(rows).toEqual(Array(5).fill({ raw_payload: 'Synthetic original' }))
  }
})

it('does not widen previously restricted column access', async () => {
  await db.exec('revoke select (reason) on public.ediel_unresolved_items from authenticated')
  try {
    await expect(db.exec(migration)).rejects.toMatchObject({ code: '55000', message: 'unresolved_reader_profile_changed' })
    await db.exec('rollback')
    await expect(read('authenticated', 'select reason from public.ediel_unresolved_items')).rejects.toMatchObject({ code: '42501' })
  } finally {
    await db.exec('grant select (reason) on public.ediel_unresolved_items to authenticated')
  }
})
