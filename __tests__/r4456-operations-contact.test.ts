// r4456: 14.4, driftkontakt
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { callNative } from './helpers/twoTenantNativeSql'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, APPROVER, PLATFORM_ADMIN, seed, uid } from './helpers/newBusinessGateDatabase'
import { OperationsContact } from '@/components/admin/companies/OperationsContact'
import { saveOperationsContact } from '@/components/admin/companies/saveOperationsContact'

let db: PGlite
let actor: string
const client = pgliteServiceClient(() => db)
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect(path: string) { throw new Error(path) } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null } }) },
    rpc: (name: string, args: Record<string, unknown>) => callNative(db, { role: 'authenticated', userId: actor }, name, args),
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: (name: string, args: Record<string, unknown>) => client.rpc(name, args),
} }))

const writer = uid(51), reader = uid(52), inactive = uid(53), blocked = uid(54), foreign = uid(55), own = uid(56)
const people = [[writer,A], [reader,A], [inactive,A], [blocked,A], [foreign,B], [own,GRIDEX]]
const email = (user: string) => 'person-' + user.slice(-3) + '@drift.test'
const list = 'gridex_admin_operations_contacts_v1'
const update = 'gridex_admin_set_operations_contact_v1'
const change = (user: string, company = A) => {
  const form = new FormData()
  form.set('contact_id', user)
  return saveOperationsContact(company, null, form)
}
const html = async (company = A) => renderToStaticMarkup(await OperationsContact({ companyId: company }))
const state = async () => (await db.query<{ id: string }>(`select id,operations_contact,
  gridex_company_operations_contact_user_v1(id,'production') contact,
  gridex_company_operations_contact_user_v1(id,'test') test_contact,
  (select count(*)::int from audit_logs where company_id=c.id and action='operations_contact_changed') changes
  from companies c order by id`)).rows

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db, '20270120543300_ediel_operations_contact')
  await seed(db, `
    insert into companies(id,name,status) values
      ('${A}','Uppdrag A','onboarding'),('${B}','Uppdrag B','active'),('${GRIDEX}','Gridex elhandel','active');
    ${[APPROVER,PLATFORM_ADMIN,...people.map(([id]) => id)].map(id => `
      insert into auth.users(id,email,email_confirmed_at) values ('${id}','${email(id)}',now());
      insert into user_profiles(id,email,user_status) values ('${id}','${email(id)}','active');`).join('')}
    update auth.users set banned_until=now()+interval '1 day' where id='${blocked}';
    insert into admin_users(user_id,role,is_active) values
      ('${APPROVER}','super_admin',true),('${PLATFORM_ADMIN}','platform_admin',true);
    ${people.map(([user,company]) => `insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${company}','${user}','member','active',${user !== inactive},now());`).join('')}
    insert into permissions(key,name,is_active) values ('communication.write','Kommunikation',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${writer}','${A}',id,key,'allow','active',true from permissions where key='communication.write';
    insert into ediel_actor_settings(company_id,actor_name,actor_ediel_id,environment,is_active,operations_contact_email)
      values ('${A}','A','11001','production',true,'old@drift.test'),('${A}','A','11001','test',true,'old@drift.test'),
             ('${A}','A','11001','production',false,'history@drift.test'),('${B}','B','11002','production',true,'b@drift.test');
  `)
}, 180000)
beforeEach(async () => {
  actor = APPROVER
  await seed(db, `update companies set operations_contact='{"extra":"behåll"}';
    update ediel_actor_settings set operations_contact_email='old@drift.test' where company_id='${A}' and is_active`)
})
afterAll(async () => { await db?.close() })

it('visar bara aktiva medlemmar och varnar för saknad communication.write utan att ge rättigheten', async () => {
  const page = await html()
  expect(page).toContain(email(writer))
  expect(page).toContain(email(reader))
  for (const id of [inactive,blocked,foreign,own]) expect(page).not.toContain(email(id))
  expect(await change(reader)).toMatchObject({ ok: true, message: expect.stringContaining('communication.write') })
  expect(await html()).toContain('communication.write')
  expect((await client.rpc(list, { p_company_id: A, p_actor_user_id: actor })).data).toMatchObject({
    selected: reader, contacts: expect.arrayContaining([
      expect.objectContaining({ id: reader, canWrite: false }), expect.objectContaining({ id: writer, canWrite: true }),
    ]),
  })
  expect((await db.query('select user_id from user_permissions')).rows).toEqual([{ user_id: writer }])
})

it('byter larmens verkliga mottagare i båda miljöerna, bevarar historik och loggar med rätt bolag och aktör', async () => {
  const before = await state()
  expect(await change(reader)).toMatchObject({ ok: true })
  expect(await change(writer)).toMatchObject({ ok: true, message: expect.not.stringContaining('communication.write') })
  const after = await state()
  expect(after.filter(row => row.id !== A)).toEqual(before.filter(row => row.id !== A))
  expect(after[1]).toMatchObject({ id: A, contact: writer, test_contact: writer,
    operations_contact: { extra: 'behåll', email: email(writer) } })
  expect((await db.query('select operations_contact_email from ediel_actor_settings where company_id=$1 and not is_active', [A]))
    .rows).toEqual([{ operations_contact_email: 'history@drift.test' }])
  expect((await db.query(`select actor_user_id,company_id,old_values,new_values from audit_logs
    where action='operations_contact_changed' and new_values->>'user_id'=$1`, [writer])).rows)
    .toEqual([{ actor_user_id: APPROVER, company_id: A, old_values: { user_id: reader }, new_values: { user_id: writer } }])
})

it('fungerar utan aktörsinställningar och skapar inga profiler', async () => {
  expect(await change(own, GRIDEX)).toMatchObject({ ok: true })
  expect((await state())[0]).toMatchObject({ id: GRIDEX, contact: own, test_contact: own })
  expect((await db.query('select id from ediel_actor_settings where company_id=$1', [GRIDEX])).rows).toEqual([])
})

it('visar inget för vanlig plattformsadministratör och nekar även direkt i databasen', async () => {
  actor = PLATFORM_ADMIN
  const before = await state()
  expect(await html()).toBe('')
  expect(await change(writer)).toMatchObject({ ok: false })
  for (const name of [list,update]) {
    const args = { p_company_id: A, p_actor_user_id: actor, ...(name === update ? { p_contact_user_id: writer } : {}) }
    expect((await client.rpc(name, args)).error?.code).toBe('42501')
    expect((await callNative(db, { role: 'authenticated', userId: actor }, name, { ...args, p_actor_user_id: APPROVER })).error?.code).toBe('42501')
  }
  expect(await state()).toEqual(before)
})

it('stoppar utloggad och vanlig medlem innan valet sparas', async () => {
  const before = await state()
  actor = ''
  await expect(change(writer)).rejects.toThrow('/login')
  actor = writer
  await expect(change(writer)).rejects.toThrow(/platform admin|Behörighetskontrollen nekades/)
  expect(await state()).toEqual(before)
})

it('avvisar fel bolag, inaktiv medlem och avstängt konto utan ändringar', async () => {
  const before = await state()
  for (const user of [foreign, own, inactive, blocked]) expect(await change(user)).toMatchObject({ ok: false })
  expect(await state()).toEqual(before)
})

it('sparar ingen tvetydig e-postadress om två medlemmar delar den', async () => {
  const before = await state()
  await seed(db, `update user_profiles set email='${email(writer).toUpperCase()}' where id='${reader}'`)
  try {
    expect(await change(writer)).toMatchObject({ ok: false, message: expect.stringContaining('egen e-postadress') })
    expect(await state()).toEqual(before)
  } finally { await seed(db, `update user_profiles set email='${email(reader)}' where id='${reader}'`) }
})

it('stoppar ett redan öppnat formulär när bolaget har pausats', async () => {
  expect(await html(B)).toContain(email(foreign))
  const before = await state()
  await seed(db, `update companies set status='paused' where id='${B}'`)
  try {
    expect(await change(foreign,B)).toMatchObject({ ok: false })
    expect(await state()).toEqual(before)
  } finally { await seed(db, `update companies set status='active' where id='${B}'`) }
})

it('rullar tillbaka båda adresserna om loggningen misslyckas', async () => {
  const before = await state()
  await db.exec(`create function pg_temp.refuse_audit() returns trigger language plpgsql as $$
    begin raise exception 'provstopp'; end $$;
    create trigger refuse_contact_audit before insert on audit_logs for each row
      when (new.action='operations_contact_changed') execute function pg_temp.refuse_audit()`)
  try {
    expect(await change(writer)).toMatchObject({ ok: false })
    expect(await state()).toEqual(before)
    expect((await db.query('select distinct operations_contact_email from ediel_actor_settings where company_id=$1 and is_active', [A])).rows)
      .toEqual([{ operations_contact_email: 'old@drift.test' }])
  } finally { await db.exec('drop trigger refuse_contact_audit on audit_logs') }
})
