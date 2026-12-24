// r4456: 15.1. Manual local benchmark. Requires the pg driver on Node's module path,
// an empty schema copy (including pending migrations and Supabase roles) named c151,
// and a symlink .billing-bench-socket in the project root to its Unix socket directory.
// vitest run --config scripts/r4456-invoice-month-performance.config.ts
// Only the synthetic fixture bypasses triggers. No live transport, approval or export.
// Serial SQL through nativeRestStack, with one rollback transaction per company.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createNativeRestStack } from '../__tests__/helpers/nativeRestStack'
import { ACTOR, uuid } from '../__tests__/helpers/billingUnderlayFixture'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('../__tests__/helpers/fullCanonicalSchemaDatabase', () => ({ createFullCanonicalDatabase: async () => db }))

type Receipt = { i: number; mins: number; ex: number; vat: number; inc: number; kwh: string }
type Client = {
  connect(): Promise<void>
  end(): Promise<void>
  query<T>(query: string, params?: unknown[]): Promise<{ rows: T[] }>
}
function localClient(): Client {
  const host = realpathSync('.billing-bench-socket')
  const sockets = readdirSync(host).filter(name => /^\.s\.PGSQL\.\d+$/.test(name) && statSync(join(host,name)).isSocket())
  if (!host.startsWith('/') || sockets.length !== 1) throw new Error('Exactly one local PostgreSQL socket required')
  const pg = createRequire(import.meta.url)('pg') as { Client: new (options: Record<string,unknown>) => Client }
  return new pg.Client({host, port:Number(sockets[0].split('.').at(-1)), user:'postgres', database:'c151', ssl:false})
}
// Keep machine-readable measurements even if the runner hides passing-test logs.
function report(label: string, value: unknown) {
  process.stdout.write(label+' '+JSON.stringify(value)+'\n')
}
const stats = new Map<string,number[]>()
const billingMonth = '2026-11'
const stack = createNativeRestStack()
let client: Client
const sql = <T>(query: string, params?: unknown[]) => client.query<T>(query,params)
async function timed(query: string, params?: unknown[]) {
  const name = query.match(/public\."(\w+)"/)?.[1] ?? 'other'
  const start = performance.now()
  try { return await sql(query,params) }
  finally {
    const list = stats.get(name) ?? []
    list.push(performance.now()-start)
    stats.set(name,list)
  }
}

// A savepoint per emulated REST request. Never change roles cluster-wide.
let queue = Promise.resolve()
const db = {
  exec: (q: string) => q.startsWith('alter role service_role') ? null : sql(q),
  query: sql,
  close: async () => {},
  transaction<T>(fn: (tx: {exec:typeof sql;query:typeof timed}) => Promise<T>) {
    const run = queue.then(async () => {
      await sql('savepoint api')
      try {
        const result = await fn({exec:sql,query:timed})
        await sql('reset role; release savepoint api')
        return result
      } catch (error) {
        await sql('rollback to savepoint api; release savepoint api')
        throw error
      }
    })
    queue = run.then(() => {}, () => {})
    return run
  },
}

// The schema dump contains the guards, but not all of their lookup data.
const catalogs = [
  '20261001012305_ediel_customer_record_class_retention',
  '20261001071000_ediel_invoice_file_copy_class_retention',
  '20261001015945_ediel_process_journal_class_retention',
  '20261001070000_ediel_finance_copy_class_retention',
].map(file => {
  const source = readFileSync('supabase/migrations/'+file+'.sql','utf8')
  const insert = source.match(/^INSERT INTO gridex_ediel_retention\.\w+_catalog VALUES[^;]+;$/m)?.[0]
  if (!insert) throw new Error('retention_catalog_missing')
  return insert.slice(0,-1)+' ON CONFLICT DO NOTHING;'
}).join('\n')
const seed = readFileSync('scripts/r4456-invoice-month-performance.sql','utf8')

async function measure(j: number) {
  const companyId = uuid(j), lockToken = uuid(700+j)
  const count = j === 1 ? 34 : 33
  await sql("rollback; begin; set local statement_timeout='60s'")
  await sql("select set_config('bench.company',$1,true)", [String(j)])
  await sql(catalogs+'\n'+seed)
  await sql("set local statement_timeout='8s'; set local role service_role")
  stats.clear()
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const { withBillingLease } = await import('@/lib/billing/monthLease')
  const { calculatePricingPreviewForBillingMonth, lockPricingPreview } = await import('@/lib/pricing/engine')
  const start = performance.now()
  const begun = await sql<{id:string}>('select gridex_begin_monthly_billing_run_v1($1,$2,$3,$4) id',
    [companyId,billingMonth,ACTOR,lockToken])
  const run = {id:begun.rows[0].id,lockToken}
  const generated = await generateBillingUnderlaysForMonth({companyId,billingMonth,createdBy:ACTOR,automationRun:run})
  const pricedAt = performance.now()
  expect(generated.readyForPricing).toBe(count)
  await withBillingLease({companyId,periodMonth:billingMonth,runId:run.id,lockToken}, async () => {
    const prices = await calculatePricingPreviewForBillingMonth({companyId,billingMonth,persist:true})
    expect(prices.priced).toBe(count)
    for (const row of prices.results) {
      if (!row.pricingRunId) throw new Error('pricing_run_missing')
      await lockPricingPreview({companyId,pricingRunId:row.pricingRunId,actorUserId:ACTOR})
    }
  })
  const invoicedAt = performance.now()
  const invoice = await prepareInvoiceDraftsForReview({companyId,billingMonth,provider:'file_export',environment:'test',actorUserId:ACTOR},run)
  const end = performance.now()
  expect(invoice).toMatchObject({created:count,failed:0,blocked:0})
  await sql('reset role')
  const saved = await sql<Receipt>(`select i.i,i.mins,(ci.amount_ex_vat*100)::int ex,(ci.vat_amount*100)::int vat,
    (ci.amount_inc_vat*100)::int inc,ci.total_kwh kwh from public.customer_invoices ci
    join cohort i on (i.u,i.c)=(ci.customer_id,ci.company_id)
    where ci.status='draft' and ci.invoice_number is null and ci.issued_at is null order by i.i`)
  expect(saved.rows).toHaveLength(count)
  report('company', { company:j, underlaysMs:pricedAt-start, pricesMs:invoicedAt-pricedAt, invoicesMs:end-invoicedAt })
  report('timings', [...stats].map(([name,x]) =>
    [name,x.length,Math.max(...x).toFixed(2),x.reduce((a,b)=>a+b,0).toFixed(2)]))
  return saved.rows
}

it('prepares 100 November invoices for review in three companies', async () => {
  client = localClient()
  await client.connect()
  try {
    await sql('begin')
    const { rows } = await sql<{ok:boolean}>(`select current_database()='c151' and inet_server_addr() is null
      and not exists(select from public.companies) and not exists(select from public.customer_invoices)
      and exists(select from pg_roles where rolname='service_role' and rolbypassrls) ok`)
    expect(rows[0].ok).toBe(true)
    await stack.start()
    const invoices: Receipt[] = []
    for (const j of [1,2,3]) invoices.push(...await measure(j))
    invoices.sort((a,b) => a.i-b.i)
    expect(invoices.map(row=>row.i)).toEqual(Array.from({length:100},(_,i)=>i+1))
    expect(stack.unsupported).toEqual([])
    const digest = createHash('sha256').update(JSON.stringify(invoices)).digest('hex')
    report('all invoices',digest)
    // Baseline from the identical fixture when the page selected up to 100 points.
    expect(digest).toBe('908e660eafc4a4ced169eb55b6b131d517dc46943578b28d446ea36208db4b4b')
    // Independent check in hundredths of a kWh and öre at the fixture's fixed price.
    for (const row of invoices) {
      let hundredths = 0
      for (let n=0; n<43200/row.mins; n++) hundredths += (row.i+n)%21+51
      const ex = Math.round(hundredths*99/100)
      const vat = Math.round(ex/4)
      expect(Number(row.kwh)).toBe(hundredths/100)
      expect([row.ex,row.vat,row.inc]).toEqual([ex,vat,ex+vat])
    }
    for (const mins of [15,60]) {
      const group = invoices.filter(row=>row.mins===mins)
      expect(group).toHaveLength(50)
      const ore = group.reduce((a,r)=>[a[0]+r.ex,a[1]+r.vat,a[2]+r.inc],[0,0,0])
      report(mins+' minutes, öre before VAT, VAT and total',ore)
      expect(ore[0]+ore[1]).toBe(ore[2])
    }
  } finally {
    await stack.stop()
    try { await sql('rollback') } finally { await client.end() }
  }
}, 1_800_000)
