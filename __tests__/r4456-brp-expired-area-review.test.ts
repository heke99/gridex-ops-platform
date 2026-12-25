// r4456: 18.9, G2-BRP-ANSVAR. Ompröva områdesärenden från 14.2b med verklig avstämning.
import { readMigration } from './helpers/canonicalPgliteSchema'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration, isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { A, B, GRID, createRegisteredSupplyDatabase, type Tenant } from './helpers/registeredSupplyBasisFixture'

const id = (n: number) => `18900000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = {
  ...A, company: id(1), registrar: id(2), reviewer: id(3), supplier: '21660', legalActor: id(4),
  customer: id(5), point: id(6), contract: id(7), site: id(8), pointId: '735999888000000031',
}
const companies = [A, B, own]
const second = { ...A, point: id(50), pointId: '735999888000000048', contract: id(51) }
const points = [...companies, second]
const period = (t: Tenant) => id(10 + points.indexOf(t))
const underlay = (t: Tenant, month = 7) => id((month === 7 ? 20 : month === 8 ? 40 : 60) + points.indexOf(t))
let db: PGlite
const primary = id(80)

// Juli och augusti i svensk sommartid börjar en timme före det första marknadsdygnet.
async function seedMonth(t: Tenant, month: 7 | 8 | 9 = 7) {
  const count = (month === 9 ? 720 : 744) * (t === B ? 4 : 1)
  const interval = t === B ? '15 minutes' : '1 hour'
  const start = `2024-0${month}-01`
  const end = `2024-${String(month + 1).padStart(2, "0")}-01`
  if (month === 7 && !companies.includes(t)) await db.exec(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
    values ('${t.point}','${t.company}','${t.customer}','${t.site}','${t.pointId}','${GRID.ediel}','${GRID.area}')`)
  if (month === 7 && companies.includes(t)) await db.exec(`
    insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${t.company}','production','${t.legalActor}','EdielId','${t.supplier}','2024-01-01');
    ${t === own ? '' : `insert into public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
      values ('${t.company}','production','${own.legalActor}','ediel_transport_agent',true,'2024-01-01');`}`)
  if (month === 7) await db.exec(`
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
      values ('${period(t)}','${t.company}','${t.customer}','${t.point}','${t.contract}','2024-06-01','2024-06-01 00:00+01');`)
  await db.exec(`
    insert into public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
      billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
      total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
      values ('${underlay(t, month)}','${t.company}','${t.customer}','${t.point}','${t.contract}','${period(t)}',
        '${start}','${end}',2024,${month},${count},0,${count}*0.125,123.45,'normalized_metering_values','ready','validated',
        '{"billing_period_start_instant":"${start}T00:00:00+02:00","billing_period_end_instant":"${end}T00:00:00+02:00"}');
    with sources as (
      insert into public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
        period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
      select '${t.company}','${t.customer}','${t.point}','${period(t)}',d,d+interval '${interval}',
        0.125,'ediel_utilts','${GRID.area}','billable','eligible'
      from generate_series('${start} 00:00+02'::timestamptz,
        '${end} 00:00+02'::timestamptz-interval '${interval}',interval '${interval}') d
      returning *
    )
    insert into public.billing_underlay_items(company_id,billing_underlay_id,customer_id,metering_point_id,contract_id,
      source_normalized_metering_value_id,source_table,period_start,period_end,quantity,quantity_kwh,unit,grid_area)
    select company_id,'${underlay(t, month)}',customer_id,metering_point_id,'${t.contract}',id,'normalized_metering_values',
      period_start,period_end,quantity_kwh,quantity_kwh,unit,grid_area from sources;`)
}

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20270120542200_brp_underlay_days')
  await applyForwardMigration(db, '20270120542201_brp_daily_review')
  await applyForwardMigration(db, '20270120542202_brp_review_periods')
  const catalog = readMigration('20261001070000_ediel_finance_copy_class_retention.sql')
  await db.exec(catalog.match(/^INSERT INTO gridex_ediel_retention[.]finance_class_catalog[\s\S]*?;$/m)![0])
  await db.exec(`set session_replication_role=replica;
    insert into public.companies(id,name,status,is_active) values('${own.company}','Gridex egen elhandel','active',true);
    insert into auth.users(id,email_confirmed_at) values ('${own.registrar}',now()),('${own.reviewer}',now());
    insert into public.user_profiles(id,user_status) values ('${own.registrar}','active'),('${own.reviewer}','active');
    insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${own.company}','${own.registrar}','admin','active',true,now()),('${own.company}','${own.reviewer}','admin','active',true,now());
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from public.permissions p
      cross join public.company_memberships m where m.company_id='${own.company}';
    insert into public.customers(id,company_id,customer_type,full_name) values ('${own.customer}','${own.company}','private','Syntetisk kund');
    insert into public.customer_sites(id,company_id,customer_id) values ('${own.site}','${own.company}','${own.customer}');
    insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
      values ('${own.point}','${own.company}','${own.customer}','${own.site}','${own.pointId}','${GRID.ediel}','${GRID.area}');`)
  await db.exec(`
    insert into customers(id,company_id,customer_type,full_name,customer_number,status)
      values ('${primary}','${A.company}','private','Testkund','PROV-80','active');
    update customer_contracts set status='terminated',signed_at='2024-01-01',ends_at='2024-10-10'
      where id='${A.contract}' and company_id='${A.company}';`)
  for (const t of points) await seedMonth(t)
  await seedMonth(A, 8)
  await seedMonth(A, 9)
  await db.exec(`update customer_supply_periods set status='ended',market_end_at='2024-10-11 00:00+01',end_date='2024-10-10'
     where company_id='${A.company}' and customer_id='${A.customer}'`)
  await db.exec('set session_replication_role=origin')
  // Äldre poster från 14.2b, en utan kvarvarande fakturaunderlag och en styrkt.
  await db.exec(`
    insert into gridex_brp_changes.review_periods(company_id,grid_area,area_issue,point_id,customer_id,days) values
      ('${B.company}','GAM',true,'${B.point}','${B.customer}','{[2024-06-30,2024-07-01)}'),
      ('${A.company}','${GRID.area}',true,'${A.point}','${A.customer}','{[2024-07-12,2024-07-14)}');
    insert into customer_operation_tasks(id,company_id,task_type,title,metadata)
      values ('${id(90)}','${B.company}','brp_daily_review','Tidigare ärende',
      '{"source":"gridex_reconcile_brp_days_v1","gridArea":"GAM","marketDayFrom":"2024-06-30",
        "marketDayTo":"2024-06-30","marketDay":"2024-06-30","pointCount":1}');`)
  const migration = '20270120589001_brp_area_review_cleanup.sql'
  await applyForwardMigration(db, migration)
  if (isCaptured(migration)) {
    const upgrade = topLevelStatements(readMigration(migration)).filter(statement => statement.includes('DO $upgrade$'))
    expect(upgrade).toHaveLength(1)
    await db.exec(upgrade[0])
  }

}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin'); await production() })
afterEach(async () => { await db.exec('rollback') })

async function production() {
  await db.exec(addProductionConstraints(false))
  await prepareServiceRole(db)
  await db.query("update public.companies set billing_provider_environment='production' where id=any($1::uuid[])", [companies.map(t=>t.company)])
}

async function monthlyRun(t: Tenant, month: 7 | 8 | 9 = 7) {
  const token = id(month * 100 + companies.indexOf(t))
  await db.exec('set local role service_role')
  const [{ run }] = (await db.query<{run:string}>(
    'select public.gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) run',
    [t.company,`2024-0${month}`,t.registrar,token],
  )).rows
  await db.exec('reset role')
  return async (source = t) => {
    await db.exec('set local role service_role')
    const { rows } = await db.query<{result:{heldDays:number;settledDays:number}}>(
      'select public.gridex_reconcile_brp_days_v1($1,$2,$3,$4) result',
      [t.company,run,token,underlay(source,month)])
    await db.exec('reset role')
    return rows[0].result
  }
}

async function tasks(t: Tenant, point: string | null = null) {
  return (await db.query<{id:string;status:string;title:string;metadata:Record<string,unknown>}>(
    `select id,status,title,metadata from public.customer_operation_tasks
      where company_id=$1 and metering_point_id is not distinct from $2 and task_type='brp_daily_review'
        and status in ('open','in_progress','blocked','action_required')
      order by metadata->>'marketDayFrom',id`, [t.company,point])).rows
}

async function fail(t: Tenant, month = 7) {
  await db.query("update billing_underlays set status='failed' where company_id=$1 and id=$2", [t.company, underlay(t, month)])
}

async function periods(t: Tenant) {
  return (await db.query('select point_id,days::text from gridex_brp_changes.review_periods where company_id=$1 and area_issue', [t.company])).rows
}

async function closedOnce(t: Tenant, task: string) {
  expect(await periods(t)).toEqual([])
  expect(await tasks(t)).toEqual([])
  expect((await db.query(`select t.status,t.resolved_at is not null resolved,a.actor_type
    from customer_operation_tasks t join audit_logs a on a.company_id=t.company_id and a.entity_id=t.id::text
    where t.company_id=$1 and t.id=$2 and a.action='brp_daily_review_closed' and a.new_status='done'`,
  [t.company, task])).rows).toEqual([{ status: 'done', resolved: true, actor_type: 'system' }])
}

it('stänger en gång när sista underlaget faller bort i tre bolag med samma område', async () => {
  for (const t of companies) expect(await (await monthlyRun(t))()).toMatchObject({ heldDays: 32 })
  for (const t of companies) {
    const [task] = await tasks(t)
    expect(await periods(t)).toHaveLength(1)
    await fail(t)
    await fail(t)
    await closedOnce(t, task.id)
  }
})

it('behåller handläggarens ärende och räknar om antalet när en annan punkt återstår', async () => {
  const run = await monthlyRun(A)
  await run()
  await run(second)
  const [task] = await tasks(A)
  expect(task.metadata.pointCount).toBe(2)
  await db.query("update customer_operation_tasks set status='in_progress' where id=$1 and company_id=$2", [task.id, A.company])
  await fail(second)
  expect(await periods(A)).toMatchObject([{ point_id: A.point }])
  expect(await tasks(A)).toMatchObject([{ id: task.id, status: 'in_progress', metadata: { pointCount: 1 } }])
})

it('behåller gemensamt marknadsdygn när juli faller bort men augusti återstår', async () => {
  await (await monthlyRun(A))()
  await (await monthlyRun(A, 8))()
  const [task] = await tasks(A)
  await fail(A)
  expect(await tasks(A)).toMatchObject([{ id: task.id, metadata: { marketDayFrom: '2024-07-31', marketDayTo: '2024-08-31' } }])
  await fail(A, 8)
  await closedOnce(A, task.id)
})

it('stänger efter sammanslagning trots att avtalskortets historik ligger kvar', async () => {
  const run = await monthlyRun(A)
  await run()
  const [task] = await tasks(A)
  await db.exec('set local role service_role')
  await db.query("select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett')", [A.company,primary,[A.customer],A.registrar])
  await db.exec('reset role')
  expect((await db.query('select merged_into_customer_id from customers where id=$1 and company_id=$2', [A.customer, A.company])).rows)
    .toEqual([{ merged_into_customer_id: primary }])
  await closedOnce(A, task.id)
  await run()
  await closedOnce(A, task.id)
})

it('städar gamla poster vid uppgradering utan att lägga till oprövade dagar', async () => {
  await closedOnce(B, id(90))
  expect(await periods(A)).toEqual([{ point_id: A.point, days: '{[2024-07-12,2024-07-14)}' }])
})

it('delar ärendet när just augusti faller bort och bevarar de två gemensamma gränsdygnen', async () => {
  for (const month of [7, 8, 9] as const) await (await monthlyRun(A, month))()
  const [task] = await tasks(A)
  await fail(A, 8)
  const split = await tasks(A)
  expect(split).toMatchObject([
    { id: task.id, metadata: { marketDayFrom: '2024-06-30', marketDayTo: '2024-07-31' } },
    { metadata: { marketDayFrom: '2024-08-31', marketDayTo: '2024-09-30' } },
  ])
  await fail(A, 7)
  expect(await tasks(A)).toEqual([split[1]])
  await fail(A, 9)
  await closedOnce(A, split[1].id)
})
