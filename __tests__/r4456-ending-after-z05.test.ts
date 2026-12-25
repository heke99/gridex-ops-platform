// r4456: 24.7, NY.29, NY.54
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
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
describe('November before a scheduled Z05 end', () => {
  const stack = createNativeRestStack()
  const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-20' })
  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    let installed = Date.parse('2026-11-20T08:00:00Z')
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
    try {
      await chain.start()
    } finally {
      clock.mockRestore()
    }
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

  it('släpper levererade novemberdygn efter Z05 men före slutdagen den 20 december', async () => {
    vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
    const company = principals[0]
    const account = await chain.switchIn(company)
    const period = await chain.activate(account)
    const source = await chain.stageMoveOut(account)
    const db = stack.db()
    const migration = '20270120636001_bill_consumption_before_scheduled_end.sql'
    const state = async () => (await db.query(
      `select p.status,p.source_end_message_id,p.market_end_at,c.status as contract_status
       from customer_supply_periods p join customer_contracts c on p.contract_id=c.id and p.company_id=c.company_id
       where p.id=$1 and p.company_id=$2 and c.id=$3`,
      [period, company.id, account.contract],
    )).rows
    const before = await state()
    expect(before).toEqual([{
      status: 'ending', source_end_message_id: source, market_end_at: new Date('2026-12-19T23:00:00Z'),
      contract_status: 'active',
    }])
    if (!isCaptured(migration)) {
      // The first attempt failed after the native E66 receipt was stored.
      // Retry the same receipt once the fix is installed.
      let retry: (() => Promise<number>) | undefined
      await expect(chain.readings(account, '2026-11-30', 24, { capture: fn => { retry = fn } }))
        .rejects.toMatchObject({ message: 'billing_gate_supply_contract_scope_mismatch' })
      await applyForwardMigration(db, migration)
      expect(await retry?.()).toBe(24)
    } else {
      await chain.readings(account, '2026-11-30')
    }

    // Exercise the helper with copies, never alter source rows or evidence.
    const probes = await db.query<{ label: string; allowed: boolean }>(
      `select label,gridex_billing_source.ordinary_ended_supply_v1(
         jsonb_populate_record(p,patch),jsonb_populate_record(c,change),a,b) as allowed
       from customer_supply_periods p join customer_contracts c on c.id=p.contract_id and c.company_id=p.company_id
       cross join lateral (values
         ('delivered', '{}'::jsonb, '{}'::jsonb, p.market_start_at, p.market_start_at+interval '24 hours'),
         ('future', '{}','{}',now(),now()+interval '1 hour'),
         ('early', '{}','{}',p.market_start_at-interval '1 hour',p.market_start_at),
         ('past end', '{}','{}',p.market_end_at,p.market_end_at+interval '1 hour'),
         ('customer',jsonb_build_object('customer_id',gen_random_uuid()),'{}',p.market_start_at,now()),
         ('contract','{}',jsonb_build_object('id',gen_random_uuid()),p.market_start_at,now()),
         ('point',jsonb_build_object('metering_point_id',gen_random_uuid()),'{}',p.market_start_at,now()),
         ('source','{"source_end_message_id":null}','{}',p.market_start_at,now()),
         ('end',jsonb_build_object('market_end_at',p.market_end_at+interval '1 hour'),'{}',p.market_start_at,now())
       ) tests(label,patch,change,a,b)
       where p.id=$1 and p.company_id=$2`,
      [period, company.id],
    )
    expect(probes.rows).toHaveLength(9)
    expect(probes.rows.filter(row => row.allowed)).toEqual([{ label: 'delivered', allowed: true }])
    await db.exec('analyze customer_supply_periods,normalized_metering_values,metering_values')
    await chain.invoice(account, '2026-11', period, 24)
    expect(await state()).toEqual(before)
  }, 180000)
})
