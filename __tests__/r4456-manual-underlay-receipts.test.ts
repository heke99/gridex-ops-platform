// r4456: 23.1. The coordinator receives no trusted counts, items or IDs from
// the browser. Work and receipts remain scoped to one actor, company and month.
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  A,
  B,
  ACTOR,
  db,
  bootUnderlayDatabase,
  closeUnderlayDatabase,
  own,
  next,
  service,
  seed,
  uuid,
} from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

const scope = { billingMonth: '2026-11', customerId: null, meteringPointId: null }
const key = 'company-run-local'
type Part = { point: string; key: string }
type Run = { pending: Part[]; receipt?: unknown }
function run(finish = false, company = A, actor = ACTOR, request = scope) {
  return service<Run>('select public.gridex_manual_underlay_run_v1($1,$2,$3,$4,$5) r', [
    company,
    actor,
    key,
    JSON.stringify(request),
    finish,
  ])
}
async function review({ point, key }: Part) {
  const request = { ...scope, meteringPointId: point }
  const before = [
    {
      underlayId: null,
      status: 'needs_review',
      sourceTable: 'normalized_metering_values',
      sourceRows: 0,
      warnings: [point],
    },
  ]
  return service(`select public.gridex_store_underlay_generation_receipt_v1($1,$2,$3,$4,0,$5,'[]','[]','[]') r`, [
    A,
    ACTOR,
    key,
    JSON.stringify(request),
    JSON.stringify(before),
  ])
}
beforeAll(async () => {
  await bootUnderlayDatabase()
  await applyForwardMigration(db, '20270120631001_manual_underlay_meter_receipts.sql')
  await seed('update auth.users set email_confirmed_at=now() where id=$1', [ACTOR])
  await seed("insert into public.user_profiles(id,email,user_status) values ($1,'staff@example.test','active')", [
    ACTOR,
  ])
  await seed(
    "insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values ($1,$2,'admin','active',true,now()) on conflict (company_id, user_id) do update set membership_role = excluded.membership_role",
    [A, ACTOR],
  )
  await seed(
    "insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing",
  )
  await seed(
    `insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select $1,$2,id,key,'allow','active',true from permissions where key='billing_underlay.export'`,
    [ACTOR, A],
  )
  // Same UTC date as the local November boundary. Leave the exact market
  // end and segment checks to the scoped engine, also for an ended supply.
  await seed(
    `insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date,end_date)
    values ($1,$2,$3,$4,$5,'ended','2026-10-01','2026-10-31')`,
    [uuid(601), A, next.id, uuid(602), next.contract],
  )
}, 180000)
afterAll(closeUnderlayDatabase)

it('keeps transfers together and cannot complete a partial, foreign or mismatched run', async () => {
  await expect(run(false, B)).rejects.toThrow('manual_e66_underlay_permission_denied')
  await expect(run(false, A, uuid(99))).rejects.toThrow('manual_e66_underlay_permission_denied')
  const { pending } = await run()
  expect(pending.map((part) => part.point)).toEqual([own.point, uuid(602)])
  expect(new Set(pending.map((part) => part.key)).size).toBe(2)
  await expect(run(false, A, ACTOR, { ...scope, billingMonth: '2026-12' })).rejects.toThrow(
    'billing_underlay_intent_scope_conflict',
  )
  const first = await review(pending[0])
  expect(await review(pending[0])).toEqual(first)
  await expect(run(true)).rejects.toThrow('billing_underlay_intent_result_invalid')
  expect((await run()).pending).toEqual([pending[1]])
  await review(pending[1])
  expect((await run()).pending).toEqual([])
  const complete = await run(true)
  expect(complete.receipt).toMatchObject({
    billingMonth: scope.billingMonth,
    scope: { customerId: null, meteringPointId: null },
    underlays: 2,
    needsReview: 2,
    readyForPricing: 0,
    results: pending.map((part) => ({ underlayId: null, warnings: [part.point] })),
  })
  expect(await run()).toEqual(complete)
  expect(await run(true)).toEqual(complete)
  expect((await db.query('select 1 from gridex_underlay_generation.manual_runs')).rows).toHaveLength(0)
  expect((await db.query('select 1 from gridex_underlay_generation.receipts')).rows).toHaveLength(3)
  expect((await db.query('select 1 from customer_invoices')).rows).toHaveLength(0)
})
