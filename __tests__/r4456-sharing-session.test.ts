// r4456: 18.4
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const names = ['gridex_energy_sharing_add_external_v1','gridex_energy_sharing_end_v1',
  'gridex_energy_sharing_pair_overview_v1','gridex_record_energy_sharing_pair_v1']
let db: PGlite
const catalogue = async () => (await db.query<{ proname: string; acl: string; prosecdef: boolean; config: string }>(
  'select proname,proacl::text acl,prosecdef,proconfig::text config from pg_proc where proname=any($1) order by 1',[names])).rows

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, { companyA: id(1), companyB: id(2), adminA: id(11), adminB: id(12) }, ['ediel.energy_sharing.manage'])
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  await db.exec(`insert into auth.sessions(id,user_id) values ('${id(91)}','${id(11)}'),('${id(92)}','${id(12)}')`)
}, 300_000)
afterAll(async () => db?.close())

async function run(session: string | null, sql: string, params: unknown[]) {
  return db.transaction(async tx => {
    const claims = { sub: id(11), role: 'authenticated', ...(session ? { session_id: session } : {}) }
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)])
    await tx.exec('set local role authenticated')
    return (await tx.query<{ r: unknown }>(sql, params)).rows[0].r
  })
}
// Ett ärende som saknas ger sitt eget besked först när behörigheten är prövad.
const calls: [string, unknown[], string][] = [
  ["select public.gridex_energy_sharing_add_external_v1($1,$2,'735000000000000003',0.2,'2027-01-01',null,'Handling') r", [id(1), id(31)], 'energy_sharing_case_not_found'],
  ["select public.gridex_energy_sharing_end_v1($1,$2,'2027-01-08','Avslut') r", [id(1), id(31)], 'energy_sharing_case_not_found'],
]
const overview = 'select public.gridex_energy_sharing_pair_overview_v1($1,$2) r'
const record = "select public.gridex_record_energy_sharing_pair_v1($1,$2,$3,$4,'{}') r"

it('kräver en gällande session i energidelningens fyra funktioner', async () => {
  const before = await catalogue()
  expect(before).toHaveLength(4)
  await applyForwardMigration(db, '20270120595000_sharing_current_session')
  expect(await catalogue()).toEqual(before)

  for (const session of [id(91), null]) {
    for (const [sql, params, message] of calls) await expect(run(session, sql, params)).rejects.toThrow(message)
    expect(await run(session, overview, [id(1), [id(31)]])).toEqual([])
  }
  // Avslutad session, en annan användares session och en session som har gått ut.
  await db.exec(`insert into auth.sessions(id,user_id,not_after) values ('${id(93)}','${id(11)}',now()-interval '1 minute')`)
  for (const session of [id(99), id(92), id(93)]) {
    for (const [sql, params] of calls) await expect(run(session, sql, params)).rejects.toThrow('energy_sharing_forbidden')
    await expect(run(session, overview, [id(1), [id(31)]])).rejects.toThrow('energy_sharing_forbidden')
    await expect(run(session, record, [id(1), id(31), id(41), id(51)])).rejects.toThrow('energy_sharing_forbidden')
  }
  // Bolagsgränsen är oförändrad.
  await expect(run(id(91), overview, [id(2), [id(31)]])).rejects.toThrow('energy_sharing_forbidden')
})

it('lämnar punktbytet till serverns egna flöden', async () => {
  const { rows } = await db.query(`select r, has_function_privilege(r,
    'public.gridex_transfer_metering_point_customer_v1(uuid,uuid,uuid,uuid,date)','execute') ok
    from unnest(array['anon','authenticated','service_role']) r order by r`)
  expect(rows).toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
})

it('släpper fram paranmälan till ärendets egen prövning med gällande session', async () => {
  await db.exec(`begin;set local session_replication_role=replica;
    insert into public.customers(id,company_id,customer_number) values ('${id(21)}','${id(1)}','K-1'),('${id(81)}','${id(1)}','M-1');
    insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id) values
      ('${id(41)}','${id(1)}','${id(21)}',gen_random_uuid(),'735000000000000001','735000000000000001'),
      ('${id(51)}','${id(1)}','${id(81)}',gen_random_uuid(),'735000000000000002','735000000000000002');
    insert into public.energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,sharing_start_date,confirmed_at,created_by)
      values ('${id(31)}','${id(1)}','${id(21)}','735000000000000001','bekraftad','2027-01-02','2027-01-01','2027-01-03','${id(11)}');
    insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values
      ('${id(61)}','${id(1)}','${id(31)}','735000000000000001','inmatning',0.8,'2027-01-01','${id(11)}'),
      ('${id(71)}','${id(1)}','${id(31)}','735000000000000002','uttag',0.6,'2027-01-01','${id(11)}');commit`)
  const params = [id(1), id(31), id(61), id(71)]
  await expect(run(id(91), record, params)).rejects.toThrow('energy_sharing_review_invalid')
  await expect(run(id(99), record, params)).rejects.toThrow('energy_sharing_forbidden')
})
