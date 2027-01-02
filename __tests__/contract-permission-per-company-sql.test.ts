// En person kan vara bolagsansvarig i ett bolag och kundtjänst i ett annat. Databasen ska pröva rätten i just det bolag avtalet gäller.
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'

const MIGRATION = '20270120680761_contract_permission_per_company.sql'
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), BOTH = uid(11), PRICING = uid(12), SUPER = uid(13), PLATFORM = uid(14), GLOBAL = uid(15), LEFT = uid(16), OWNER = uid(17)
const RIGHTS = ['contracts.create', 'contracts.create_version', 'contracts.edit_draft', 'contracts.publish', 'pricing.write', 'pricing.publish']
type Target = { name: string; args: string[] | null; types: string[] }
let db: PGlite, targets: Target[]
const before = new Map<string, string>()
const functionsUsing = async (name: string) => (await db.query<Target>(`select p.proname as name, p.proargnames[1:p.pronargs] as args,
    array(select format_type(t,null) from unnest(p.proargtypes::oid[]) with ordinality x(t,n) order by n) as types
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prosrc ~ $1 order by 1`, [name + '\\s*\\('])).rows

/** Anropar funktionen med bolag och person ifyllda. Svaret visar om kontrollen stoppade eller släppte fram till nästa steg. */
async function call(target: Target, company: string, actor: string) {
  const values = target.types.map((type, index) => {
    const key = target.args?.[index]
    if (key === 'p_company_id') return company
    if (key === 'p_actor_user_id' || key === 'p_actor_id') return actor
    if (type === 'uuid') return uid(900)
    if (type === 'jsonb') return JSON.stringify({
      snapshot_schema: 'gridex_contract_pricing_v6_selection', name: 'Prov', contract_type: 'fixed', energy_direction: 'consumption',
      price_options: [{}], commercial_components: [], invoice_delivery_methods: ['email'],
    })
    if (type === 'boolean') return false
    if (type.startsWith('timestamp')) return '2027-01-02T00:00:00Z'
    if (/int|numeric|double/.test(type)) return 1
    if (type.endsWith('[]')) return null
    return key === 'p_channel' ? 'internal' : 'prov'
  })
  const places = target.types.map((type, index) => '$' + (index + 1) + '::' + type).join(',')
  await db.exec('begin')
  try {
    await db.query(`select public.${target.name}(${places})`, values)
    return 'ok'
  } catch (error) {
    return String((error as Error).message)
  } finally {
    await db.exec('rollback')
  }
}
const allowed = async (actor: string | null, company: string | null, right: string) =>
  (await db.query<{ v: boolean }>('select public.gridex_contract_actor_has_company_permission($1,$2,$3) as v', [actor, company, right])).rows[0].v
const asRole = (role: string) => db.query(
  "select set_config('request.jwt.claims',$1,false), set_config('request.jwt.claim.role',$2,false)", [JSON.stringify({ role }), role])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set session_replication_role=replica')
  await db.query("insert into companies(id,name,status,is_active) values ($1,'Provbolag A','active',true),($2,'Provbolag B','active',true)", [A, B])
  for (const user of [BOTH, PRICING, SUPER, PLATFORM, GLOBAL, LEFT, OWNER]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [user, user.slice(-4) + '@example.invalid'])
    await db.query("insert into user_profiles(id,email,user_status,must_change_password) values ($1,$2,'active',false)", [user, user.slice(-4) + '@example.invalid'])
  }
  await db.exec(`insert into roles(key,name,scope,is_active) select k,k,'company',true
    from unnest(array['owner','company_admin','pricing_manager','customer_service_agent','super_admin']) k`)
  await db.exec(`insert into permissions(key,name,is_active) values ('contracts.read','Läsa',true),('contracts.write','Ändra',true),
    ('pricing.read','Läsa pris',true),('pricing.write','Ändra pris',true)`)
  await applyForwardMigration(db, '20270120680760_company_admin_contract_authoring.sql')
  await db.exec(`insert into role_permissions(role_id,role_key,permission_id,permission_key,effect)
    select r.id,r.key,p.id,p.key,'allow' from roles r, permissions p where r.key='pricing_manager' and p.key='pricing.write'`)
  await db.query("insert into admin_users(user_id,role,is_active) values ($1,'super_admin',true),($2,'platform_admin',true)", [SUPER, PLATFORM])
  await db.query(`insert into user_permissions(user_id,permission_id,permission_key,effect,status,is_active)
    select $1,id,key,'allow','active',true from permissions where key='contracts.create'`, [GLOBAL])
  const members = [
    [BOTH, A, 'company_admin', true], [BOTH, B, 'customer_service_agent', true], [PRICING, A, 'pricing_manager', true],
    [GLOBAL, A, 'customer_service_agent', true], [LEFT, A, 'company_admin', false], [OWNER, B, 'owner', true],
  ] as const
  for (const [user, company, role, active] of members) {
    await db.query(`insert into company_memberships(user_id,company_id,status,is_active,accepted_at,role_key,membership_role)
      values ($1,$2,$3,$4,now(),$5,'support')`, [user, company, active ? 'active' : 'disabled', active, role])
    await db.query(`insert into user_roles(company_id,user_id,role,role_id,status,is_active)
      select $1,$2,key,id,'active',true from roles where key=$3`, [company, user, role])
  }
  await db.exec('set session_replication_role=origin')
  await asRole('service_role')
  for (const target of await functionsUsing('gridex_assert_contract_permission')) {
    if (target.args?.includes('p_company_id')) before.set(target.name, await call(target, B, BOTH))
  }
  await applyForwardMigration(db, MIGRATION)
  targets = await functionsUsing('gridex_assert_company_contract_permission')
}, 180_000)
afterAll(() => db?.close())

it('prövar rätten i det valda bolaget för varje person', async () => {
  const matrix = async (actor: string | null, company: string | null) => {
    const result: boolean[] = []
    for (const right of RIGHTS) result.push(await allowed(actor, company, right))
    return result
  }
  const yes = RIGHTS.map(() => true), no = RIGHTS.map(() => false)
  expect(await matrix(BOTH, A)).toEqual(yes)
  expect(await matrix(BOTH, B)).toEqual(no)
  expect(await matrix(OWNER, B)).toEqual(yes)
  expect(await matrix(OWNER, A)).toEqual(no)
  // Prisansvarig behåller det rollen har, men bara i sitt bolag.
  expect(await matrix(PRICING, A)).toEqual([true, true, true, false, true, false])
  expect(await matrix(PRICING, B)).toEqual(no)
  // En rätt som är given till personen utan bolag gäller bara där personen är med.
  expect(await allowed(GLOBAL, A, 'contracts.create')).toBe(true)
  expect(await allowed(GLOBAL, B, 'contracts.create')).toBe(false)
  for (const platform of [SUPER, PLATFORM]) for (const company of [A, B, null]) expect(await matrix(platform, company)).toEqual(yes)
  expect(await matrix(LEFT, A)).toEqual(no)
  expect(await matrix(BOTH, null)).toEqual(no)
  expect(await matrix(null, A)).toEqual(no)
})

it('ett nej till personen i bolaget gäller, och bara tjänsten får fråga om någon annan', async () => {
  await db.exec('begin')
  try {
    await db.query(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,id,key,'deny','active',true from permissions where key='contracts.create'`, [BOTH, A])
    expect(await allowed(BOTH, A, 'contracts.create')).toBe(false)
    await asRole('authenticated')
    expect(await allowed(SUPER, A, 'contracts.publish')).toBe(false)
  } finally {
    await db.exec('rollback')
  }
  for (const role of ['anon', 'authenticated']) {
    for (const name of ['gridex_assert_company_contract_permission', 'gridex_contract_actor_has_company_permission']) {
      const grant = await db.query<{ v: boolean }>("select has_function_privilege($1,$2,'execute') as v", [role, `public.${name}(uuid,uuid,text)`])
      expect(grant.rows[0].v, role + name).toBe(false)
    }
  }
})

it('ingen avtalsfunktion har kvar kontrollen utan bolag', async () => {
  expect((await functionsUsing('gridex_assert_contract_permission')).map(row => row.name)).toEqual([])
  expect(targets.length).toBeGreaterThan(24)
  expect(targets.map(row => row.name)).toContain('gridex_finalize_admin_imported_signed_agreement_v1')
})

// Granskning av pris och arkivering av uppladdat avtal prövar redan bolaget före den här kontrollen och har egna prov.
const OWN = ['gridex_create_internal_customer_contract_v1', 'gridex_prepare_manual_contract_binding', 'gridex_publish_contract_channel',
  'gridex_publish_internal_contract_version', 'gridex_upsert_internal_contract_offer', 'gridex_upsert_internal_contract_offer_v2',
  'gridex_upsert_internal_contract_offer_v3', 'gridex_copy_contract_offer_v1', 'gridex_restore_archived_contract']
it.each(OWN)('%s stoppar den som bara är bolagsansvarig i ett annat bolag', async name => {
  const target = targets.find(row => row.name === name)!
  const denied = /^contract_permission_denied:/
  expect(await call(target, B, BOTH)).toMatch(denied)
  expect(await call(target, A, BOTH)).not.toMatch(denied)
  expect(await call(target, B, SUPER)).not.toMatch(denied)
  // Före ändringen räckte rätten i det andra bolaget.
  if (!isCaptured(MIGRATION)) expect(before.get(name)).not.toMatch(denied)
})
