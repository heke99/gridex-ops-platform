// r4456 G2-BRP-ANSVAR. Även interna utkast kräver ordinarie dygnsavstämning.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { A, B, GRID, call, createRegisteredSupplyDatabase, must, type Caller } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

let db: PGlite
const underlay = randomUUID()
const period = randomUUID()
const token = randomUUID()
let run: string

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20270120679293_internal_monthly_brp_review')
  await prepareServiceRole(db)
  // Ett helt mätdygn utan styrkt balansansvar måste kvarstå för granskning.
  await db.exec(`set session_replication_role=replica;
    insert into public.invoice_provider_catalog(provider,label,selectable)
      values ('file_export','Test',true) on conflict (provider) do nothing;
    insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
      values ('${period}','${A.company}','${A.customer}','${A.point}','${A.contract}','2027-01-31','2027-01-31 00:00+01');
    insert into public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
      billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
      total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
      values ('${underlay}','${A.company}','${A.customer}','${A.point}','${A.contract}','${period}',
        '2027-01-31','2027-02-01',2027,1,1,0,24,24,'normalized_metering_values','ready','validated',
        '{"billing_period_start_instant":"2027-01-31T00:00:00+01:00","billing_period_end_instant":"2027-02-01T00:00:00+01:00"}');
    with source as (
      insert into public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
        period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
      values ('${A.company}','${A.customer}','${A.point}','${period}','2027-01-31 00:00+01','2027-02-01 00:00+01',
        24,'ediel_utilts','${GRID.area}','billable','eligible') returning *
    )
    insert into public.billing_underlay_items(company_id,billing_underlay_id,customer_id,metering_point_id,contract_id,
      source_normalized_metering_value_id,source_table,period_start,period_end,quantity,quantity_kwh,unit,grid_area)
    select company_id,'${underlay}',customer_id,metering_point_id,'${A.contract}',id,'normalized_metering_values',
      period_start,period_end,quantity_kwh,quantity_kwh,unit,grid_area from source;
    set session_replication_role=origin;`)
}, 150_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('begin')
  await db.query(`update companies set status='active', is_active=true, is_paused=false,
    billing_provider_environment=null, operating_environment='production', billing_automation_enabled=true,
    invoice_export_enabled=false, invoice_export_target_system=null, billing_settings=jsonb_build_object(
      'monthly_drafts',jsonb_build_object('company_id',id,'mode','internal','environment','production'))
    where id=$1`, [A.company])
  run = await must(call<string>(db, 'service_role', 'gridex_begin_monthly_billing_run_v1', {
    p_company_id: A.company, p_period_month: '2027-01', p_actor_user_id: A.registrar, p_lock_token: token,
  }))
  expect(run).toBeTruthy()
})
afterEach(async () => { await db.exec('rollback') })

function reconcile(patch: Record<string, unknown> = {}, actor: Caller = 'service_role') {
  return call(db, actor, 'gridex_reconcile_brp_days_v1', {
    p_company_id: A.company, p_run_id: run, p_lock_token: token, p_underlay_id: underlay, ...patch,
  })
}

it.each(['internal', 'provider'])('avstämning för %s stoppar ett ej styrkt dygn även vid omkörning', async mode => {
  if (mode === 'provider') await db.query(
    "update companies set billing_provider_environment='production',billing_settings='{}' where id=$1", [A.company])
  const receipt = await must(reconcile())
  expect(receipt).toMatchObject({ underlayId: underlay, heldDays: 1, settledDays: 0, days: [{ day: '2027-01-31' }] })
  expect(await must(reconcile())).toEqual(receipt)
  expect((await db.query("select company_id from customer_operation_tasks where task_type='brp_daily_review'")).rows)
    .toEqual([{ company_id: A.company }])
  expect((await db.query('select 1 from customer_invoices union all select 1 from invoice_export_items')).rows).toEqual([])
})

it.each([
  "billing_settings='{}'",
  `billing_settings=jsonb_set(billing_settings,'{monthly_drafts,company_id}','"${B.company}"')`,
  `billing_settings=jsonb_set(billing_settings,'{monthly_drafts,mode}','"external"')`,
  `billing_settings=jsonb_set(billing_settings,'{monthly_drafts,environment}','"test"')`,
  "operating_environment='test'", "billing_provider_environment='test'", "invoice_export_target_system='file_export'",
  'invoice_export_enabled=true', 'billing_automation_enabled=false', 'is_paused=true', 'is_active=false',
])('nekar ändrad konfiguration (%s)', async setting => {
  await db.query(`update companies set ${setting} where id=$1`, [A.company])
  expect(await reconcile()).toMatchObject({ error: { code: '42501', message: 'brp_reconciliation_scope' } })
})

it('avvisar andra bolag, fel körning, fel lås och direktanrop', async () => {
  for (const patch of [{ p_company_id: B.company }, { p_run_id: randomUUID() }, { p_lock_token: randomUUID() }]) {
    expect(await reconcile(patch)).toMatchObject({ error: { code: '42501', message: 'brp_reconciliation_scope' } })
  }
  for (const actor of ['anon', { user: A.registrar }] as const) {
    expect(await reconcile({}, actor)).toMatchObject({ error: { code: '42501' } })
  }
  expect((await db.query("select 1 from customer_operation_tasks where task_type='brp_daily_review'")).rows).toEqual([])
})

it.each([
  "metadata=metadata-'source'",
  "metadata=jsonb_set(metadata,'{run_id}', to_jsonb(gen_random_uuid()))",
  "metadata=jsonb_set(metadata,'{approval_required}','false')",
  "metadata=jsonb_set(metadata,'{metering_autopilot}','false')",
  'export_requested=true', 'export_confirmed=true',
])('nekar annat uppdrag eller export (%s)', async setting => {
  await db.query(`update billing_automation_runs set ${setting} where id=$1 and company_id=$2`, [run, A.company])
  expect(await reconcile()).toMatchObject({ error: { code: '42501', message: 'brp_reconciliation_scope' } })
  expect((await db.query("select 1 from customer_operation_tasks where task_type='brp_daily_review'")).rows).toEqual([])
})

it('bevarar båda exakta förlagorna utanför urvalet och avvisar alla andra avtryck', async () => {
  const change = readFileSync('supabase/migrations/20270120679293_internal_monthly_brp_review.sql', 'utf8')
  const digest = (body: string) => createHash('sha256').update(body).digest('hex')
  const read = async () => (await db.query<{ body: string; ddl: string }>(
    `select prosrc as body, pg_get_functiondef(oid) as ddl from pg_proc
       where oid='public.gridex_reconcile_brp_days_v1(uuid,uuid,uuid,uuid)'::regprocedure`,
  )).rows[0]
  const { body, ddl } = await read()
  const previous = change.split('$old$')[1]
  const revised = change.split('$new$')[1]
  const original = body.replace(revised, previous)
  // Endast i provet återskapas de två förlagorna, även efter ny schemaexport.
  const snapshot = original.replaceAll('\n\n\n', '\n\n')
  const migrated = snapshot
    .replace('\n\n  PERFORM FROM public.customers c JOIN', '\n\n\n  PERFORM FROM public.customers c JOIN')
    .replace('\n\n    IF is_area AND NOT isempty(remaining)', '\n\n\n    IF is_area AND NOT isempty(remaining)')
  expect([digest(snapshot), digest(migrated)]).toEqual([
    '293d34712f23165f318d10fec2d5e70dcfdb0f0b74f6b379c8da72094de9674c',
    '75db51dc292d709d6edac0c35e5453583e2392788530482e4d8b718c48c7fc58',
  ])
  for (const source of [snapshot, migrated]) {
    await db.exec(ddl.replace(body, source))
    await db.exec(change)
    expect((await read()).body).toBe(source.replace(previous, revised))
    const changed = source + '\n'
    await db.exec(ddl.replace(body, changed))
    await db.exec('savepoint wrong_source')
    await expect(db.exec(change)).rejects.toThrow('unexpected_brp_day_review_source')
    await db.exec('rollback to savepoint wrong_source')
    expect((await read()).body).toBe(changed)
  }
})
