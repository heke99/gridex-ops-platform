// r4456: 19.10
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `19100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tenants = [1, 2, 3].map((n) => ({
  company: id(n),
  actor: id(10 + n),
  customer: id(20 + n),
  assignment: id(30 + n),
  active: id(40 + n),
  expired: id(50 + n),
  closed: id(60 + n),
  point: '73599900000000000' + n,
}))
const names = ['register', 'set_start', 'add_point', 'link_service', 'transition'].map(
  (s) => 'gridex_energy_sharing_' + s + '_v1',
)
let db: PGlite
const properties = async () =>
  (
    await db.query(
      `select oid::regprocedure::text as signature, proowner, proacl::text, prosecdef, proconfig::text
    from pg_proc where pronamespace='public'::regnamespace and proname=any($1) order by 1`,
      [names],
    )
  ).rows

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120595000_sharing_current_session')
  const before = await properties()
  expect(before).toHaveLength(5)
  await applyForwardMigration(db, '20270120596100_sharing_write_session')
  expect(await properties()).toEqual(before)
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
    begin; set local session_replication_role = replica;
    insert into permissions(key,name,is_active) values ('ediel.energy_sharing.manage','Delning',true),
      ('metering.write','Mätning',true) on conflict do nothing;
    ${tenants
      .map(
        (t) => `
      insert into auth.users(id,email_confirmed_at) values ('${t.actor}',now());
      insert into user_profiles(id,user_status) values ('${t.actor}','active');
      insert into companies(id,name,status,is_active) values ('${t.company}','Prov','active',true);
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values('${t.company}','${t.actor}','admin','active',true,now());
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${t.actor}','${t.company}',id,key,'allow','active',true from permissions
        where key in ('ediel.energy_sharing.manage','metering.write');
      insert into auth.sessions(id,user_id,not_after) values
        ('${t.active}','${t.actor}',now()+interval '1 hour'), ('${t.expired}','${t.actor}',now()-interval '1 minute'),
        ('${t.closed}','${t.actor}',null);
      delete from auth.sessions where id='${t.closed}';
      insert into customers(id,company_id,customer_number) values ('${t.customer}','${t.company}','K-1');
      insert into metering_points(company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,is_test_data)
        values ('${t.company}','${t.customer}',gen_random_uuid(),'${t.point}','${t.point}',true);
      insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,
        dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
        values ('${t.assignment}','${t.company}',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'${t.customer}',
          gen_random_uuid(),'test','V','energidelning',array['${t.point}'],array['8716867000030'],array['quantity'],
          '2027-01-31 23:00Z','2026-01-01Z','active',1);`,
      )
      .join('')}
    commit;`)
}, 180000)
afterAll(async () => db?.close())

async function command(actor: string, session: string, sql: string, args: string[]) {
  return db.transaction(async (tx) => {
    const claims = { sub: actor, role: 'authenticated', session_id: session }
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)])
    await tx.exec('set local role authenticated')
    return (await tx.query<{ value: string }>('select public.' + sql + ' as value', args)).rows[0].value
  })
}

it.each(tenants)('prövar varje skrivning för rätt användare, session och bolag $company', async (t) => {
  const other = tenants.find((o) => o.company !== t.company)!
  const step = async (call: string, ...args: string[]) => {
    const denied = { code: '42501', message: 'energy_sharing_forbidden' }
    for (const session of [t.closed, t.expired, other.active]) {
      await expect(command(t.actor, session, call, [t.company, ...args]), call).rejects.toMatchObject(denied)
    }
    await expect(command(other.actor, other.active, call, [t.company, ...args])).rejects.toMatchObject(denied)
    return command(t.actor, t.active, call, [t.company, ...args])
  }
  const caseId = await step("gridex_energy_sharing_register_v1($1,$2,$3,'2027-01-02Z',null,null)", t.customer, t.point)
  expect(await step("gridex_energy_sharing_set_start_v1($1,$2,'2027-02-01')", caseId)).toBe(caseId)
  const point = await step(
    "gridex_energy_sharing_add_point_v1($1,$2,$3,'uttag',0.5,'2027-02-01',null,null)",
    caseId,
    t.point,
  )
  const link = await step('gridex_energy_sharing_link_service_v1($1,$2,$3)', caseId, t.assignment)
  expect(await step("gridex_energy_sharing_transition_v1($1,$2,'granskning',null)", caseId)).toEqual({
    caseId,
    from: 'anmald',
    to: 'granskning',
  })
  expect(
    (
      await db.query(
        `select c.id, p.id as point, l.id as link, c.status, c.sharing_start_date::text as start
    from energy_sharing_cases c join energy_sharing_case_points p on p.case_id=c.id and p.company_id=c.company_id
    join energy_sharing_service_links l on l.case_id=c.id and l.company_id=c.company_id
    where c.company_id=$1 and c.customer_id=$2 and l.assignment_id=$3 and c.created_by=$4 and p.created_by=$4 and l.created_by=$4`,
        [t.company, t.customer, t.assignment, t.actor],
      )
    ).rows,
  ).toEqual([{ id: caseId, point, link, status: 'granskning', start: '2027-02-01' }])
  expect(
    (
      await db.query("select actor_user_id from audit_logs where company_id=$1 and action like 'energy_sharing.%'", [
        t.company,
      ])
    ).rows,
  ).toEqual(Array(5).fill({ actor_user_id: t.actor }))
})
