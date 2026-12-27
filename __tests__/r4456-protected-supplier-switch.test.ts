// r4456: R19, F12
// Ett leverantörsbyte för en skyddad kund genom den verkliga gridex_create_supplier_switch_v1 och
// den verkliga gridex_protected_customers.assert_caller_v1, som den inloggade personen i PostgREST.
// Hela supabase/schema.sql och radens migrering körs i PGlite. Inget är utbytt; alla uppgifter är syntetiska.
// Skyddet gäller alla tre skyddstyperna och varje kort som hör till personen, i båda riktningarna och i kedja.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { selectAs } from './helpers/twoTenantNativeSql'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7f000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(1), beta = uid(2)
const handler = uid(11), ordinary = uid(12), foreignHandler = uid(13)
const person = uid(21), neighbour = uid(22), former = uid(23), merged = uid(24)
const secret = uid(25), fictitious = uid(26) // sekretessmarkering och fingerade uppgifter
const [first, middle, final] = [uid(27), uid(28), uid(29)] // kedjan first → middle → final, skyddet står på first
const customers = [person, neighbour, former, merged, secret, fictitious, first, middle, final]
const site = (customer: string) => customer.replace('7f000000', '7f000001')
const point = (customer: string) => customer.replace('7f000000', '7f000002')
// En egen plats för den nya begäran; den första har redan ett öppet byte.
const openSite = (customer: string) => customer.replace('7f000000', '7f000004')
const openPoint = (customer: string) => customer.replace('7f000000', '7f000005')
const existing = (customer: string) => customer.replace('7f000000', '7f000003')

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Rättelsejournalens grundrader ingår inte i schemafångsten.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture') on conflict do nothing;
    set session_replication_role = replica`)
  const users = [handler, ordinary, foreignHandler]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  // Alla tre får skapa byten i ALFA. Bara handläggaren har rätten till skyddade kunder där.
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
    select $1::uuid,u,'operations','active',true,now() from unnest($2::uuid[]) u union all select $3::uuid,$4::uuid,'operations','active',true,now()`, [alfa, users, beta, foreignHandler])
  await db.exec(`insert into public.permissions(key,name) values('${KEY}','r') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join public.permissions p on p.key='${KEY}'`, [handler, alfa, foreignHandler, beta])
  for (const [index, customer] of customers.entries()) {
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active',$3,'Syntetisk Kund')`, [customer, alfa, `K-${index}`])
    for (const [siteId, pointId, number] of [[site(customer), point(customer), 1], [openSite(customer), openPoint(customer), 2]] as const) {
      await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'A')`, [siteId, alfa, customer])
      await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id) values($1,$2,$3,$4,$4,$5,$5)`,
        [pointId, alfa, customer, siteId, `7359992607310000${index}${number}`])
    }
    await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,automation_key,status) values($1,$2,$3,$4,$5,'ALFA',$6,'queued')`,
      [existing(customer), alfa, customer, site(customer), point(customer), `nyckel-${customer}`])
  }
  for (const [from, into] of [[merged, person], [first, middle], [middle, final]]) await db.query('update public.customers set merged_into_customer_id=$1 where id=$2', [into, from])
  await db.query(`insert into public.customer_protected_identities(company_id,customer_id,revoked_at) values($1,$2,null),($1,$3,now()),($1,$4,null)`, [alfa, person, former, first])
  await db.exec('set session_replication_role = origin')
  await applyForwardMigration(db, '20261226600000_protected_person_across_merged_cards')
  for (const [customer, kind] of [[secret, 'secrecy_marking'], [fictitious, 'fictitious_identity']]) {
    await db.query(`select public.gridex_register_protected_identity_v1($1,$2,$3,'UNDERLAG-1','2026-12-01',$4)`, [alfa, handler, customer, kind])
  }
}, 240_000)
afterAll(async () => { await db?.close() })

type Created = { request: { id: string; customer_id: string }; existing: boolean }
async function create(userId: string, customer: string, more: Record<string, unknown> = {}, company = alfa) {
  const { data, error } = await selectAs(db, { role: 'authenticated', userId }, 'select public.gridex_create_supplier_switch_v1($1,$2,$3) r', [company,
    JSON.stringify({ customer_id: customer, site_id: openSite(customer), metering_point_id: openPoint(customer), incoming_supplier_name: 'ALFA', ...more }), JSON.stringify({ message: 'Byte skapat' })])
  return error ?? (data as { r: Created }[])[0].r
}
const refused = { code: '42501', message: 'protected_customer_handler_required' }
const key = (customer: string) => ({ automation_key: `nyckel-${customer}` })

describe('leverantörsbyte för en skyddad kund (R19)', () => {
  it.each([['utan behörigheten', ordinary], ['med behörigheten bara i ett annat bolag', foreignHandler]])('%s nekas både ny och befintlig begäran', async (_label, user) => {
    expect(await create(user, person)).toEqual(refused)
    expect(await create(user, person, key(person))).toEqual(refused)
    // Den befintliga begärans kund avgör, även när anropet anger en annan kund.
    expect(await create(user, neighbour, key(person))).toEqual(refused)
    // En sammanslagen kund är samma person, oavsett riktning och i kedja, och alla tre skyddstyperna nekas lika.
    for (const customer of [merged, first, middle, final, secret, fictitious]) {
      expect(await create(user, customer)).toEqual(refused)
      expect(await create(user, customer, key(customer))).toEqual(refused)
    }
    expect((await db.query('select 1 from public.supplier_switch_requests')).rows.length).toBe(customers.length)
  }, 60_000)

  it('med behörigheten skapas en ny begäran och en befintlig lämnas ut', async () => {
    const created = await create(handler, person)
    expect(created).toMatchObject({ existing: false, request: { company_id: alfa, customer_id: person, incoming_supplier_name: 'ALFA' } })
    expect(await create(handler, person, key(person))).toMatchObject({ existing: true, request: { id: existing(person), customer_id: person } })
    for (const customer of [final, secret, fictitious]) expect(await create(handler, customer)).toMatchObject({ existing: false, request: { customer_id: customer } })
  }, 60_000)

  it('en oskyddad kund och en återkallad registrering kräver inte behörigheten', async () => {
    for (const customer of [neighbour, former]) {
      expect(await create(ordinary, customer)).toMatchObject({ existing: false, request: { customer_id: customer } })
      expect(await create(ordinary, customer, key(customer))).toMatchObject({ existing: true, request: { id: existing(customer) } })
    }
  }, 60_000)

  it('den skyddade kundens plats kan inte användas under en annan kund eller från ett annat bolag', async () => {
    // 25.23: id som inte hör till kunden och bolaget nekas som om de inte finns, före tabellens egen spärr.
    const mismatch = { code: 'P0002', message: 'supplier_switch_reference_not_found_for_tenant' }
    expect(await create(ordinary, neighbour, { site_id: openSite(person), metering_point_id: openPoint(person) })).toEqual(mismatch)
    expect(await create(foreignHandler, person, {}, beta)).toEqual(mismatch)
  }, 60_000)
})
