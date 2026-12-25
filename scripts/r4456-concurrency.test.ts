// r4456: 20.4, NY.53, NY.58, NY.68, G2-BRP-ANSVAR, PM.10, NY.54, NY.63
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LocalCluster, FixtureDatabase, locked } from './helpers/localConcurrency'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from '../__tests__/helpers/fullCanonicalSchemaDatabase'
import { addProductionConstraints } from '../__tests__/helpers/r443ProductionForm'
import { prepareServiceRole, pgliteServiceClient } from '../__tests__/helpers/pgliteServiceClient'
import { loadRetentionCatalogs } from '../__tests__/helpers/registeredSupplyBasisFixture'
import { readMigration } from '../__tests__/helpers/canonicalPgliteSchema'
import { applyForwardMigration } from '../__tests__/helpers/forwardMigration'

import {
  AGENT_CLIENTS,
  BUILD,
  createProductionActivationDatabase,
  outboundMessage,
  prepareAgentClients,
  PRODAT_ROUTE,
  FINGERPRINT,
} from '../__tests__/helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, approve, register, seed } from '../__tests__/helpers/newBusinessGateDatabase'
import { queue } from '../__tests__/helpers/responseStatusDatabase'

type Client = Awaited<ReturnType<LocalCluster['connect']>>
let cluster: LocalCluster
let owner: Client
let peers: Client[]
const fixture = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('@electric-sql/pglite', () => ({
  PGlite: class {
    constructor() {
      return new FixtureDatabase(owner)
    }
  },
}))
vi.mock('server-only', () => ({}))

beforeEach(async () => {
  cluster = new LocalCluster()
  owner = await cluster.start()
  peers = await Promise.all(Array.from({ length: 8 }, () => cluster.connect()))
  const ids = await Promise.all(
    [owner, ...peers].map(async (c) => (await c.query('select pg_backend_pid() pid')).rows[0].pid),
  )
  expect(new Set(ids).size).toBe(9)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await cluster.stop()
})

const companies = [1, 2, 3].map((n) => '20400000-0000-4000-8000-' + String(n).padStart(12, '0'))

it('13.7d: båda låsordningarna vid anmäld utflytt och omprövning i tre bolag', async () => {
  const db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120596000_planned_move_out_history_need')
  await db.exec(`INSERT INTO gridex_correction_process.epochs(table_name)
  SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  WHERE t.tgname='e035_process_after_write' ON CONFLICT DO NOTHING`)
  for (const company of companies) {
    await owner.query('set session_replication_role=replica')
    const {
      rows: [s],
    } = await owner.query<{ id: string; customer_id: string; metering_point_id: string }>(
      `
      insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date,
        market_start_at,status,source,source_process,source_message_id,metadata)
      values ($1,gen_random_uuid(),gen_random_uuid(),'2027-04-10','2027-04-11','2027-04-09 23:00Z',
        'active','ediel_qualified_source','supplier_switch_confirmation',gen_random_uuid(),
        '{"planned_end_source":"customer_lifecycle_close","planned_end_reason":"move_out","planned_end_recorded_at":"2027-04-09"}')
      returning id,customer_id,metering_point_id`,
      [company],
    )
    await owner.query('reset session_replication_role')
    const check = (reader: Client, end = '2027-04-11T23:00:00.000Z') =>
      reader.query('select gridex_underlay_generation.require_history_needs_v1($1,$2,$3)', [
        company,
        { billingMonth: '2027-04' },
        JSON.stringify([
          {
            underlayId: null,
            status: 'needs_review',
            historyNeed: {
              state: 'awaiting_qualification',
              customerId: s.customer_id,
              meteringPointId: s.metering_point_id,
              supplyPeriodId: s.id,
              start: '2027-04-09T23:00:00.000Z',
              end,
            },
          },
        ]),
      ])
    const lockPeriod = () =>
      owner.query('select id from customer_supply_periods where company_id=$1 and id=$2 for update', [company, s.id])
    await owner.query('begin')
    expect((await lockPeriod()).rows).toHaveLength(1)
    await Promise.all(peers.map((c) => locked(c, () => check(c))))
    await owner.query('commit')

    await Promise.all(
      peers.map(async (c) => {
        await c.query('begin')
        await check(c)
      }),
    )
    await locked(owner, lockPeriod)
    await Promise.all(peers.map((c) => c.query('commit')))
    expect((await lockPeriod()).rows).toHaveLength(1)
    await expect(check(owner, '2027-04-11T22:00:00.000Z')).rejects.toMatchObject({
      code: '22023',
      message: 'billing_underlay_history_need_period_changed',
    })
    await check(owner)
  }
  expect((await owner.query('select id from customer_supply_periods')).rows).toHaveLength(3)
  expect((await owner.query('select id from billing_underlays')).rows).toEqual([])
})

it('18.9: sista ogiltiga underlaget och åtta nya i samma område kan ta låset i båda ordningarna', async () => {
  const db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await loadRetentionCatalogs(db)
  for (const file of [
    '20270120542200_brp_underlay_days',
    '20270120542201_brp_daily_review',
    '20270120542202_brp_review_periods',
    '20270120589001_brp_area_review_cleanup',
  ])
    await applyForwardMigration(db, file)
  const catalog = readMigration('20261001070000_ediel_finance_copy_class_retention.sql')
  await db.exec(catalog.match(/^INSERT INTO gridex_ediel_retention[.]finance_class_catalog[\s\S]*?;$/m)![0])
  await db.exec(addProductionConstraints(false))
  await db.exec(`
SET session_replication_role=replica;
INSERT INTO gridex_correction_process.epochs(table_name)
  SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  WHERE t.tgname='e035_process_after_write' ON CONFLICT DO NOTHING;
CREATE TEMP TABLE sample AS
  SELECT n, company, gen_random_uuid() customer,
    gen_random_uuid() point, gen_random_uuid() site, gen_random_uuid() contract, gen_random_uuid() supply,
    gen_random_uuid() bill FROM generate_series(1,9) n cross join unnest(array[${companies.map((c) => `'${c}'::uuid`).join(',')}]) company;
INSERT INTO public.companies(id,name,status,is_active,billing_provider_environment)
  SELECT DISTINCT company,'Elhandel','active',true,'production' FROM sample;
INSERT INTO public.customers(id,company_id,customer_type,full_name)
  SELECT customer,company,'private','Syntetisk kund' FROM sample;
INSERT INTO public.customer_sites(id,company_id,customer_id) SELECT site,company,customer FROM sample;
INSERT INTO public.metering_points(id,company_id,customer_id,site_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
  SELECT point,company,customer,site,'7359998880'||lpad(n::text,8,'0'),'54321','TES' FROM sample;
INSERT INTO public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date,market_start_at)
  SELECT supply,company,customer,point,contract,'2027-01-01','2027-01-01 00:00+01' FROM sample;
INSERT INTO public.billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,supply_period_id,
    billing_period_start,billing_period_end,underlay_year,underlay_month,source_meter_value_count,missing_values_count,
    total_kwh,total_sek_ex_vat,source_system,readiness_status,status,payload)
  SELECT bill,company,customer,point,contract,supply,'2027-01-01','2027-02-01',2027,1,
    31,0,93,123.45,'normalized_metering_values','ready','validated','{}' FROM sample;
WITH sources AS (
  INSERT INTO public.normalized_metering_values(company_id,customer_id,metering_point_id,supply_period_id,
    period_start,period_end,quantity_kwh,source_type,grid_area,billing_status,billing_gate_status)
  SELECT company,customer,point,supply,d,d+interval '24 hours',3,'ediel_utilts','TES','billable','eligible'
  FROM sample CROSS JOIN generate_series('2027-01-01 00:00+01'::timestamptz,
    '2027-01-31 00:00+01'::timestamptz,interval '24 hours') d
  RETURNING *
)
INSERT INTO public.billing_underlay_items(company_id,billing_underlay_id,customer_id,metering_point_id,contract_id,
  source_normalized_metering_value_id,source_table,period_start,period_end,quantity,quantity_kwh,unit,grid_area)
  SELECT company,bill,customer,point,contract,id,'normalized_metering_values',period_start,period_end,quantity_kwh,quantity_kwh,unit,grid_area
    FROM sources JOIN sample ON company_id=company AND point=metering_point_id;
INSERT INTO public.automation_locks(lock_key,company_id,lock_token,locked_at,expires_at)
  SELECT 'billing-monthly-prepare:'||company||':2027-01',company,gen_random_uuid(),now(),now()+interval '6 hours' FROM (select distinct company from sample) firms;
INSERT INTO public.billing_automation_runs(company_id,billing_year,billing_month,period_month,status,lock_key,lock_token)
  SELECT company_id,2027,1,'2027-01','running',lock_key,lock_token FROM public.automation_locks
    WHERE lock_key like 'billing-monthly-prepare:%';
SET session_replication_role=origin;
  `)
  for (const company of companies) {
    const { rows: bills } = await owner.query<{ bill: string; run: string; token: string }>(
      `
      select bill,r.id as run,r.lock_token as token from sample s join billing_automation_runs r on r.company_id=s.company
      where company=$1 order by n`,
      [company],
    )
    expect(bills).toHaveLength(9)
    const reconcile = async (c: Client, n: number) => {
      const row = bills[n]
      const result = await c.query('select public.gridex_reconcile_brp_days_v1($1,$2,$3,$4) as receipt', [
        company,
        row.run,
        row.token,
        row.bill,
      ])
      expect(result.rows[0].receipt).toMatchObject({ heldDays: 31, settledDays: 0, underlayId: row.bill })
    }
    const fail = async (c: Client, n: number) => {
      const result = await c.query(
        "update billing_underlays set status='failed' where company_id=$1 and id=$2 and status='validated' returning id",
        [company, bills[n].bill],
      )
      expect(result.rows).toEqual([{ id: bills[n].bill }])
    }
    const assertArea = async (points: number) => {
      const { rows } = await owner.query(
        `select metadata->'pointCount' as points from customer_operation_tasks where
        company_id=$1 and task_type='brp_daily_review' and status='open' and metadata->>'gridArea'='TES'`,
        [company],
      )
      expect(rows).toEqual(points ? [{ points }] : [])
      expect(
        (
          await owner.query(
            'select point_id from gridex_brp_changes.review_periods where company_id=$1 and area_issue',
            [company],
          )
        ).rows,
      ).toHaveLength(points)
    }

    await reconcile(owner, 0)
    await assertArea(1)
    await owner.query('begin')
    await fail(owner, 0)
    await Promise.all(
      peers.map(async (c, i) => {
        await c.query('set role service_role')
        await locked(c, () => reconcile(c, i + 1))
      }),
    )
    await owner.query('commit')
    await assertArea(0)
    await Promise.all(peers.map((c, i) => reconcile(c, i + 1)))
    await assertArea(8)

    await owner.query('begin')
    await reconcile(owner, 1)
    await Promise.all(
      peers.map(async (c, i) => {
        await c.query('reset role')
        await locked(c, () => fail(c, i + 1))
      }),
    )
    await owner.query('commit')
    await assertArea(8)
    await Promise.all(peers.map((c, i) => fail(c, i + 1)))
    await assertArea(0)
    const closes = await owner.query(
      "select entity_id from audit_logs where company_id=$1 and action='brp_daily_review_closed'",
      [company],
    )
    expect(closes.rows).toHaveLength(2)
    expect(new Set(closes.rows.map((row) => row.entity_id)).size).toBe(2)
  }
})

vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => fixture.db) }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async (original) => ({
  ...(await original<object>()),
  readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }),
}))

it('18.3: en spärrad köpost återupptas och hämtas precis en gång per bolag', async () => {
  for (const [k, v] of Object.entries(BUILD)) vi.stubEnv(k, v)
  const db = (fixture.db = await createProductionActivationDatabase())
  await prepareAgentClients(db)
  await db.exec(addProductionConstraints(false))
  await db.exec(readMigration('20270120545200_resume_paused_business.sql'))
  const tenants = [...AGENT_CLIENTS, { company: GRIDEX, ediel: '54321', route: PRODAT_ROUTE }]
  for (const { company } of tenants) {
    await db.query("select public.ediel_save_production_terms_v1($1,$2,'receipt_terms',$3)", [
      company,
      APPROVER,
      JSON.stringify({
        termsText: 'Syntetiska mottagningsvillkor',
        priceModel: { model: 'synthetic' },
        validFrom: '2026-01-01',
        noticeScope: 'none',
      }),
    ])
  }
  await register(db, GRIDEX)
  await approve(db, GRIDEX)
  const { getCompanyProductionReadiness, runProductionDryRun } = await import('@/lib/ediel/productionReadiness')
  const { readProductionActivationOptions, readProductionState } = await import('@/lib/ediel/productionActivation')
  const { claimEdielOutboxItemsWithProgress } = await import('@/lib/ediel/outbox/claimOutboxItems')
  const args = async (c: (typeof tenants)[number], mode: 'approve' | 'resume', held = mode === 'approve' ? 0 : 1) => {
    const before = await readProductionState(c.company)
    const options = await readProductionActivationOptions(c.company, APPROVER)
    expect(options.heldMessages).toBe(held)
    const dry = await runProductionDryRun(c.company, APPROVER, {
      actorRole: 'supplier',
      messageFamily: 'PRODAT',
      messageCode: 'Z03',
      routeProfileId: c.route,
    })
    expect(dry.success, JSON.stringify(dry.blockingIssues)).toBe(true)
    const ready = await getCompanyProductionReadiness(c.company, { checkedBy: APPROVER, persist: true })
    expect(ready.blockingIssues).toEqual([])
    return [
      mode,
      APPROVER,
      c.company,
      before?.state_version ?? null,
      ready.configurationSnapshot.id,
      ready.latestCheck.id,
      ready.latestDryRun.id,
      options.heldDigest,
      FINGERPRINT,
    ]
  }
  const activate = async (c: Client, values: unknown[]) => {
    const { rows } = await c.query(
      'select public.ediel_activate_company_production_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) as receipt',
      values,
    )
    return rows[0].receipt
  }
  await Promise.all(peers.map((c) => c.query('set role service_role')))
  for (const c of tenants)
    expect(await activate(peers[0], await args(c, 'approve'))).toMatchObject({ state: 'live', companyId: c.company })
  const start = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10).replaceAll('-', '')
  for (const [i, c] of tenants.entries()) {
    const version = (await readProductionState(c.company))!.state_version
    await peers[0].query(
      "select public.canonical_transition_ediel_production($1,'paused',$2,null,null,null,'Paus i prov',$3,gen_random_uuid()::text)",
      [c.company, version, APPROVER],
    )
    const msg = await outboundMessage(db, 900 + i, {
      family: 'PRODAT',
      code: 'Z03',
      company: c.company,
      route: c.route,
    })
    await seed(
      db,
      `update ediel_messages set raw_payload=replace(replace(raw_payload,'CCI++Z13',$p$NAD+FR+${c.ediel}:SVK:260'NAD+DO+91101:SVK:260'CCI++Z13$p$),'UNT+5',$p$DTM+92:${start}0000:203'UNT+8$p$) where company_id='${c.company}' and id='${msg}'`,
    )
    const item = await queue(db, 800 + i, msg)
    const take = await claimEdielOutboxItemsWithProgress({
      environment: 'production',
      workerId: 'prov',
      companyId: c.company,
    })
    expect(take.items).toEqual([])
    const resume = await args(c, 'resume')
    const bind = [c.company, item]
    await owner.query('begin')
    expect(
      (
        await owner.query(
          "select id from ediel_outbox where company_id=$1 and id=$2 and status='blocked_tenant_state' and blocked_reason='ediel_production_not_live' for update",
          bind,
        )
      ).rows,
    ).toEqual([{ id: item }])
    await Promise.all(peers.map((p) => locked(p, () => activate(p, resume))))
    await owner.query('commit')
    expect((await readProductionState(c.company))?.state).toBe('paused')
    expect((await readProductionActivationOptions(c.company, APPROVER)).heldDigest).toBe(resume[7])
    const results = await Promise.allSettled(peers.map((p) => activate(p, resume)))
    expect(results.filter((r) => r.status === 'rejected').map((r) => r.reason.message)).toEqual(
      Array(7).fill('ediel_production_state_version_conflict'),
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toMatchObject([
      { value: { companyId: c.company, state: 'live', requeuedMessages: 1 } },
    ])
    const claims = await Promise.all(
      peers.map((p, n) =>
        p.query('select id,company_id,status from public.claim_ediel_outbox_item($1,$2,$3)', [
          item,
          'prov-' + n,
          APPROVER,
        ]),
      ),
    )
    expect(claims.flatMap((r) => r.rows)).toEqual([{ id: item, company_id: c.company, status: 'sending' }])
    expect((await readProductionActivationOptions(c.company, APPROVER)).heldMessages).toBe(0)

    // Eight workers have already claimed a message when the next pause happens.
    // The restart commits before any of their recorded decisions can commit.
    const delayed: string[] = []
    for (let k = 0; k < peers.length; k++) {
      const n = 1000 + i * 10 + k
      const message = await outboundMessage(db, n, {
        family: 'PRODAT',
        code: 'Z03',
        company: c.company,
        route: c.route,
      })
      delayed.push(await queue(db, n + 100, message))
      expect(
        (
          await peers[k].query('select id from public.claim_ediel_outbox_item($1,$2,$3)', [
            delayed[k],
            'late-' + k,
            APPROVER,
          ])
        ).rows,
      ).toEqual([{ id: delayed[k] }])
    }
    const current = (await readProductionState(c.company))!.state_version
    await peers[0].query(
      "select public.canonical_transition_ediel_production($1,'paused',$2,null,null,null,'Ny paus',$3,gen_random_uuid()::text)",
      [c.company, current, APPROVER],
    )
    const { getTenantOperationDecision } = await import('@/lib/tenant/operationPolicy')
    const decision = await getTenantOperationDecision(c.company, 'ediel.production.send')
    expect(decision).toMatchObject({
      allowed: false,
      production_status: 'paused',
      reason_code: 'ediel_production_not_live',
    })
    const record = async (p: Client, k: number) =>
      p.query(
        "select public.canonical_block_claimed_ediel_outbox_item($1,$2,'ediel_production_not_live','active',$3) as state",
        [delayed[k], 'late-' + k, decision],
      )
    const again = await args(c, 'resume', 0)
    await owner.query('begin')
    await owner.query('set local role service_role')
    expect(await activate(owner, again)).toMatchObject({ state: 'live', requeuedMessages: 0 })
    await Promise.all(peers.map((p, k) => locked(p, () => record(p, k))))
    await owner.query('commit')
    await Promise.all(
      peers.map(async (p, k) => {
        expect((await record(p, k)).rows).toEqual([{ state: 'blocked_tenant_state' }])
        await expect(record(p, k)).rejects.toMatchObject({ message: 'ediel_outbox_claim_block_lock_lost' })
      }),
    )
    const issues = await owner.query(
      `select i.payload->>'outboxId' as id from ediel_manual_review_items i
      join ediel_outbox o on i.company_id=o.company_id and i.ediel_message_id=o.ediel_message_id
      where i.company_id=$1 and i.issue_type='ediel_pause_late_result' and i.status='open'
      and o.status='blocked_tenant_state' order by id`,
      [c.company],
    )
    expect(issues.rows).toEqual(delayed.map((id) => ({ id })))
  }
  expect((await owner.query("select distinct company_id from ediel_outbox where status='sending'")).rows).toHaveLength(
    3,
  )
})
