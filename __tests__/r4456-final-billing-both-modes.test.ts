// r4456: 24.4, NY.29, NY.54
import { installJourneyMigrations } from './helpers/collection13Journey'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
const delivery = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('external_delivery_forbidden')
  }),
)
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
describe.each(['automatic', 'manual'])('%s November close', (mode) => {
  const stack = createNativeRestStack()
  const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-01' })
  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    let installed = Date.parse('2026-11-20T08:00:00Z')
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
    try {
      await chain.start({ journey: true })
    } finally {
      clock.mockRestore()
    }
    await installJourneyMigrations(stack.db())
    await stack.db().exec(`set session_replication_role=replica;
    insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m cross join permissions p
      where p.key='billing_underlay.export';
    update companies set billing_automation_enabled=true,invoice_export_enabled=true,invoice_export_target_system='file_export',billing_provider_environment='test';
    set session_replication_role=origin;`)
  }, 300000)
  afterAll(async () => {
    vi.useRealTimers()
    await stack.stop()
    vi.unstubAllEnvs()
    expect(delivery).not.toHaveBeenCalled()
    expect(stack.unsupported).toEqual([])
  })

  it.each(principals.slice(0, 3))(
    'slutfakturerar tidigare kund vid kundbyte på samma punkt i $key',
    async (company) => {
      vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
      const account = await chain.switchIn(company)
      const period = await chain.activate(account)
      await chain.moveOut(account, period)
      const db = stack.db()
      const next = randomUUID(),
        site = randomUUID(),
        contract = randomUUID(),
        incoming = randomUUID()
      // Only the incoming customer's registration is a fixture. The outgoing period
      // is closed by Z05 and its readings do not arrive until after the handover.
      await db.transaction(async (tx) => {
        await tx.exec('set local session_replication_role=replica')
        await tx.query(
          "insert into customers(id,company_id,customer_type,full_name) values($1,$2,'private','Ny kund')",
          [next, company.id],
        )
        await tx.query('insert into customer_sites(id,company_id,customer_id,grid_owner_id) values($1,$2,$3,$4)', [
          site,
          company.id,
          next,
          company.grid,
        ])
        // This local company has already opted in to period attribution.
        await tx.query("insert into metering_period_attribution_settings(company_id,mode) values($1,'aktiv')", [
          company.id,
        ])
        await tx.exec('set local session_replication_role=origin; set local role service_role')
        const result = await tx.query(
          "select gridex_transfer_metering_point_customer_v1($1,$2,$3,$4,'2026-12-01') transfer",
          [company.id, account.pointId, next, site],
        )
        expect(result.rows).toMatchObject([
          { transfer: { transferred: true, previousCustomerId: account.customer, customerId: next } },
        ])
        await tx.exec('reset role; set local session_replication_role=replica')
        await tx.query(
          `insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status,starts_at)
      values($1,$2,$3,$4,$5,'signed','2026-12-01')`,
          [contract, company.id, next, site, account.pointId],
        )
        await tx.query(
          `insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,start_date,market_start_at)
      select $1,company_id,$2,metering_point_id,$3,$3,'active','2026-12-01',market_end_at
      from customer_supply_periods where company_id=$4 and id=$5 and market_end_at='2026-12-01 00:00+01'`,
          [incoming, next, contract, company.id, period],
        )
      })
      expect(
        (
          await db.query('select customer_id from customer_supply_periods where company_id=$1 and id=$2', [
            company.id,
            incoming,
          ])
        ).rows,
      ).toEqual([{ customer_id: next }])
      await chain.readings({ ...account, customer: next, site }, '2026-11-30', 48, { followingDayKwh: company.n + 10 })
      const pending = agentChain(stack, { start: '2026-11-30', end: '2026-12-20' })
      const other = await pending.switchIn(company, 'unplanned')
      const ending = await pending.activate(other)
      await pending.readings(other, '2026-11-30')
      await pending.stageMoveOut(other)
      // An ending supply is billable with intact evidence (24.7). Simulate a
      // mismatch in this second supply only, after both market messages.
      await db.transaction(async (tx) => {
        await tx.exec('set local session_replication_role=replica')
        const changed = await tx.query(
          `update gridex_received_sources.normal_switch_confirmations
              set protected_contract_hash=repeat('0',64)
            where company_id=$1 and period_id=$2 and contract_id=$3 returning period_id`,
          [company.id, ending, other.contract],
        )
        expect(changed.rows).toEqual([{ period_id: ending }])
      })
      await db.exec('analyze customer_supply_periods,normalized_metering_values,metering_values')
      const states = async () =>
        (
          await db.query(
            'select status from customer_supply_periods where company_id=$1 and id in ($2,$3) order by status',
            [company.id, period, ending],
          )
        ).rows
      expect(await states()).toEqual([{ status: 'ended' }, { status: 'ending' }])
      const input = { companyId: company.id, billingMonth: '2026-11' }
      if (mode === 'automatic') {
        const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
        const result = await runMonthlyBillingAutomationForCompany({ ...input, actorUserId: company.actor })
        expect(result, JSON.stringify(result)).toMatchObject({
          prepared: 1,
          underlayResult: { needsReview: 1, priceTimelineReviewContractIds: [other.contract] },
          failed: 0,
        })
      } else {
        const { generateManualUnderlaysForCompany } = await import('@/lib/billing/manualUnderlayGeneration')
        const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
        const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
        const result = await generateManualUnderlaysForCompany({
          ...input,
          createdBy: company.actor,
          intentKey: randomUUID(),
        })
        expect(result, JSON.stringify(result)).toMatchObject({ readyForPricing: 1, needsReview: 1 })
        expect(await calculatePricingPreviewForBillingMonth({ ...input, persist: true })).toMatchObject({
          priced: 1,
          errors: [],
        })
        expect(
          await prepareInvoiceDraftsForReview({
            ...input,
            environment: 'test',
            provider: 'file_export',
            actorUserId: company.actor,
          }),
        ).toMatchObject({ created: 1, failed: 0 })
      }
      expect(
        (
          await db.query(
            `select i.customer_id, e.customer_contract_id, u.supply_period_id,e.total_kwh::int kwh,
    (e.amount_inc_vat*100)::int gross,i.status,e.sent_at
    from customer_invoices i join billing_underlays u on (u.company_id,u.id)=(i.company_id,i.billing_underlay_id)
    join invoice_export_items e on (e.company_id,e.id)=(i.company_id,i.invoice_export_item_id)
    where i.company_id=$1 order by i.customer_id=$2 desc`,
            [company.id, account.customer],
          )
        ).rows,
      ).toEqual([
        {
          customer_id: account.customer,
          customer_contract_id: account.contract,
          supply_period_id: period,
          kwh: 24 * company.n,
          gross: 24 * company.n * (100 + 20 * company.n) * 1.25,
          status: 'draft',
          sent_at: null,
        },
      ])
      expect(
        (
          await db.query(
            `select customer_id,metering_point_id,description,status from customer_data_tasks
    where company_id=$1 and task_type='invoice_review_required'`,
            [company.id],
          )
        ).rows,
      ).toEqual([
        {
          customer_id: other.customer,
          metering_point_id: other.pointId,
          description: expect.stringContaining(ending),
          status: 'open',
        },
      ])
      expect(
        (
          await db.query(
            `select count(distinct period_start)::int hours,min(period_start) first,max(period_end) last
    from billing_underlay_items where company_id=$1 and customer_id=$2 and metering_point_id=$3`,
            [company.id, account.customer, account.pointId],
          )
        ).rows,
      ).toEqual([{ hours: 24, first: new Date('2026-11-29T23:00:00Z'), last: new Date('2026-11-30T23:00:00Z') }])
    },
    180000,
  )
})
