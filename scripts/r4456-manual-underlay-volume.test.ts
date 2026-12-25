// r4456: 23.1. Run with PGHOST pointing at a local Unix socket directory, pg on
// the module path and a disposable empty schema copy named c231bench.
// vitest run --config scripts/r4456-manual-underlay-volume.config.ts
// The existing 15.1 fixture supplies qualified values. The actual manual engine
// and receipt writer see two complete November supplies. Roll back every write.
// Default: stream the size of a 500-customer request. Set
// GRIDEX_MANUAL_VOLUME_CUSTOMERS=500 for 900,000 physical input rows instead.
import { constants as bufferLimits } from 'node:buffer'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createNativeRestStack } from '../__tests__/helpers/nativeRestStack'
import { ACTOR, uuid } from '../__tests__/helpers/billingUnderlayFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('../__tests__/helpers/fullCanonicalSchemaDatabase', () => ({ createFullCanonicalDatabase: async () => db }))

type Client = {
  connect(): Promise<void>
  end(): Promise<void>
  query<T>(query: string, params?: unknown[]): Promise<{ rows: T[] }>
}
function localClient(): Client {
  const host = realpathSync(process.env.PGHOST ?? '')
  const sockets = readdirSync(host).filter(
    (name) => /^\.s\.PGSQL\.\d+$/.test(name) && statSync(join(host, name)).isSocket(),
  )
  if (!host.startsWith('/') || sockets.length !== 1) throw new Error('Exactly one local PostgreSQL socket required')
  const pg = createRequire(import.meta.url)('pg') as { Client: new (options: Record<string, unknown>) => Client }
  return new pg.Client({
    host,
    port: Number(sockets[0].split('.').at(-1)),
    user: 'postgres',
    database: 'c231bench',
    ssl: false,
  })
}
// Keep machine-readable measurements even if the runner hides passing-test logs.
function report(label: string, value: unknown) {
  process.stdout.write(label + ' ' + JSON.stringify(value) + '\n')
}
const billingMonth = '2026-11'
const stack = createNativeRestStack()
let client: Client
const sql = <T>(query: string, params?: unknown[]) => client.query<T>(query, params)
// A savepoint per emulated REST request. Never change roles cluster-wide.
let queue = Promise.resolve()
const db = {
  exec: (q: string) => (q.startsWith('alter role service_role') ? null : sql(q)),
  query: sql,
  close: async () => {},
  transaction<T>(fn: (tx: { exec: typeof sql; query: typeof sql }) => Promise<T>) {
    const run = queue.then(async () => {
      await sql('savepoint api')
      try {
        const result = await fn({ exec: sql, query: sql })
        await sql('reset role; release savepoint api')
        return result
      } catch (error) {
        await sql('rollback to savepoint api; release savepoint api')
        throw error
      }
    })
    queue = run.then(
      () => {},
      () => {},
    )
    return run
  },
}

// The schema dump contains the guards, but not all of their lookup data.
const catalogs = [
  '20261001012305_ediel_customer_record_class_retention',
  '20261001071000_ediel_invoice_file_copy_class_retention',
  '20261001015945_ediel_process_journal_class_retention',
  '20261001070000_ediel_finance_copy_class_retention',
]
  .map((file) => {
    const source = readFileSync('supabase/migrations/' + file + '.sql', 'utf8')
    const insert = source.match(/^INSERT INTO gridex_ediel_retention\.\w+_catalog VALUES[^;]+;$/m)?.[0]
    if (!insert) throw new Error('retention_catalog_missing')
    return insert.slice(0, -1) + ' ON CONFLICT DO NOTHING;'
  })
  .join('\n')
const customers = Number(process.env.GRIDEX_MANUAL_VOLUME_CUSTOMERS ?? 2)
if (![2, 30, 500].includes(customers)) throw new Error('Expected 2, 30 or 500 local test customers')
const seed = readFileSync('scripts/r4456-invoice-month-performance.sql', 'utf8')
  .replace("current_database() <> 'c151'", "current_database() <> 'c231bench'")
  .replace('generate_series(1,100)', `generate_series(1,${customers * 3})`) // 1 in 3 belongs to this company

type Command = { underlay: { customer_id: string; readiness_status: string }; items: unknown[] }
type ReceiptWrite = { p_commands: Command[]; p_command_results: unknown[]; p_source_rows: number }

function streamSize(sample: ReceiptWrite) {
  const commands = sample.p_commands
  const customers = 500
  const sourceRows = (customers / 2) * sample.p_source_rows
  const header = {
    ...sample,
    p_commands: [],
    p_source_rows: sourceRows,
    p_command_results: Array.from({ length: customers }, (_, i) => sample.p_command_results[i % 2]),
  }
  let bytes = Buffer.byteLength(JSON.stringify(header))
  let observed = 0
  const start = performance.now()
  for (let i = 0; i < customers; i++) {
    // All ids are fixed-width. Keep the captured evidence as a size sample only.
    // These synthetic copies are not valid payment data and never go to SQL.
    const { underlay, items } = commands[i % 2]
    const command = { underlay: { ...underlay, customer_id: uuid(10000 + i) }, items }
    bytes += Buffer.byteLength(JSON.stringify(command)) + Number(i > 0)
    observed += items.length
  }
  expect(observed).toBe(900_000)
  expect(observed).toBe(sourceRows)
  report('manual-volume', {
    customers,
    sourceRows,
    bytes,
    nodeMaxString: bufferLimits.MAX_STRING_LENGTH,
    streamingMs: Math.round(performance.now() - start),
  })
}

it(
  'measures one company with hourly and quarter-hourly customers',
  async () => {
    client = localClient()
    await client.connect()
    try {
      await sql('begin')
      const { rows } = await sql<{ ok: boolean }>(`select current_database()='c231bench' and inet_server_addr() is null
      and not exists(select from public.companies) and not exists(select from public.customer_invoices)
      and exists(select from pg_roles where rolname='service_role' and rolbypassrls) ok`)
      expect(rows[0].ok).toBe(true)
      await stack.start()
      await sql("set local statement_timeout='600s'; set local bench.company='1'")
      await sql(catalogs + '\n' + seed)
      await sql(`set local session_replication_role=replica;
      update auth.users set email_confirmed_at=now() where id='${ACTOR}';
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${uuid(1)}','${ACTOR}','admin','active',true,now());
      insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing;
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${ACTOR}','${uuid(1)}',id,key,'allow','active',true from permissions where key='billing_underlay.export';
      set local session_replication_role=origin;
      set local statement_timeout='8s';savepoint baseline`)
      const { supabaseService } = await import('@/lib/supabase/service')
      const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
      const rpc = supabaseService.rpc.bind(supabaseService)
      const writes: ReceiptWrite[] = []
      let interrupted = false
      const saved: string[] = []
      const tracking = vi.spyOn(supabaseService, 'rpc').mockImplementation(((...args: Parameters<typeof rpc>) => {
        if (!/^gridex_store_.*underlay_generation_receipt_v1$/.test(String(args[0]))) return rpc(...args)
        const sample = args[1] as unknown as ReceiptWrite
        if (customers === 2) writes.push(sample)
        const start = performance.now()
        return Promise.resolve(rpc(...args)).then((result) => {
          // Do not keep whole months alive in the test spy between chunks.
          tracking.mockClear()
          stack.calls.length = 0
          report('actual-receipt', {
            rows: sample.p_source_rows,
            bytes: Buffer.byteLength(JSON.stringify(sample)),
            ms: Math.round(performance.now() - start),
            error: result.error?.code,
            commands: sample.p_commands.map((c) => ({
              values: c.items.length,
              bytes: Buffer.byteLength(JSON.stringify(c)),
            })),
          })
          if (
            !result.error &&
            String((sample as unknown as { p_intent_key: string }).p_intent_key).startsWith('meter:')
          ) {
            if (sample.p_commands.length) saved.push(sample.p_commands[0].underlay.customer_id)
            if (!interrupted) {
              interrupted = true
              return { data: null, error: { code: '08006', message: 'test_receipt_reply_lost' } }
            }
          }
          return result
        })
      }) as never)
      if (customers > 2) {
        const { generateManualUnderlaysForCompany } = await import('@/lib/billing/manualUnderlayGeneration')
        const next = () =>
          generateManualUnderlaysForCompany({
            companyId: uuid(1),
            billingMonth,
            createdBy: ACTOR,
            intentKey: 'manual-volume-retry-2026-11',
            continueInParts: true,
          })
        await expect(next()).rejects.toMatchObject({ message: 'test_receipt_reply_lost' })
        expect(saved).toHaveLength(1)
        let done = await next()
        let remaining = customers - 1
        while ('pending' in done) {
          expect(done.pending).toBeLessThan(remaining)
          expect(done.pending).toBe(customers - saved.length)
          remaining = done.pending
          done = await next()
        }
        expect(done).toMatchObject({
          readyForPricing: customers,
          sourceRows: customers * 1800,
          underlays: customers,
          needsReview: 0,
        })
        expect(await next()).toEqual(done)
        expect(saved).toHaveLength(customers)
        expect(new Set(saved).size).toBe(customers)
        expect((await sql('select 1 from billing_underlays')).rows).toHaveLength(customers)
        expect((await sql('select 1 from gridex_underlay_generation.receipts')).rows).toHaveLength(customers + 1)
        expect((await sql('select 1 from gridex_underlay_generation.manual_runs')).rows).toHaveLength(0)
        expect((await sql('select 1 from customer_invoices')).rows).toHaveLength(0)
        expect(stack.unsupported).toEqual([])
        return
      }
      const result = await generateBillingUnderlaysForMonth({
        companyId: uuid(1),
        billingMonth,
        createdBy: ACTOR,
        intentKey: 'manual-volume-2026-11',
      })
      expect(result).toMatchObject({ readyForPricing: 2, sourceRows: 3600 })
      expect(writes).toHaveLength(1)
      expect(writes[0].p_commands.map((c) => c.items.length).sort((a, b) => a - b)).toEqual([720, 2880])
      expect(writes[0].p_commands.every((c) => c.underlay.readiness_status === 'ready')).toBe(true)
      expect(stack.unsupported).toEqual([])
      const sample = writes[0]
      await sql('rollback to baseline')
      const { generateManualUnderlaysForCompany } = await import('@/lib/billing/manualUnderlayGeneration')
      const input = { companyId: uuid(1), billingMonth, createdBy: ACTOR, intentKey: 'manual-volume-retry-2026-11' }
      await expect(generateManualUnderlaysForCompany(input)).rejects.toMatchObject({
        message: 'test_receipt_reply_lost',
      })
      expect(saved).toHaveLength(1)
      expect((await sql('select 1 from billing_underlays')).rows).toHaveLength(1)
      expect(
        (await sql('select 1 from gridex_underlay_generation.receipts where intent_key=$1', [input.intentKey])).rows,
      ).toHaveLength(0)
      await expect(generateManualUnderlaysForCompany({ ...input, billingMonth: '2026-12' })).rejects.toMatchObject({
        message: 'billing_underlay_intent_scope_conflict',
      })
      const early = await (rpc as unknown as (name: string, args: object) => Promise<{ error: unknown }>)(
        'gridex_manual_underlay_run_v1',
        {
          p_company_id: input.companyId,
          p_actor_user_id: ACTOR,
          p_intent_key: input.intentKey,
          p_scope: { billingMonth, customerId: null, meteringPointId: null },
          p_finish: true,
        },
      )
      expect(early.error).toMatchObject({ message: 'billing_underlay_intent_result_invalid' })
      const [done, alsoDone] = await Promise.all([
        generateManualUnderlaysForCompany(input),
        generateManualUnderlaysForCompany(input),
      ])
      expect(alsoDone).toEqual(done)
      expect(done).toMatchObject({ readyForPricing: 2, sourceRows: 3600, underlays: 2, needsReview: 0 })
      expect(await generateManualUnderlaysForCompany(input)).toEqual(done)
      expect(saved.filter((customer) => customer === saved[0])).toHaveLength(1)
      expect(new Set(saved).size).toBe(2)
      expect((await sql('select 1 from billing_underlays')).rows).toHaveLength(2)
      expect((await sql('select 1 from customer_invoices')).rows).toHaveLength(0)
      expect((await sql('select 1 from gridex_underlay_generation.receipts')).rows).toHaveLength(3)
      expect((await sql('select 1 from gridex_underlay_generation.manual_runs')).rows).toHaveLength(0)
      await sql(`rollback to baseline;release savepoint baseline;
      set local session_replication_role=replica;
      update customer_contracts set price_snapshot='{"source":"customer_contract_unsigned_edit"}' where id=pg_temp.uid(114);
      set local session_replication_role=origin`)
      const reviewed = await generateManualUnderlaysForCompany({
        companyId: input.companyId,
        billingMonth,
        createdBy: ACTOR,
      })
      expect(reviewed).toMatchObject({
        readyForPricing: 1,
        needsReview: 1,
        underlays: 2,
        sourceRows: 3600,
        results: [
          { underlayId: null, sourceRows: 2880, heldPoint: { meteringPointId: uuid(112) } },
          { status: 'ready_for_pricing' },
        ],
      })
      expect((await sql('select 1 from billing_underlays')).rows).toHaveLength(1)
      expect((await sql('select 1 from customer_invoices')).rows).toHaveLength(0)
      expect(stack.unsupported).toEqual([])
      await sql('rollback')
      streamSize(sample)
    } finally {
      vi.restoreAllMocks()
      await stack.stop()
      try {
        await sql('rollback')
      } finally {
        await client.end()
      }
    }
  },
  customers === 500 ? 3600000 : 300000,
)
