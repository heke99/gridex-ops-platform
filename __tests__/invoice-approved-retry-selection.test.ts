import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { processDueApprovedInvoiceRetries } from '@/lib/billing/invoiceApprovedDispatch'
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'
import { OutboundFrozenError } from '@/lib/platform/outboundFreeze'

const ports = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), withLock: vi.fn(), paused: new Set<string>() }))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://billing.example.invalid', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: ports.fetch },
  }) }
})
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async (id: string) => { if (ports.paused.has(id)) throw new Error('Pausat') } }))
vi.mock('@/lib/platform/outboundFreeze', async (original) => ({
  ...await original<typeof import('@/lib/platform/outboundFreeze')>(),
  assertOutboundAllowed: async () => undefined,
}))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: ports.withLock }))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: vi.fn() }))

const uuid = (number: number) => `abc00000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
const company = uuid(101), otherCompany = uuid(102), actor = uuid(103)
const oldestEligible = uuid(51), nextEligible = uuid(52)
const approvalStatus = 'metadata->approval->>status'
const approvedBy = 'metadata->approval->>approved_by'
const statusSql = "metadata->'approval'->>'status'"
const actorSql = "metadata->'approval'->>'approved_by'"
const reads: { cutoff: string; companyId: string | null; kind: string }[] = []
const updateCounts: number[] = []
let db: PGlite

// Execute the predicates, order and limit from the real Supabase client's HTTP request against PostgreSQL.
async function queryPort(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input))
  const query = url.searchParams
  const cutoff = query.get('next_retry_at')?.slice('lte.'.length)
  const excluded = query.get('company_id')?.match(/^not\.in\.\((.*)\)$/)?.[1].split(',') ?? []
  const companyId = excluded.length ? null : query.get('company_id')?.slice('eq.'.length) ?? null
  expect(url.pathname).toBe('/rest/v1/invoice_export_items')
  expect(query.get('status')).toBe('eq.failed_retryable')
  if (init?.method === 'PATCH') {
    const patch = JSON.parse(String(init.body))
    expect(Object.keys(patch)).toEqual(['next_retry_at'])
    const { affectedRows } = await db.query(
      "update invoice_export_items set next_retry_at = $1 where company_id = $2 and id = $3 and status = 'failed_retryable' and next_retry_at = $4 and updated_at = $5",
      [patch.next_retry_at, companyId, query.get('id')?.slice('eq.'.length),
        query.get('next_retry_at')?.slice('eq.'.length), query.get('updated_at')?.slice('eq.'.length)],
    )
    updateCounts.push(affectedRows ?? 0)
    return new Response(null, { status: 204 })
  }
  expect(cutoff).toBeDefined()
  const args = [cutoff!]
  const predicates = ["status = 'failed_retryable'", 'next_retry_at <= $1']
  if (companyId) predicates.push(`company_id = $${args.push(companyId)}`)
  for (const id of excluded) predicates.push(`company_id <> $${args.push(id)}`)

  if (init?.method === 'HEAD') {
    reads.push({ cutoff: cutoff!, companyId, kind: 'diagnostic' })
    expect(new Headers(init.headers).get('prefer')).toContain('count=exact')
    const complement = query.get('or')?.slice(1, -1).split(',') ?? []
    expect(complement.slice(0, 3)).toEqual([
      `${approvalStatus}.neq.approved`, `${approvalStatus}.is.null`, `${approvedBy}.is.null`,
    ])
    const pattern = complement[3]?.slice(`${approvedBy}.not.match.`.length)
    if (!pattern) throw new Error('Missing approving actor filter')
    expect(complement[3]).toBe(`${approvedBy}.not.match.${pattern}`)
    predicates.push(`(${statusSql} <> 'approved' or ${statusSql} is null or ${actorSql} is null or ${actorSql} !~ $${args.push(pattern)})`)
    const { rows } = await db.query<{ count: number }>(`select count(*)::int from invoice_export_items where ${predicates.join(' and ')}`, args)
    return new Response(null, { headers: { 'content-range': `*/${rows[0].count}` } })
  }

  reads.push({ cutoff: cutoff!, companyId, kind: 'selection' })
  if (query.has(approvalStatus)) {
    expect(query.get(approvalStatus)).toBe('eq.approved')
    predicates.push(`${statusSql} = 'approved'`)
  }
  if (query.has(approvedBy)) {
    const filter = query.get(approvedBy)!
    expect(filter).toMatch(/^match\./)
    predicates.push(`${actorSql} ~ $${args.push(filter.slice('match.'.length))}`)
  }
  const order = query.get('order')
  expect(['next_retry_at.asc', 'next_retry_at.asc,id.asc']).toContain(order)
  const orderBy = order === 'next_retry_at.asc,id.asc' ? 'next_retry_at, id' : 'next_retry_at'
  const { rows } = await db.query(`select id, company_id, metadata, next_retry_at, updated_at from invoice_export_items where ${predicates.join(' and ')}
    order by ${orderBy} limit $${args.push(query.get('limit')!)}`, args)
  return Response.json(rows)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create table invoice_export_items(
    id uuid primary key, company_id uuid, status text, next_retry_at timestamptz, metadata jsonb,
    attempt_count integer not null default 4, updated_at timestamptz not null default '2000-01-01T00:00:00Z'
  )`)
})

afterAll(async () => { await db?.close() })

const approved = { approval: { status: 'approved', approved_by: ` ${actor.toUpperCase()} ` } }

async function addItem(id: string, metadata: object, attributes?: { company_id?: string; status?: string; next_retry_at?: string }) {
  await db.query('insert into invoice_export_items(id,company_id,status,next_retry_at,metadata) values ($1,$2,$3,$4,$5)', [id, attributes?.company_id ?? company,
    attributes?.status ?? 'failed_retryable', attributes?.next_retry_at ?? '2000-01-01T00:00:00Z', JSON.stringify(metadata)])
}

beforeEach(async () => {
  reads.length = 0
  updateCounts.length = 0
  ports.paused.clear()
  ports.fetch.mockReset().mockImplementation(queryPort)
  ports.withLock.mockReset().mockResolvedValue({ status: 'sent' })
  await db.exec('truncate invoice_export_items')
})

describe('approved invoice retry queue selection', () => {
  it('moves an item forward when its parking fails, so that it does not lead the queue again (PROD-279)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await addItem(uuid(1), approved)
    ports.withLock.mockRejectedValue(new InvoiceProviderConfigError('x', 'Inställning saknas'))
    const updates: Record<string, unknown>[] = []
    ports.fetch.mockImplementation(async (input, init) => {
      if (init?.method !== 'PATCH') return queryPort(input, init)
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      updates.push(body)
      if (body.status) throw new Error('nere')
      return new Response(null, { status: 204 })
    })
    await processDueApprovedInvoiceRetries({ limit: 50 })
    expect(updates.at(-1)).toEqual({ next_retry_at: expect.any(String) })
    expect(Date.parse(String(updates.at(-1)?.next_retry_at))).toBeGreaterThan(Date.now())
  })

  it('reaches the next company behind 50 invoices of a paused company, and the paused one after it resumes (OPS-097)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (let n = 1; n <= 50; n += 1) await addItem(uuid(n), approved, { company_id: otherCompany })
    await addItem(uuid(60), approved, { next_retry_at: '2000-01-02T00:00:00Z' })
    ports.paused.add(otherCompany)
    expect(await processDueApprovedInvoiceRetries({ limit: 50 })).toMatchObject({ sent: 1, failed: 0, companiesStopped: 1 })
    expect(ports.withLock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lockKey: `approved-invoice:${company}:${uuid(60)}` }))
    expect(updateCounts).toEqual([])
    ports.paused.clear()
    expect(await processDueApprovedInvoiceRetries({ limit: 50 })).toMatchObject({ sent: 50, failed: 0 })
    expect(new Set(ports.withLock.mock.calls.slice(1).map(([call]) => call.lockKey)).size).toBe(50)
  })

  it('picks eligible work behind 50 older items without a usable approval and reports the gap', async () => {
    const invalid = [{}, { approval: { status: 'pending', approved_by: actor } },
      ...[null, 123, { id: actor }, '  '].map(approved_by => ({ approval: { status: 'approved', approved_by } }))]
    for (let n = 1; n <= 50; n += 1) await addItem(uuid(n), invalid[n % invalid.length])
    await addItem(oldestEligible, approved, { next_retry_at: '2000-01-02T00:00:00Z' })
    await addItem(uuid(53), approved, { company_id: otherCompany })
    await addItem(uuid(54), {}, { company_id: otherCompany })
    await addItem(uuid(55), {}, { next_retry_at: '2099-01-01T00:00:00Z' })
    await addItem(uuid(56), {}, { status: 'configuration_error' })

    expect(await processDueApprovedInvoiceRetries({ companyId: company, limit: 50 })).toEqual({
      processed: 1, sent: 1, failed: 0, needsApproval: 50,
    })
    expect(ports.withLock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lockKey: `approved-invoice:${company}:${oldestEligible}` }))
    expect(reads).toEqual([
      { kind: 'selection', companyId: company, cutoff: expect.any(String) },
      { kind: 'diagnostic', companyId: company, cutoff: reads[0].cutoff },
    ])
  })

  it('keeps stable oldest-first ties and processes a bounded batch if the diagnostic read fails', async () => {
    const logger = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    ports.fetch.mockImplementation(async (input, init) => init?.method === 'HEAD'
      ? new Response(null, { status: 400 })
      : queryPort(input, init))
    await addItem(nextEligible, approved)
    await addItem(oldestEligible, approved)
    await addItem(uuid(50), approved, { next_retry_at: '2000-01-02T00:00:00Z' })

    try {
      expect(await processDueApprovedInvoiceRetries({ limit: 1 })).toEqual({
        processed: 1, sent: 1, failed: 0, needsApproval: null,
      })
      expect(ports.withLock).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lockKey: `approved-invoice:${company}:${oldestEligible}` }))
    } finally {
      logger.mockRestore()
    }
  })
})

it('reaches the next tenant on a later tick while freeze preserves the held retry and counters', async () => {
  const frozen = uuid(75)
  const ready = uuid(76)
  await addItem(frozen, approved, { next_retry_at: '2000-01-01T00:00:00Z' })
  await addItem(ready, approved, { company_id: otherCompany, next_retry_at: '2000-01-02T00:00:00Z' })
  ports.withLock.mockImplementation(async ({ companyId }: { companyId: string }) => {
    if (companyId === company) throw new OutboundFrozenError('invoice_export', null)
    return { status: 'sent' }
  })

  const first = await processDueApprovedInvoiceRetries({ limit: 1 })
  expect(first).toMatchObject({ processed: 1, sent: 0, failed: 1 })
  const snapshot = await db.query<{ status: string; attempt_count: number; metadata: object; due: boolean }>(
    'select status, attempt_count, metadata, next_retry_at < now() as due from invoice_export_items where id=$1', [frozen],
  )
  expect(snapshot.rows).toEqual([{ status: 'failed_retryable', attempt_count: 4, metadata: approved, due: false }])
  expect(updateCounts).toEqual([1])
  expect(await processDueApprovedInvoiceRetries({ limit: 1 })).toMatchObject({ processed: 1, sent: 1, failed: 0 })
  expect(ports.withLock).toHaveBeenCalledWith(expect.objectContaining({ lockKey: `approved-invoice:${otherCompany}:${ready}` }))

  await db.query("update invoice_export_items set next_retry_at = '2000-01-01T00:00:00Z' where id=$1", [frozen])
  expect(await processDueApprovedInvoiceRetries({ companyId: company, limit: 1 })).toMatchObject({ sent: 0, failed: 1 })
  expect((await db.query('select status, attempt_count, metadata from invoice_export_items where id=$1', [frozen])).rows)
    .toEqual([{ status: 'failed_retryable', attempt_count: 4, metadata: approved }])
  expect(updateCounts).toEqual([1, 1])
})

it('defers a native freeze outcome without overwriting a concurrent review change', async () => {
  await addItem(oldestEligible, approved)
  ports.withLock.mockImplementationOnce(async () => {
    await db.query("update invoice_export_items set updated_at = '2001-01-01T00:00:00Z' where id=$1", [oldestEligible])
    return { status: 'outbound_frozen' }
  })

  expect(await processDueApprovedInvoiceRetries({ companyId: company, limit: 1 })).toMatchObject({ sent: 0, failed: 1 })
  expect(updateCounts).toEqual([0])
  expect((await db.query('select next_retry_at <= now() as due from invoice_export_items where id=$1', [oldestEligible])).rows)
    .toEqual([{ due: true }])

  ports.withLock.mockResolvedValueOnce({ status: 'outbound_frozen' })
  expect(await processDueApprovedInvoiceRetries({ companyId: company, limit: 1 })).toMatchObject({ sent: 0, failed: 1 })
  expect(updateCounts).toEqual([0, 1])
})

it('leaves a native purchase reconciliation review untouched', async () => {
  await addItem(oldestEligible, approved)
  ports.withLock.mockImplementationOnce(async () => {
    await db.query("update invoice_export_items set status='needs_review',next_retry_at=null where id=$1", [oldestEligible])
    return { status: 'needs_review', errorCode: 'invoice_export_outbound_frozen' }
  })
  expect(await processDueApprovedInvoiceRetries({ companyId: company, limit: 1 })).toMatchObject({ sent: 0, failed: 1 })
  expect(updateCounts).toEqual([])
  expect((await db.query('select status, next_retry_at from invoice_export_items where id=$1', [oldestEligible])).rows)
    .toEqual([{ status: 'needs_review', next_retry_at: null }])
}, 60_000)

vi.mock('@/lib/integrations/billing/capway/auth', () => ({
  resolveCapwayConnectionConfig: async () => ({ companyId: company, provider: 'capway_aptic', environment: 'test' }),
}))
vi.mock('@/lib/integrations/billing/capway/client', () => ({ CapwayApticClient: class {} }))

it.each([
  ['capway_vat_review', 'ok'],
  ['capway_codes_review', 'ok'],
  ['capway_codes_review', 'unavailable'],
  ['capway_vat_review', 'changed'],
] as const)('släpper fram nästa bolag vid %s, även om parkeringen får utfallet %s', async (code, mode) => {
  await addItem(oldestEligible, approved)
  await addItem(nextEligible, approved, { company_id: otherCompany, next_retry_at: '2000-01-02T00:00:00Z' })
  const totals = { amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 }
  const customerId = uuid(1), underlayId = uuid(2), runId = uuid(3), invoiceId = uuid(4)
  const rows: Record<string, unknown> = {
    invoice_export_runs: { id: runId, environment: 'test', financing_mode: 'factoring_with_recourse', billing_month: '2026-10' },
    pricing_runs: { status: 'locked', locked_at: '2026-11-01', billing_underlay_id: underlayId, total_ex_vat: 100, vat_amount: 25, total_inc_vat: 125 },
    customers: { id: customerId },
    billing_underlays: { id: underlayId, price_area: 'SE3', total_kwh: 20, customer_id: customerId, status: 'validated', readiness_status: 'ready' },
    companies: [{ id: company, invoice_export_target_system: 'capway_aptic', billing_provider_environment: 'test', invoice_export_enabled: true }],
    customer_invoices: { id: invoiceId, customer_id: customerId, metadata: approved, ...totals, calculation_snapshot_sha256: 'a'.repeat(64) },
    pricing_preview_lines: [{ ...totals, description: 'El', vat_rate: code === 'capway_vat_review' ? 0.249 : 0.25 }],
  }
  let locked = false
  let park: Record<string, unknown> | undefined
  const tasks: Record<string, unknown>[] = []
  ports.withLock.mockImplementationOnce(async ({ run }) => {
    locked = true
    try { return await run({ lockToken: 'lease' }) } finally { locked = false }
  })
  ports.fetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    const table = url.pathname.split('/').at(-1)!
    const q = url.searchParams
    if (table === 'invoice_export_items') {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body))
        if (!patch.status) return queryPort(input, init)
        park = { ...patch, locked, run: q.get('export_run_id'), filter: q.get('status') }
        if (mode === 'unavailable') return new Response(null, { status: 400 })
        if (mode === 'changed') await db.query("update invoice_export_items set updated_at='2001-01-01',next_retry_at='2099-01-01' where id=$1", [oldestEligible])
        const result = await db.query(`update invoice_export_items set status=$1,next_retry_at=$2,updated_at=$3
          where company_id=$4 and id=$5 and status=$6 and updated_at=$7 and next_retry_at=$8 returning id`,
        [patch.status, patch.next_retry_at, patch.updated_at,
          ...['company_id','id','status','updated_at','next_retry_at'].map(field => q.get(field)?.slice(3))])
        return Response.json(result.rows[0] ?? null)
      }
      if (!q.has('id')) return queryPort(input, init)
      const item = (await db.query<Record<string, unknown>>('select * from invoice_export_items where id=$1', [oldestEligible])).rows[0]
      return Response.json({ ...item, ...totals, total_kwh: 20, customer_id: customerId, billing_underlay_id: underlayId,
        export_run_id: runId, pricing_run_id: uuid(6), provider: 'capway_aptic', environment: 'test' })
    }
    if (table === 'customer_operation_tasks') {
      if (init?.method !== 'POST') return Response.json(tasks)
      tasks.push(JSON.parse(String(init.body)))
      return new Response(null, { status: 201 })
    }
    return Object.hasOwn(rows, table) ? Response.json(rows[table]) : new Response(null, { status: 400 })
  })
  expect(await processDueApprovedInvoiceRetries({ limit: 1 })).toMatchObject({ processed: 1, failed: 1, sent: 0 })
  expect(tasks).toMatchObject([{ company_id: company, task_type: code, metadata: { invoiceId, invoiceExportItemId: oldestEligible } }])
  expect(park).toMatchObject({ locked: true, run: 'eq.' + runId, filter: 'eq.failed_retryable', status: 'needs_review', next_retry_at: null, error_code: code })
  const snapshot = await db.query(`select status,attempt_count,metadata,next_retry_at is null as parked,
    next_retry_at>now() as deferred from invoice_export_items where id=$1`, [oldestEligible])
  expect(snapshot.rows).toEqual([{ attempt_count: 4, metadata: approved, parked: mode === 'ok',
    deferred: mode === 'ok' ? null : true, status: mode === 'ok' ? 'needs_review' : 'failed_retryable' }])
  expect(updateCounts).toEqual(mode === 'ok' ? [] : [mode === 'changed' ? 0 : 1])
  expect(await processDueApprovedInvoiceRetries({ limit: 1 })).toMatchObject({ processed: 1, failed: 0, sent: 1 })
  expect(ports.withLock).toHaveBeenLastCalledWith(expect.objectContaining({ lockKey: `approved-invoice:${otherCompany}:${nextEligible}` }))
})
