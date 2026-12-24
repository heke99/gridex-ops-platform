// r4456: 14.2, 14.2b, F10, T18, G2-Z09B-MANADSSTART, G2-BRP-ANSVAR
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import {
  A, B, BRP, GRID, OTHER_BRP, approvedBrp, createRegisteredSupplyDatabase, OTHER_GRID,
  must, registerBrp, reviewBrp, revokeBrp, type Tenant,
} from './helpers/registeredSupplyBasisFixture'

const id = (n: number) => `14200000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = {
  ...A, company: id(1), registrar: id(2), reviewer: id(3), supplier: '21660', legalActor: id(4),
  customer: id(5), point: id(6), contract: id(7), site: id(8), pointId: '735999888000000031',
}
const companies = [A, B, own]
const second = { ...A, point: id(50), pointId: '735999888000000048', contract: id(51) }
const third = { ...A, point: id(52), pointId: '735999888000000055', contract: id(53) }
const points = [...companies, second, third]
const period = (t: Tenant) => id(10 + points.indexOf(t))
const underlay = (t: Tenant, month = 7) => id((month === 7 ? 20 : 40) + points.indexOf(t))
const registration = { environment: 'production', validFrom: '2027-06-01' }
const change = { ...registration, validFrom: '2027-07-16', brpEdielId: OTHER_BRP.ediel }
let db: PGlite

type Day = {
  day: string
  kwh: string
  registryGroundId: string | null
  registeredBrpEdielId: string | null
  z09: { brpEdielId: string; aperakConfirmed: boolean; sourceRevoked: boolean } | null
}
type Result = { days: Day[]; marketActivationProven: false; totalKwh: string } | null
const read = async (t: Tenant, source = t) => (await db.query<{ result: Result }>(
  'select gridex_brp_changes.reconcile_underlay_v1($1::uuid,$2::uuid) result',
  [t.company, underlay(source)],
)).rows[0].result

// Juli och augusti i svensk sommartid börjar en timme före det första marknadsdygnet.
async function seedMonth(t: Tenant, month: 7 | 8 = 7) {
  const count = t === B ? 2976 : 744
  const interval = t === B ? '15 minutes' : '1 hour'
  const start = `2027-0${month}-01`
  const end = `2027-0${month + 1}-01`
  const area = t === third ? OTHER_GRID : GRID
  if (month === 7 && !companies.includes(t)) await db.exec(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
    values ('${t.point}','${t.company}','${t.customer}','${t.site}','${t.pointId}','${area.ediel}','${area.area}')`)
  if (month === 7 && companies.includes(t)) await db.exec(`
    insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${t.company}','production','${t.legalActor}','EdielId','${t.supplier}','2027-01-01');
    ${t === own ? '' : `insert into public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
      values ('${t.company}','production','${own.legalActor}','ediel_transport_agent',true,'2027-01-01');`}`)
  if (month === 7) await db.exec(`
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
      values ('${period(t)}','${t.company}','${t.customer}','${t.point}','${t.contract}','2027-06-01','2027-06-01 00:00+01');`)
  await db.exec(`
    insert into public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
      billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
      total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
      values ('${underlay(t, month)}','${t.company}','${t.customer}','${t.point}','${t.contract}','${period(t)}',
        '${start}','${end}',2027,${month},${count},0,${count}*0.125,123.45,'normalized_metering_values','ready','validated',
        '{"billing_period_start_instant":"${start}T00:00:00+02:00","billing_period_end_instant":"${end}T00:00:00+02:00"}');
    with sources as (
      insert into public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
        period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
      select '${t.company}','${t.customer}','${t.point}','${period(t)}',d,d+interval '${interval}',
        0.125,'ediel_utilts','${area.area}','billable','eligible'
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
  for (const t of companies) await seedMonth(t)
  await db.exec('set session_replication_role=origin')
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

it('stämmer av fakturans alla kWh en gång per marknadsdygn i tre bolag med samma nätområde', async () => {
  const totals = () => db.query<{amount: string}>(
    'select total_sek_ex_vat::text amount from public.billing_underlays where company_id=any($1::uuid[]) order by id',
    [companies.map(t => t.company)],
  )
  const before = (await totals()).rows
  expect(before).toEqual(companies.map(() => ({ amount: '123.45' })))
  for (const t of companies) {
    const first = await approvedBrp(db, t, { ...registration, brpEdielId: t === B ? OTHER_BRP.ediel : BRP.ediel })
    const last = t === A ? await approvedBrp(db, t, change) : first
    const result = await read(t)
    expect(result).toMatchObject({ marketActivationProven: false, totalKwh: t === B ? '372.000' : '93.000' })
    expect(result?.days).toHaveLength(32)
    for (const [i, day] of result!.days.entries()) {
      expect(day).toEqual({
        day: i === 0 ? '2027-06-30' : `2027-07-${String(i).padStart(2, '0')}`,
        kwh: String((i === 0 ? 1 : i === 31 ? 23 : 24) * (t === B ? 0.5 : 0.125)),
        registryGroundId: (i < 16 ? first : last).registryGroundId,
        registeredBrpEdielId: t === B || (i >= 16 && t === A) ? OTHER_BRP.ediel : BRP.ediel,
        z09: null,
      })
    }
    for (const other of companies.filter(candidate => candidate !== t)) expect(await read(t, other)).toBeNull()
  }
  expect((await totals()).rows).toEqual(before)
})

it('skiljer godkännande från anmäld Z09 och APERAK samt låter aldrig återkallelse återuppliva ett äldre ansvar', async () => {
  await approvedBrp(db, A, registration)
  await approvedBrp(db, A, { ...change, environment: 'test' })
  await approvedBrp(db, A, { ...change, direction: 'production' })
  const pending = await must(registerBrp(db, A, change))
  await db.exec(`set local session_replication_role=replica;
    insert into gridex_brp_changes.period_versions(event_id,company_id,environment,supply_period_id,effective_at,brp_actor_id,
      brp_ediel_id,source_message_id,source_payload_hash)
      values ('${id(30)}','${A.company}','production','${period(A)}','2027-07-16 00:00+01','${OTHER_BRP.actor}',
        '${OTHER_BRP.ediel}',gen_random_uuid(),repeat('a',64)),
      ('${id(31)}','${A.company}','test','${period(A)}','2027-07-17 00:00+01','${BRP.actor}',
        '${BRP.ediel}',gen_random_uuid(),repeat('b',64));
    insert into gridex_brp_changes.confirmations(event_id,company_id,environment,message_id)
      values ('${id(30)}','${A.company}','production',gen_random_uuid());
    set local session_replication_role=origin;`)
  const result = await read(A)
  expect(result?.marketActivationProven).toBe(false)
  expect(result?.days[15].z09).toBeNull()
  expect(result?.days[17]).toMatchObject({
    registeredBrpEdielId: BRP.ediel,
    z09: { brpEdielId: OTHER_BRP.ediel, aperakConfirmed: true, sourceRevoked: false },
  })
  expect((await read(B))?.days[17]).toMatchObject({ registeredBrpEdielId: null, z09: null })
  await must(reviewBrp(db, A, pending))
  expect((await read(A))?.days[17].registeredBrpEdielId).toBe(OTHER_BRP.ediel)
  await revokeBrp(db, A, pending.registrationId)
  const revoked = await read(A)
  expect(revoked?.days[15].registeredBrpEdielId).toBe(BRP.ediel)
  expect(revoked?.days[16]).toMatchObject({ registeredBrpEdielId: null, registryGroundId: null })
})

it('prövar Z09B-undantaget vid bortfall för berörd anläggning, miljö och bolag', async () => {
  const exemption = async (t: Tenant, env = 'production', point = t.point) => (await db.query<{ basis: string | null }>(
    `select gridex_brp_changes.notice_exemption_v1($1,$2,$3,$4,null,'2027-07-16 00:00+01','2027-07-15 12:00+01') basis`,
    [t.company, env, point, period(t)],
  )).rows[0].basis
  expect(await exemption(A)).toBeNull()
  await db.exec(`set local session_replication_role=replica;
    insert into public.ediel_brp_loss_notices(company_id,environment,metering_point_id,notified_at,
      source_reference,source_sha256,restore_due_at,rule_id,edition_hash,period_mode,registered_by)
    values ('${A.company}','production','${A.point}','2027-07-15 10:00+01','Syntetiskt bortfall',repeat('1',64),
      '2027-07-16 10:00+01','BRP-BORTFALL-FRIST',repeat('2',64),'manuell','${A.registrar}');
    set local session_replication_role=origin;`)
  expect(await exemption(A)).toBe('brp_loss_restoration')
  expect(await exemption(A, 'test')).toBeNull()
  expect(await exemption(A, 'production', B.point)).toBeNull()
  for (const t of [B, own]) expect(await exemption(t, 'production', A.point)).toBeNull()
})

it.each([
  "update public.customer_supply_periods set market_start_at='2027-07-14 00:00+01' where company_id=$1",
  "update public.customer_supply_periods set market_end_at='2027-07-23 00:00+01' where company_id=$1",
  "update public.customer_supply_periods set status='cancelled' where company_id=$1",
  "update public.billing_underlays set total_kwh=total_kwh+0.001 where company_id=$1",
  "update public.billing_underlay_items set period_end=period_end+interval '1 minute' where company_id=$1",
  "delete from public.billing_underlay_items where company_id=$1 and period_start='2027-07-16 00:00+01'",
  "update public.billing_underlay_items set grid_area='OVR' where company_id=$1",
  "update public.billing_underlay_items set source_normalized_metering_value_id=gen_random_uuid() where company_id=$1",
])('avstår från en ofullständig eller motsägande summering (%s)', async sql => {
  await db.exec('set local session_replication_role=replica')
  await db.query(sql, [A.company])
  await db.exec('set local session_replication_role=origin')
  expect(await read(A)).toBeNull()
  expect((await read(own))?.totalKwh).toBe('93.000')
})

it('öppnar ingen klientväg till fakturor', async () => {
  const grants = await db.query<{ allowed: boolean }>(`select bool_or(has_function_privilege(r,
    'gridex_brp_changes.reconcile_underlay_v1(uuid,uuid)','execute')) allowed
    from unnest(array['anon','authenticated','service_role']) r`)
  expect(grants.rows[0].allowed).toBe(false)
})

it('stämmer bara av styrkta dygn och ger ett ärende när ett enda dygn saknas vid omkörning', async () => {
  await db.exec(addProductionConstraints(false))
  await prepareServiceRole(db)
  await db.query("update public.companies set billing_provider_environment='production' where id=any($1::uuid[])", [companies.map(t=>t.company)])
  for (const t of companies) {
    await approvedBrp(db, t, t === B ? { ...registration, validFrom: '2027-07-01' } : registration)
    if (t === A) await approvedBrp(db, t, change)
    await db.exec('set local role service_role')
    const token = id(80 + companies.indexOf(t))
    const [run] = (await db.query<{run:string}>(
      "select public.gridex_begin_monthly_billing_run_v1($1,'2027-07',$2,$3) run",
      [t.company,t.registrar,token],
    )).rows
    const check = (scope: Tenant, source: Tenant) => db.query<{result: { settledDays:number; heldDays:number }}>(
      'select public.gridex_reconcile_brp_days_v1($1,$2,$3,$4) result',
      [scope.company,run.run,token,underlay(source)],
    )
    for (let retry=0;retry<2;retry++) {
      const { rows } = await check(t,t)
      expect(rows[0].result).toMatchObject(t === B ? {settledDays:31,heldDays:1} : {settledDays:32,heldDays:0})
    }
    const other = t === B ? own : B
    expect((await check(t,other)).rows[0].result).toBeNull()
    await db.exec('savepoint cross_company')
    await expect(check(other,other)).rejects.toThrow('brp_reconciliation_scope')
    await db.exec('rollback to cross_company;reset role')
  }
  expect((await db.query(`select company_id,metering_point_id,metadata->>'marketDay' as day
    from public.customer_operation_tasks where task_type='brp_daily_review'`)).rows)
    .toEqual([{company_id:B.company,metering_point_id:null,day:'2027-06-30'}])
})

async function production() {
  await db.exec(addProductionConstraints(false))
  await prepareServiceRole(db)
  await db.query("update public.companies set billing_provider_environment='production' where id=any($1::uuid[])", [companies.map(t=>t.company)])
}

async function monthlyRun(t: Tenant, month: 7 | 8 = 7) {
  const token = id(month * 100 + companies.indexOf(t))
  await db.exec('set local role service_role')
  const [{ run }] = (await db.query<{run:string}>(
    'select public.gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) run',
    [t.company,`2027-0${month}`,t.registrar,token],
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

it('samlar saknad registrering per bolag och område och räknar varje punkt en gång', async () => {
  await db.exec('set local session_replication_role=replica')
  await seedMonth(second)
  await seedMonth(third)
  await db.exec('set local session_replication_role=origin')
  await production()
  const ids = new Set<string>()
  for (const t of companies) {
    const run = await monthlyRun(t)
    expect(await run()).toMatchObject({ heldDays: 32, settledDays: 0 })
    const first = await tasks(t)
    expect(first).toHaveLength(1)
    expect(first[0].metadata).toMatchObject({ gridArea:GRID.area, marketDayFrom:'2027-06-30',marketDayTo:'2027-07-31',pointCount:1 })
    expect(first[0].title).toContain('2027-06-30')
    expect(first[0].title).toContain('2027-07-31')
    ids.add(first[0].id)
    expect(await run()).toMatchObject({ heldDays: 32, settledDays: 0 })
    expect(await tasks(t)).toEqual(first)
    if (t === A) {
      await run(second)
      await run(second)
      await run(third)
      const rows = await tasks(A)
      expect(rows).toHaveLength(2)
      expect(rows.find(r => r.id === first[0].id)?.metadata).toMatchObject({ gridArea:GRID.area,pointCount:2 })
      expect(rows.find(r => r.id !== first[0].id)?.metadata).toMatchObject({ gridArea:OTHER_GRID.area,pointCount:1 })
      await approvedBrp(db, A, registration)
      await run(second)
      expect((await tasks(A)).find(r => r.id === first[0].id)?.metadata.pointCount).toBe(1)
      await run()
      await run()
      expect(await tasks(A)).toMatchObject([{ metadata:{gridArea:OTHER_GRID.area,pointCount:1} }])
      expect((await db.query('select status,resolved_at is not null resolved from public.customer_operation_tasks where company_id=$1 and id=$2',
        [A.company,first[0].id])).rows).toEqual([{status:'done',resolved:true}])
      expect((await db.query("select actor_type,previous_status,new_status from public.audit_logs where company_id=$1 and entity_id=$2 and new_status='done'",
        [A.company,first[0].id])).rows).toEqual([{actor_type:'system',previous_status:'open',new_status:'done'}])
    }
  }
  expect(ids.size).toBe(3)
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role:'authenticated',sub:B.registrar,aud:'authenticated' })])
  await db.exec('set local row_security=on; set local role authenticated')
  const visible = await db.query("select company_id,customer_id,title,description,metadata from public.customer_operation_tasks where task_type='brp_daily_review' and status='open'")
  expect(visible.rows).toMatchObject([{company_id:B.company,customer_id:null,title:expect.stringContaining(GRID.area),
    description:expect.stringContaining('1 mätpunkt'),metadata:{pointCount:1}}])
  expect(JSON.stringify(visible.rows)).not.toContain(B.point)
  expect(JSON.stringify(visible.rows)).not.toContain(B.customer)
  expect(JSON.stringify(visible.rows)).not.toContain(underlay(B))
})

it('avgränsar fel nätägare till rätt punkt, även när andra punkter i området är klara', async () => {
  await db.exec('set local session_replication_role=replica')
  await seedMonth(second)
  await db.exec('set local session_replication_role=origin')
  await production()
  await approvedBrp(db, A, registration)
  const run = await monthlyRun(A)
  for (const t of [A,second]) {
    await db.query('update public.metering_points set grid_owner_ediel_id=$3 where company_id=$1 and id=$2', [t.company,t.point,OTHER_GRID.ediel])
    expect(await run(t)).toMatchObject({heldDays:32})
    expect(await tasks(A,t.point)).toMatchObject([{metadata:{marketDayFrom:'2027-06-30',marketDayTo:'2027-07-31'}}])
  }
  expect(await tasks(A)).toEqual([])
  await db.query('update public.metering_points set grid_owner_ediel_id=$3 where company_id=$1 and id=$2',[A.company,second.point,GRID.ediel])
  expect(await run(second)).toMatchObject({heldDays:0})
  expect(await tasks(A,second.point)).toEqual([])
  expect(await tasks(A,A.point)).toHaveLength(1)
})

it('delar vid ett styrkt mellanrum och slår ihop först när även de dygnen saknar grund', async () => {
  await production()
  const earlier = await approvedBrp(db, A, { ...registration, validFrom: '2027-07-06' })
  const later = await approvedBrp(db, A, change)
  await revokeBrp(db, A, later.registrationId)
  const run = await monthlyRun(A)
  expect(await run()).toMatchObject({ heldDays: 22, settledDays: 10 })
  const split = await tasks(A)
  expect(split.map(t => [t.metadata.marketDayFrom,t.metadata.marketDayTo])).toEqual([
    ['2027-06-30','2027-07-05'], ['2027-07-16','2027-07-31'],
  ])
  await db.query("update public.customer_operation_tasks set status='in_progress' where company_id=$1 and id=$2", [A.company, split[1].id])
  await revokeBrp(db, A, earlier.registrationId)
  expect(await run()).toMatchObject({ heldDays: 32, settledDays: 0 })
  expect(await tasks(A)).toMatchObject([{ id: split[1].id, status:'in_progress', metadata: { marketDayFrom:'2027-06-30', marketDayTo:'2027-07-31' } }])
  expect((await db.query('select status,metadata from public.customer_operation_tasks where company_id=$1 and id=$2', [A.company,split[0].id])).rows)
    .toMatchObject([{ status:'cancelled', metadata: { mergedIntoTaskId:split[1].id } }])
})

it.each([[7,8],[8,7]] as const)('utökar samma ärende från månad %i till %i trots gemensamt marknadsdygn', async (first, next) => {
  await db.exec('set local session_replication_role=replica')
  await seedMonth(A,8)
  await db.exec('set local session_replication_role=origin')
  await production()
  const run = await monthlyRun(A,first)
  expect(await run()).toMatchObject({ heldDays: 32 })
  const original = await tasks(A)
  expect(original).toHaveLength(1)
  const extend = await monthlyRun(A,next)
  expect(await extend()).toMatchObject({ heldDays: 32 })
  const merged = await tasks(A)
  expect(merged).toMatchObject([{ id:original[0].id, metadata:{ marketDayFrom:'2027-06-30', marketDayTo:'2027-08-31',pointCount:1 } }])
  await run()
  await extend()
  expect(await tasks(A)).toEqual(merged)
})

it('samlar tidigare dygnsuppgifter vid omkörning, bevarar historik och stänger aldrig ett annat bolags ärenden', async () => {
  await production()
  await db.exec(`insert into public.customer_operation_tasks(id,company_id,customer_id,metering_point_id,task_type,title,status,metadata) values
    ('${id(60)}','${A.company}','${A.customer}','${A.point}','brp_daily_review','Tidigare dygn','open','{"marketDay":"2027-07-01","billingUnderlayId":"${underlay(A)}"}'),
    ('${id(61)}','${A.company}','${A.customer}','${A.point}','brp_daily_review','Tidigare dygn','blocked','{"marketDay":"2027-07-02","billingUnderlayId":"${underlay(A)}","note":"utreds"}'),
    ('${id(62)}','${B.company}','${B.customer}','${B.point}','brp_daily_review','Tidigare dygn','open','{"marketDay":"2027-07-01","billingUnderlayId":"${underlay(B)}"}'),
    ('${id(63)}','${A.company}','${A.customer}','${A.point}','brp_daily_review','Tidigare dygn','done','{"marketDay":"2027-07-02","billingUnderlayId":"${underlay(A)}"}');`)
  await (await monthlyRun(A))()
  const [area] = await tasks(A)
  expect(area.metadata).toMatchObject({marketDayFrom:'2027-06-30',marketDayTo:'2027-07-31',pointCount:1})
  expect(await tasks(A,A.point)).toEqual([])
  expect(await tasks(B,B.point)).toMatchObject([{id:id(62),status:'open'}])
  expect((await db.query('select status,metadata from public.customer_operation_tasks where company_id=$1 and metering_point_id=$2 order by id',
    [A.company,A.point])).rows).toMatchObject([
    {status:'cancelled',metadata:{mergedIntoTaskId:area.id}},
    {status:'cancelled',metadata:{mergedIntoTaskId:area.id,note:'utreds'}},
    {status:'done',metadata:{marketDay:'2027-07-02'}},
  ])
})

it('avvisar kundlösa ärenden utan avgränsat områdesunderlag', async () => {
  await production()
  for (const type of ['brp_daily_review','manual_review']) {
    await db.exec('savepoint invalid')
    await expect(db.query("insert into public.customer_operation_tasks(company_id,task_type,title) values ($1,$2,'Saknas')", [A.company,type]))
      .rejects.toThrow('customer_operation_tasks_customer_id_state_check')
    await db.exec('rollback to invalid')
  }
})
