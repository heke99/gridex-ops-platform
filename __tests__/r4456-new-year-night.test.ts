// r4456: 19.2, NY.54, NY.63, ACK-FRIST-30MIN
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { at, crons, minutes, due } from './helpers/newYearSchedule'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { existsSync, readFileSync } from 'node:fs'
import { applyForwardMigration } from './helpers/forwardMigration'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'

const delivery = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('external_delivery_forbidden')
  }),
)
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at(0))
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
})

it('applies Z04 switches and a Z05 move at the first scheduled check in the new year', async () => {
  const stack = createNativeRestStack()
  const incoming = agentChain(stack, { start: '2027-01-01', end: '2027-02-01' })
  const leaving = agentChain(stack, { start: '2026-12-01', end: '2027-01-01' })
  try {
    await incoming.start()
    await stack.db().exec(addProductionConstraints())
    const ids: string[] = []
    for (const c of principals.slice(0, 2)) ids.push(await incoming.stageActivation(await incoming.switchIn(c)))
    const prior = await leaving.switchIn(principals[2])
    ids.push(await leaving.activate(prior))
    await leaving.planMove(prior, '2026-12-31')
    const endSource = await leaving.stageMoveOut(prior)
    const states = async () =>
      (
        await stack
          .db()
          .query<{
            status: string
          }>('select status from customer_supply_periods where id=any($1) order by array_position($1,id)', [ids])
      ).rows.map((r) => r.status)
    expect(await states()).toEqual(['confirmed_by_grid_owner', 'confirmed_by_grid_owner', 'ending'])
    for (const minute of due('/api/internal/customer-operations/cron')) {
      vi.setSystemTime(at(minute))
      for (const c of principals.slice(0, 3))
        await advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 })
      expect(await states(), String(minute)).toEqual(
        minute < 120 ? ['confirmed_by_grid_owner', 'confirmed_by_grid_owner', 'ending'] : ['active', 'active', 'ended'],
      )
    }
    expect(
      (await stack.db().query('select source_end_message_id from customer_supply_periods where id=$1', [ids[2]])).rows,
    ).toEqual([{ source_end_message_id: endSource }])
    expect(stack.unsupported).toEqual([])
  } finally {
    await stack.stop()
  }
}, 300_000)

it('runs the scheduled December preparation, spot updates and twelve-month analytics with a late December hour', async () => {
  const { NextRequest } = await import('next/server')
  const { ACTOR, rows } = await import('./helpers/billingUnderlayFixture')
  const { setupYear, readings, stack } = await import('./helpers/invoiceYear')
  const { syntheticSpotDay } = await import('@/scripts/helpers/native-spot-provider')
  const { GET: daily } = await import('@/app/api/cron/pricing/spot-prices/route')
  const { GET: settle } = await import('@/app/api/cron/pricing/spot-settlement/route')
  const { GET: monthly } = await import('@/app/api/cron/billing/monthly/route')
  const { GET: metrics } = await import('@/app/api/cron/analytics/monthly/route')
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', ACTOR)
  vi.stubEnv('CRON_SECRET', 'local-night')
  const billing = '/api/cron/billing/monthly',
    analytics = '/api/cron/analytics/monthly'
  const spot = '/api/cron/pricing/spot-prices',
    lock = '/api/cron/pricing/spot-settlement'
  const request = (path: string) =>
    new NextRequest('https://local.invalid' + path, { headers: { authorization: 'Bearer local-night' } })
  try {
    await setupYear()
    // 14.5 arrived after the original 19.2 base. Exercise real period receipts
    // when the scheduler is installed, keeping the same monthly totals on both.
    const periods = '20270120544000_internal_job_periods'
    const tracked = existsSync(`supabase/migrations/${periods}.sql`)
    if (tracked) {
      await applyForwardMigration(stack.db(), periods)
      await stack.db().exec(`update gridex_internal_jobs.tracking set since='2026-12-31 21:00Z';
        update companies set created_at='2026-01-01' where id in (select c from cohort);`)
    }
    // Månadssummor i svensk tid, färdiga körningar, sena utfall och prisindikationer.
    for (const name of ['20270120679650_metering_months_stockholm', '20270120679651_forecast_basis',
      '20270120679653_analytics_completed_run_and_actuals', '20270120679655_price_preview_same_content',
      '20270120679658_metering_request_sending', '20270120679659_spot_import_alarm']) await applyForwardMigration(stack.db(), name)
    // The schema capture omits private functions. Restore the original pricing calculation.
    const source = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
    await stack
      .db()
      .exec(source.slice(0, source.indexOf('create or replace function private.gridex_recompute_spot_price_month_v1')))
    await stack.db().exec(`set session_replication_role=replica;
      insert into metering_values(company_id,customer_id,metering_point_id,value_kwh,read_at,period_start,period_end,canonical_dedupe_key)
      select c,u,pt,m,d+interval '1 hour',d,d+interval '1 hour',gen_random_uuid()::text from cohort
        cross join generate_series(1,11) m cross join lateral (select make_timestamptz(2026,m,15,12,0,0,'UTC') d) a;
      set session_replication_role=origin;`)
    const local = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const day = String(input).match(/prices\/(\d{4})\/(\d{2})-(\d{2})_SE3\.json$/)
      // JavaScript fake time does not affect PostgreSQL's statement_timestamp().
      if (tracked && String(input).includes('/rpc/gridex_internal_job_claim_v1')) {
        const claim = new Request(input, init)
        const args = await claim.json()
        return local(new Request(claim.url, {
          method: claim.method, headers: claim.headers, body: JSON.stringify({ ...args, p_at: new Date().toISOString() }),
        }))
      }
      if (!day) return local(input, init)
      const date = day.slice(1).join('-')
      const data = syntheticSpotDay(date)
      if (date === '2027-01-01') for (const row of data) row.SEK_per_kWh = 0.75
      if (date === '2026-12-31' && Date.now() < at(120).getTime()) data.pop()
      return Response.json(data)
    }
    const lastPrice = () =>
      rows(`select price_date::text as day,interval_count n,status from spot_price_daily_summaries
      where price_area='SE3' and price_date='2026-12-31'`)
    const spotRuns = due(spot),
      billingRuns = due(billing),
      locks = due(lock),
      annual = due(analytics)
    for (const minute of minutes) {
      vi.setSystemTime(at(minute))
      if (spotRuns.includes(minute)) {
        const res = await daily(request(spot + '?price_areas=SE3'))
        const data = await res.json()
        expect(data, JSON.stringify(data).slice(0, 600)).toMatchObject({
          // PROD-80: ett dygn som saknar en kvart är ett ofullständigt utfall, inte en lyckad körning.
          ok: minute >= 120,
          calendar_dates: minute < 120 ? ['2026-12-30', '2026-12-31', '2027-01-01'] : ['2026-12-31', '2027-01-01'],
        })
        expect(await lastPrice()).toEqual([
          { day: '2026-12-31', n: minute < 120 ? 95 : 96, status: minute < 120 ? 'incomplete' : 'verified' },
        ])
      }
      if (minute === 90) await readings('dec')
      if (billingRuns.includes(minute)) {
        const result = await (await monthly(request(billing))).json()
        expect(result, JSON.stringify(result).slice(0, 780)).toMatchObject({
          billingMonth: '2026-12',
          processed: 3,
          failed: 0,
          completedWithBlockers: 3,
          mode: 'prepare_only',
          approval_required: true,
        })
        expect(await rows('select id from customer_invoices')).toEqual([])
        for (const row of result.results)
          expect(row.underlayResult).toMatchObject({ sourceRows: 743, needsReview: 1, readyForPricing: 0 })
      }
      if (minute === 240) {
        await readings('late')
        await stack.db().exec(`set session_replication_role=replica;
          update ediel_messages set message_received_at=now() where message_received_at='2027-01-04 10:00Z';
          set session_replication_role=origin;`)
      }
      if (locks.includes(minute)) {
        const result = await (await settle(request(lock + '?price_areas=SE3'))).json()
        expect(result, JSON.stringify(result).slice(0, 600)).toMatchObject({
          ok: true,
          settlement_locked: true,
          settlements: [{ billing_month: '2026-12', price_area: 'SE3', status: 'locked', average_sek_per_kwh: 0.5 }],
        })
      }
      if (annual.includes(minute)) {
        const result = await (await metrics(request(analytics))).json()
        expect(result).toMatchObject({ ok: true, month: '2026-12-01' })
        if (tracked) {
          expect(await rows(`select i,period::text as day,succeeded_at is not null as done
            from gridex_internal_jobs.periods join cohort on company_id=c
            where job='analytics/monthly' order by i`)).toEqual([1, 2, 3].map(i => ({ i, day: '2027-01-01', done: true })))
        }
        expect(
          await rows(`select i,count(*)::int months,sum(kwh)::float total from metering_point_monthly_consumption
          join cohort on company_id=c and metering_point_id=pt where month between '2026-01-01' and '2026-12-01'
          group by i order by i`),
        ).toEqual([1, 2, 3].map((i) => ({ i, months: 12, total: 812.25 })))
        expect(
          await rows(`select month::text as month,kwh::float kwh,value_count n from metering_point_monthly_consumption
          join cohort on company_id=c and metering_point_id=pt where month='2026-12-01'`),
        ).toEqual(Array(3).fill({ month: '2026-12-01', kwh: 746.25, n: 744 })) // svensk december: 31 dygn
      }
    }
    expect(await rows('select id from customer_invoices')).toEqual([])
    expect(
      await rows(`select time_start='2026-12-31 23:00Z' boundary,sek_per_kwh::float price from spot_price_intervals
      where price_area='SE3' and time_start in ('2026-12-31 22:45Z','2026-12-31 23:00Z') order by time_start`),
    ).toEqual([
      { boundary: false, price: 0.5 },
      { boundary: true, price: 0.75 },
    ])
    expect(stack.unsupported).toEqual([])
  } finally {
    await stack.stop()
  }
}, 300_000)

it('checks the response timers every scheduled minute including midnight and New Year’s Day', async () => {
  const { createAckTimersForMessage } = await import('@/lib/ediel/sla/createAckTimers')
  const { checkAckDeadlines } = await import('@/lib/ediel/sla/checkAckDeadlines')
  const stack = createNativeRestStack()
  const actorUserId = principals[0].actor,
    c = principals[0].id
  const arrived = 118
  try {
    await stack.start()
    const db = stack.db()
    await db.exec(addProductionConstraints())
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
    await db.exec(`set session_replication_role=replica;
      insert into auth.users(id,email_confirmed_at) values ('${actorUserId}',now());
      insert into user_profiles(id,user_status) values ('${actorUserId}','active');
      insert into companies(id,name,status,is_active) values ('${c}','Prov','active',true);
      set session_replication_role=origin;`)
    const schedule = due('/api/cron/ediel/ack-deadlines')
    expect(schedule).toEqual(minutes)
    for (const minute of schedule) {
      vi.setSystemTime(at(minute))
      if (minute === arrived) {
        await db.exec('set session_replication_role=replica')
        const message = (
          await db.query<import('@/lib/ediel/types').EdielMessageRow>(
            `insert into ediel_messages
          (company_id,direction,message_standard,message_family,message_code,environment,raw_payload,message_received_at)
          values($1,'inbound','edifact','PRODAT','Z01','test',$2,now()) returning *`,
            [
              c,
              "UNB+UNOC:3+11111:14+22222:14+261231:2357+N1++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+Q1+9+AB'UNT+3+1'UNZ+1+N1'",
            ],
          )
        ).rows[0]
        await db.exec('set session_replication_role=origin')
        const plan = await createAckTimersForMessage({
          actorUserId,
          message: { ...message, message_received_at: at(minute).toISOString() },
        })
        expect(plan).toMatchObject({
          contrlNormalDueAt: at(121).toISOString(),
          contrlSenderDueAt: at(147).toISOString(),
          aperakDueAt: at(148).toISOString(),
          criticalAt: at(143).toISOString(),
          warningAt: at(138).toISOString(),
        })
      }
      const result = await checkAckDeadlines({ actorUserId, limit: 200 })
      expect(result.readFailures).toEqual([])
      expect(result.historyFailures ?? []).toEqual([])
      if (minute >= arrived) {
        const timers = (await db.query<{ timer_type: string; status: string }>('select timer_type,status from ediel_sla_timers'))
          .rows
        const status = (until: number) =>
          minute >= until ? 'expired' : minute >= until - 5 ? 'critical' : minute >= until - 10 ? 'warning' : 'open'
        expect(Object.fromEntries(timers.map((r) => [r.timer_type, r.status])), String(minute)).toMatchObject({
          contrl_normal_due: minute < 120 ? 'open' : minute < 121 ? 'warning' : 'expired',
          contrl_sender_due: status(147),
          contrl_due: status(148),
        })
      }
      stack.calls.length = 0
    }
    expect(
      (
        await db.query(
          `select metadata->>'level' as level,due_at=$2::timestamptz as earliest
      from customer_operation_tasks where company_id=$1 and task_type='ediel_response_risk'
        and metadata->>'answer'='CONTRL'`,
          [c, at(147).toISOString()],
        )
      ).rows,
    ).toEqual([{ level: 'expired', earliest: true }])
    expect(stack.unsupported).toEqual([])
  } finally {
    await stack.stop()
  }
}, 180_000)

it('includes the UTC schedules between quarter hours, with no midnight gap', async () => {
  const { previousStockholmBillingMonth } = await import('@/lib/time/stockholm')
  const { normalizeSpotAutoImportMonth } = await import('@/lib/pricing/spot/spotImportScheduler')
  const { addMonths, monthStart } = await import('@/lib/analytics/utils')
  const { getVerifiedSupplierSwitchActivationReadiness } = await import('@/lib/operations/supplierSwitchActivation')
  const { prodatMarketMinuteToUtc } = await import('@/lib/ediel/prodat/render/dates')
  const { lastCompletedMeteringDay } = await import('@/lib/ediel/operations/meteringDeadlines')
  const jobs = crons.map((row) => due(row.path))
  expect(jobs.map((executions) => executions.length)).toEqual([
    271, 108, 54, 270, 108, 541, 541, 9, 1, 1, 9, 541, 541, 541, 1, 108, 1, 109, 108, 1, 54, 1, 36, 54, 54, 1, 1, 0, 0, 1, 1, 1,
    1, 1, 1, 1, 54,
  ])
  expect(jobs.flat()).toHaveLength(4126)
  expect(due('/api/cron/billing/monthly')).toEqual([200])
  expect(due('/api/cron/pricing/spot-settlement')).toEqual([395])
  expect(due('/api/cron/analytics/monthly')).toEqual([470])
  expect(due('/api/internal/customer-operations/cron').find((m) => m >= 120)).toBe(121)
  const confirmed = {
    status: 'accepted',
    inbound_z04_message_id: 'proof',
    requested_start_date: '2027-01-01',
    confirmed_start_date: '2027-01-01',
  } as const
  const marketStart = prodatMarketMinuteToUtc('202701010000')
  expect(marketStart).toBe('2026-12-31T23:00:00.000Z')
  for (const minute of minutes.filter((n) => n % 15 === 0)) {
    vi.setSystemTime(at(minute))
    const after = minute >= 120
    const month = after ? '2026-12' : '2026-11'
    expect(previousStockholmBillingMonth()).toBe(month)
    expect(normalizeSpotAutoImportMonth()).toBe(month)
    expect(addMonths(monthStart(), -1)).toBe(month + '-01')
    expect(lastCompletedMeteringDay(new Date())).toBe(after ? '2026-12-31' : '2026-12-30')
    expect(getVerifiedSupplierSwitchActivationReadiness(confirmed, marketStart?.replace('Z', '000Z'), new Date()).ready).toBe(
      after,
    )
    expect(getVerifiedSupplierSwitchActivationReadiness(confirmed, null, new Date()).ready).toBe(false)
  }
})

it('keeps elapsed time, calendar days and business days separate over the holidays', async () => {
  const { observeSupplyNotice, observeSwitch } = await import('@/lib/ediel/operations/switchDeadlines')
  const { reviewMetering } = await import('@/lib/ediel/operations/meteringDeadlines')
  const { shiftToBusinessDay } = await import('@/lib/ediel/rules/calendar/sfs1930_173')
  for (const c of principals.slice(0, 3)) {
    const party = {
      companyId: c.id,
      environment: 'test',
      caseId: 'case',
      objectId: 'point',
      legalPartyId: c.ediel,
      role: 'DDQ',
    } as const
    const move = { ...party, kind: 'moveIn', at: at(120).toISOString(), reference: 'move' } as const
    const trigger = {
      ...party,
      kind: 'networkAwareUnreportedWithdrawal',
      at: at(121).toISOString(),
      reference: 'notice',
    } as const
    expect(observeSupplyNotice(party, { rule: 'T08', ordinary26B: true, trigger, moveIn: move })).toMatchObject({
      date: '2027-01-04',
      window: ['2027-01-02', '2027-01-04'],
      message: 'Z04A',
      canSend: false,
    })
    const scope = {
      ...party,
      switchRequestId: 'switch',
      pointId: 'point',
      legalSenderId: 'network',
      legalReceiverId: c.ediel,
      originalMessageId: 'original',
      li: 'li',
    }
    const completeReceipt = { ...scope, at: at(119).toISOString(), reference: 'receipt' }
    expect(
      observeSwitch(scope, {
        rule: 'T10',
        completeReceipt,
        assigned: false,
        confirmation: 'Z04L',
        confirmed: null,
        notified: null,
      }),
    ).toMatchObject({
      date: '2027-01-03',
      canSend: false,
    })
    const meter = {
      company: c.id,
      principal: c.ediel,
      counterpart: 'network',
      object: 'point',
      series: 'series',
      environment: 'test',
      role: 'DDQ',
    } as const
    const proof = { scope: meter, applicable: true, source: 'receipt' }
    expect(
      reviewMetering(meter, {
        ...proof,
        event: { rule: 'M03', calendar: 'K05', day: '2026-12-31', kind: 'monthly_withdrawal', reading: 'actual' },
      }).date,
    ).toBe('2027-01-11')
    expect(
      reviewMetering(meter, { ...proof, event: { rule: 'M04', calendar: 'K05', day: '2026-12-31', availableOn: '2027-01-01' } })
        .date,
    ).toBe('2027-01-04')
  }
  expect(shiftToBusinessDay('2026-12-31')).toBe('2027-01-04')
  expect(shiftToBusinessDay('2027-01-06')).toBe('2027-01-07')
})
