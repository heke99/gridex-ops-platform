// 21.2. The nightly reconciliation runs through its real SQL function locally.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/cron/reconciliation/end-to-end/route'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), auth: vi.fn(), lock: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/automation/scheduledAuth', () => ({ authorizeScheduledRequest: io.auth }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: io.lock }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))

const db = new PGlite()
const client = pgliteServiceClient(() => db)
const id = (n: number) => '21020000-0000-4000-8000-' + String(n).padStart(12, '0')
const request = (scope = '') => new NextRequest('https://example.invalid/api/cron/reconciliation/end-to-end' + scope)
const rpcName = 'gridex_run_end_to_end_reconciliation'
const receipt = { findings_opened: 1, findings_resolved: 2, total_open: 3, run_at: '2027-01-21T05:30:00Z' }

beforeAll(async () => {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  const findings = schema.match(/CREATE TABLE public\.platform_reconciliation_findings \([\s\S]*?\n\);/)![0]
  const reconcile = schema.match(/CREATE FUNCTION public\.gridex_run_end_to_end_reconciliation\([\s\S]*?\n\$\$;/)![0]
  await db.exec(`
    create role service_role;
    create table companies(id uuid primary key);
    grant select on companies to service_role;
    create table customer_sites(id uuid,company_id uuid,status text,grid_owner_id uuid,grid_area_code text,price_area_code text,resolution_status text);
    create table normalized_metering_values(id uuid,company_id uuid,metering_point_id uuid,period_start date,period_end date,billing_status text,revision_status text,supply_period_id uuid);
    create table billing_underlays(id uuid,company_id uuid,status text,readiness_status text,readiness_issues jsonb);
    create table invoice_export_items(id uuid,company_id uuid,status text,provider text,provider_invoice_guid text,provider_invoice_id text,provider_reconciliation_status text);
    create table manual_email_outbox(id uuid,company_id uuid,status text,queued_at timestamptz,attempts int,last_error text);
    create table invoice_provider_events(id uuid,company_id uuid,status text,received_at timestamptz,attempt_count int,failure_reason text);
    ${findings}
    create unique index on platform_reconciliation_findings(company_id,finding_key);
    ${reconcile}
  `)
}, 90000)
afterAll(() => db.close())

beforeEach(async () => {
  vi.clearAllMocks()
  io.auth.mockReturnValue(true)
  io.lock.mockImplementation(({ run }) => run())
  io.from.mockImplementation(client.from)
  io.rpc.mockImplementation(client.rpc)
  await db.exec('truncate companies,customer_sites,platform_reconciliation_findings')
})

it('sparar de andra bolagens fynd när en skrivning avbryts och räknar rätt efter omkörning', async () => {
  await db.exec(`
    insert into companies values ('${id(1)}'), ('${id(2)}'), ('${id(3)}');
    insert into customer_sites(id, company_id) select gen_random_uuid(), id from companies;
    alter table platform_reconciliation_findings add constraint synthetic_detail check (company_id <> '${id(2)}');
  `)
  try {
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      ok: false, code: 'end_to_end_reconciliation_incomplete', company_count: 3, failed_count: 1,
      failed_company_ids: [id(2)],
      result: [{ findings_opened: 2, findings_resolved: 0, total_open: 2, run_at: expect.any(String) }],
    })
    expect((await db.query('select company_id from platform_reconciliation_findings order by company_id')).rows)
      .toEqual([{ company_id: id(1) }, { company_id: id(3) }])
  } finally {
    await db.exec('alter table platform_reconciliation_findings drop constraint synthetic_detail')
  }
  await db.query("update customer_sites set status = 'closed' where company_id = $1", [id(1)])
  const retry = await POST(request())
  expect(retry.status).toBe(200)
  expect(await retry.json()).toEqual({ ok: true, result: [
    { findings_opened: 1, findings_resolved: 1, total_open: 2, run_at: expect.any(String) },
  ] })
})

it('läser förbi 1000 bolag utan bortfall och fortsätter efter ett kastat fel och ett ogiltigt kvitto', async () => {
  const ids = Array.from({ length: 1003 }, (_, n) => id(n + 1))
  await db.query('insert into companies select unnest($1::uuid[])', [ids])
  io.rpc.mockImplementation(async (_name, args) => {
    if (args.p_company_id === id(502)) throw Error('synthetic private detail')
    if (args.p_company_id === id(1001)) return { data: [], error: null }
    return { data: [receipt], error: null }
  })
  const response = await GET(request())
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({
    ok: false, code: 'end_to_end_reconciliation_incomplete', company_count: 1003, failed_count: 2,
    failed_company_ids: [id(502), id(1001)],
    result: [{ findings_opened: 1001, findings_resolved: 2002, total_open: 3003, run_at: receipt.run_at }],
  })
  expect(io.rpc.mock.calls.map(([, args]) => args.p_company_id).sort()).toEqual(ids)
  expect(io.lock).toHaveBeenCalledWith(expect.objectContaining({ lockKey: 'reconciliation:end-to-end:all', companyId: null }))
})

it('behåller tidigare kvitto och lås för en begäran om ett enda bolag', async () => {
  io.rpc.mockResolvedValue({ data: [receipt], error: null })
  const response = await POST(request('?company_id=' + id(2)))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true, result: [receipt] })
  expect(io.from).not.toHaveBeenCalled()
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith(rpcName, { p_company_id: id(2) })
  expect(io.lock).toHaveBeenCalledWith(expect.objectContaining({ lockKey: 'reconciliation:end-to-end:' + id(2), companyId: id(2) }))
})

it('öppnar inget lås och läser inget när schemaläggaren saknar behörighet', async () => {
  io.auth.mockReturnValue(false)
  expect((await GET(request())).status).toBe(401)
  expect(io.lock).not.toHaveBeenCalled()
  expect(io.from).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('behåller nollsummorna för ett tomt urval utan att köra ett oavgränsat anrop', async () => {
  const response = await GET(request())
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true, result: [
    { findings_opened: 0, findings_resolved: 0, total_open: 0, run_at: expect.any(String) },
  ] })
  expect(io.rpc).not.toHaveBeenCalled()
})

it('redovisar inga påhittade nollor om varje bolag saknar kvitto', async () => {
  await db.query('insert into companies values ($1), ($2)', [id(1), id(2)])
  io.rpc.mockResolvedValueOnce({ data: [receipt], error: { message: 'synthetic private detail' } })
    .mockResolvedValueOnce({ data: [{ ...receipt, total_open: -1 }], error: null })
  const response = await GET(request())
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({
    ok: false, code: 'end_to_end_reconciliation_incomplete', company_count: 2, failed_count: 2,
    failed_company_ids: [id(1), id(2)], result: [],
  })
})

it.each(['enskilt bolag', 'sidläsning'])('rapporterar ett fel utan privata uppgifter vid %s', async mode => {
  const detail = 'synthetic private detail'
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    io.rpc.mockRejectedValue(Error(detail))
    await db.query('insert into companies values ($1)', [id(1)])
    io.from.mockImplementationOnce(client.from).mockImplementationOnce(() => { throw Error(detail) })
    const response = await GET(request(mode === 'enskilt bolag' ? '?company_id=' + id(1) : ''))
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body).toMatchObject({ ok: false, code: 'end_to_end_reconciliation_failed', trace_id: expect.any(String) })
    expect(JSON.stringify([body, log.mock.calls])).not.toContain(detail)
    expect(io.rpc).toHaveBeenCalledTimes(mode === 'enskilt bolag' ? 1 : 0)
  } finally {
    io.from.mockReset()
    log.mockRestore()
  }
})
