// r4456: 14.2, F10, T18, G2-Z09B-MANADSSTART, G2-BRP-ANSVAR
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import {
  A, B, BRP, GRID, OTHER_BRP, approvedBrp, createRegisteredSupplyDatabase,
  must, registerBrp, reviewBrp, revokeBrp, type Tenant,
} from './helpers/registeredSupplyBasisFixture'

const id = (n: number) => `14200000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = {
  ...A, company: id(1), registrar: id(2), reviewer: id(3), supplier: '21660', legalActor: id(4),
  customer: id(5), point: id(6), contract: id(7), site: id(8), pointId: '735999888000000031',
}
const companies = [A, B, own]
const period = (t: Tenant) => id(10 + companies.indexOf(t))
const underlay = (t: Tenant) => id(20 + companies.indexOf(t))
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

// Juli i svensk sommartid börjar en timme före det första marknadsdygnet.
async function seedMonth(t: Tenant) {
  const count = t === B ? 2976 : 744
  const interval = t === B ? '15 minutes' : '1 hour'
  await db.exec(`
    insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${t.company}','production','${t.legalActor}','EdielId','${t.supplier}','2027-01-01');
    ${t === own ? '' : `insert into public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from)
      values ('${t.company}','production','${own.legalActor}','ediel_transport_agent',true,'2027-01-01');`}
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
      values ('${period(t)}','${t.company}','${t.customer}','${t.point}','${t.contract}','2027-06-01','2027-06-01 00:00+01');
    insert into public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
      billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
      total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
      values ('${underlay(t)}','${t.company}','${t.customer}','${t.point}','${t.contract}','${period(t)}',
        '2027-07-01','2027-08-01',2027,7,${count},0,${count}*0.125,123.45,'normalized_metering_values','ready','validated',
        '{"billing_period_start_instant":"2027-07-01T00:00:00+02:00","billing_period_end_instant":"2027-08-01T00:00:00+02:00"}');
    with sources as (
      insert into public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
        period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
      select '${t.company}','${t.customer}','${t.point}','${period(t)}',d,d+interval '${interval}',
        0.125,'ediel_utilts','${GRID.area}','billable','eligible'
      from generate_series('2027-07-01 00:00+02'::timestamptz,
        '2027-08-01 00:00+02'::timestamptz-interval '${interval}',interval '${interval}') d
      returning *
    )
    insert into public.billing_underlay_items(company_id,billing_underlay_id,customer_id,metering_point_id,contract_id,
      source_normalized_metering_value_id,source_table,period_start,period_end,quantity,quantity_kwh,unit,grid_area)
    select company_id,'${underlay(t)}',customer_id,metering_point_id,'${t.contract}',id,'normalized_metering_values',
      period_start,period_end,quantity_kwh,quantity_kwh,unit,grid_area from sources;`)
}

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20270120542200_brp_underlay_days')
  await applyForwardMigration(db, '20270120542201_brp_daily_review')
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

it('stämmer bara av styrkta dygn och ger ett ärende per saknat dygn vid omkörning', async () => {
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
    .toEqual([{company_id:B.company,metering_point_id:B.point,day:'2027-06-30'}])
})
