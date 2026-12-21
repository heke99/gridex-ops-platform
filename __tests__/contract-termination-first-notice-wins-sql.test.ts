// Simulation finding 20261029-3f1a8ab1/claude-track2/015, port of PR #938 (no masterplan ID).
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = 'supabase/migrations/20261215200000_contract_termination_first_notice_wins.sql'
const company = '00000000-0000-0000-0000-00000000c001'
const otherCompany = '00000000-0000-0000-0000-00000000c002'
const customer = '00000000-0000-0000-0000-00000000a001'
const contract = '00000000-0000-0000-0000-00000000b001'
const actor = '00000000-0000-0000-0000-00000000d001'

/** The predecessor command exactly as captured in supabase/schema.sql 4871ff7a
 * (the body 20261124030200 produced, before this forward), frozen as a fixture
 * because the current capture already contains the forward's result. The
 * migration's sha256 pin over prosrc is exercised against it. */
function currentCommandDdl() {
  return fs.readFileSync('__tests__/fixtures/contract-event-command-4871ff7a.sql', 'utf8')
}

/** The command as captured in the current supabase/schema.sql (after this forward). */
function capturedCommandDdl() {
  const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
  const start = schema.indexOf('CREATE FUNCTION public.gridex_record_customer_contract_event_v1(')
  const end = schema.indexOf('\n$$;\n', start)
  if (start < 0 || end < 0) throw new Error('current command not found in schema.sql')
  return schema.slice(start, end + 5)
}

// Isolated command execution on synthetic rows. Only the columns the command
// reads or writes are modelled; other production triggers, RLS and PostgREST
// stay outside this proof.
const harness = `
  create schema auth; create schema extensions;
  create role anon; create role authenticated; create role service_role;
  create function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create function extensions.digest(value text, algorithm text) returns bytea
    language sql immutable as $$ select sha256(convert_to(value, 'UTF8')) $$;
  create table public.customer_contracts (
    id uuid primary key, company_id uuid not null, customer_id uuid not null,
    status text not null, lifecycle_stage text, starts_at date, actual_start_date date, signed_at timestamptz,
    locked_at timestamptz, signature_snapshot_sha256 text, contract_publication_version_id uuid,
    contract_product_version_id uuid, legal_bundle_version_id uuid, contract_price_snapshot_id uuid,
    ends_at date, ended_at timestamptz, termination_notice_date date, termination_reason text,
    withdrawal_requested_at timestamptz, rejected_reason text, status_reason_code text,
    metadata jsonb default '{}'::jsonb, updated_by uuid, updated_at timestamptz);
  create table public.customer_contract_events (
    id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_contract_id uuid not null, customer_id uuid not null, event_type text not null,
    happened_at timestamptz not null, note text, metadata jsonb, actor_user_id uuid,
    created_at timestamptz not null default clock_timestamp());
  create table public.domain_events (
    id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
    aggregate_type text, aggregate_id uuid, actor_user_id uuid, source text,
    idempotency_key text unique, payload jsonb);
  create table public.event_outbox (
    id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid unique,
    destination_type text, destination_key text, payload jsonb);
  -- 20261124005300
  create schema gridex_contract_notice_receipts;
  create table gridex_contract_notice_receipts.receipts (
    event_id uuid primary key references public.customer_contract_events(id) on delete cascade,
    recorded_order bigint generated always as identity unique,
    company_id uuid not null, customer_id uuid not null, contract_id uuid not null,
    notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz,
    check (isfinite(notice_received_on)),
    check (planned_contract_end_on is null or (
      isfinite(planned_contract_end_on) and planned_contract_end_on >= notice_received_on
      and stored_ended_at is not null and isfinite(stored_ended_at))));
`

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(harness)
  await db.exec(currentCommandDdl())
  await db.exec(fs.readFileSync(forward, 'utf8'))
  await db.exec(`select set_config('request.jwt.claim.role', 'service_role', false)`)
})

beforeEach(async () => {
  await db.exec(`truncate public.customer_contracts, public.customer_contract_events, public.domain_events,
    public.event_outbox, gridex_contract_notice_receipts.receipts`)
  await db.query(`insert into public.customer_contracts(id,company_id,customer_id,status,starts_at,actual_start_date,signed_at)
    values ($1,$2,$3,'active','2026-03-01','2026-03-01','2026-02-10T09:00:00Z')`, [contract, company, customer])
})

afterAll(async () => { await db.close() })

type Notice = { happenedAt: string; derived?: string | null; key: string; metadata?: Record<string, unknown> }
const notice = (input: Notice, companyId = company) => db.query<{ result: Record<string, unknown> }>(
  `select public.gridex_record_customer_contract_event_v1($1,$2,$3,'termination_notice_received',$4::timestamptz,
     null,$5::jsonb,$6,$7::timestamptz,$8) as result`,
  [companyId, contract, customer, input.happenedAt, JSON.stringify(input.metadata ?? {}), actor,
    input.derived ?? null, input.key])
const state = async () => (await db.query(`select termination_notice_date::text as notice,
  ended_at::date::text as ended from public.customer_contracts`)).rows[0]
const eventCount = async () => (await db.query<{ count: number }>(`select count(*)::int as count
  from public.customer_contract_events where event_type='termination_notice_received'`)).rows[0].count
const receipts = async () => (await db.query(`select notice_received_on::text as received,
  planned_contract_end_on::text as planned from gridex_contract_notice_receipts.receipts order by recorded_order`)).rows

describe('migration prerequisite pin', () => {
  it('refuses to replace a command whose body is not the pinned current body', async () => {
    const other = new PGlite()
    try {
      await other.exec(harness)
      await other.exec(currentCommandDdl().replace("'note'\n     ) then", "'note', 'drifted'\n     ) then"))
      await expect(other.exec(fs.readFileSync(forward, 'utf8')))
        .rejects.toThrow(/contract_termination_first_notice_wins_prerequisite_changed/)
    } finally {
      await other.close()
    }
  })

  it('the fixture is the pinned predecessor and the current capture includes both forward migrations', async () => {
    const prosrc = async (target: PGlite) => (await target.query<{ sha: string }>(`
      select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') as sha from pg_proc p
      where p.oid='public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)'::regprocedure`)).rows[0].sha
    const captured = new PGlite()
    const predecessor = new PGlite()
    try {
      await predecessor.exec(harness)
      await predecessor.exec(currentCommandDdl())
      expect(await prosrc(predecessor)).toBe('08854710533b55827b39a692c191c3c61fde8b4342e7d3091392d8ee44aa86ed')
      await captured.exec(harness)
      await captured.exec(capturedCommandDdl())
      expect(await prosrc(db)).toBe('c825f433e9a1499377f4f85859fdd35853620b61fae7152148cf4e8f64e3c177')
      await predecessor.exec(fs.readFileSync(forward, 'utf8'))
      expect(await prosrc(predecessor)).toBe(await prosrc(db))
      await predecessor.exec(fs.readFileSync('supabase/migrations/20261215402000_contract_notice_calendar_days.sql', 'utf8'))
      expect(await prosrc(predecessor)).toBe('e7b09b1162ba4ba1b979548d28852c8bf9007ffc38e02c1ef0994cd5741e081f')
      // 20261221500100 adds one line (termination_notice_received_at) on top of e7b09b11;
      // __tests__/r443-statistik-uppsagning-arkiverad.test.ts proves that exact delta.
      expect(await prosrc(captured)).toBe('1a42e0215371a262867e75f08134712a97e9e0f9f8f9e1f2d998194fbe35cadb')
    } finally {
      await captured.close()
      await predecessor.close()
    }
  })

  it('keeps SECURITY DEFINER, search_path and service_role-only execute', async () => {
    const fn = (await db.query<{ secdef: boolean; config: string[]; anon: boolean; auth: boolean; service: boolean }>(`
      select p.prosecdef as secdef, p.proconfig as config,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth,
        has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p
      where p.oid='public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)'::regprocedure`)).rows[0]
    expect(fn).toEqual({ secdef: true, config: ['search_path=public, extensions, pg_catalog, pg_temp'],
      anon: false, auth: false, service: true })
  })
})

describe('termination notice: first valid receipt wins', () => {
  it('records the first receipt and its derived end', async () => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
    expect(await eventCount()).toBe(1)
  })

  it('rejects a later receipt with another date and changes nothing', async () => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    await expect(notice({ happenedAt: '2026-10-15T00:00:00Z', derived: '2027-04-30T00:00:00Z', key: 'n2' }))
      .rejects.toThrow(/termination_notice_already_recorded/)
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
    expect(await eventCount()).toBe(1)
    expect(await receipts()).toHaveLength(1)
  })

  it('treats the same date again as idempotent without a duplicate event or receipt', async () => {
    const first = await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    const again = await notice({ happenedAt: '2026-09-01T08:30:00Z', derived: '2027-05-31T00:00:00Z', key: 'n1-other-key' })
    expect(again.rows[0].result).toMatchObject({ existing: true,
      terminationNotice: { noticeReceivedOn: '2026-09-01', plannedContractEndOn: '2027-03-01' } })
    expect((again.rows[0].result.event as { id: string }).id)
      .toBe((first.rows[0].result.event as { id: string }).id)
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
    expect(await eventCount()).toBe(1)
    expect(await receipts()).toHaveLength(1)
  })

  it('records an event once when the date was already stored by a contract write', async () => {
    await db.exec(`update public.customer_contracts set termination_notice_date='2026-09-01'`)
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
    expect(await eventCount()).toBe(1)
    expect(await receipts()).toEqual([{ received: '2026-09-01', planned: '2027-03-01' }])
  })

  it('applies an explicit override with reason and audits old and new values', async () => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    const corrected = await notice({ happenedAt: '2026-08-20T00:00:00Z', derived: '2027-02-28T00:00:00Z', key: 'n2',
      metadata: { override: true, override_reason: 'Fel datum registrerat, brevet stämplades 20 aug' } })
    expect(await state()).toEqual({ notice: '2026-08-20', ended: '2027-02-28' })
    expect(corrected.rows[0].result).toMatchObject({ existing: false,
      terminationNotice: { noticeReceivedOn: '2026-08-20', plannedContractEndOn: '2027-02-28' } })
    const audit = (await db.query<{ metadata: Record<string, unknown> }>(`select metadata from public.customer_contract_events
      where event_type='termination_notice_received' order by created_at desc limit 1`)).rows[0].metadata
    expect(audit.termination_notice_override).toMatchObject({
      reason: 'Fel datum registrerat, brevet stämplades 20 aug',
      previous_termination_notice_date: '2026-09-01', new_termination_notice_date: '2026-08-20',
      new_ended_at: expect.stringMatching(/^2027-02-28/), previous_ended_at: expect.stringMatching(/^2027-03-01/),
    })
    const domain = (await db.query<{ payload: Record<string, unknown> }>(`select payload from public.domain_events
      where payload->>'termination_notice_override' is not null`)).rows
    expect(domain).toHaveLength(1)
    // The receipt trail keeps the first and the corrected receipt in order.
    expect(await receipts()).toEqual([
      { received: '2026-09-01', planned: '2027-03-01' },
      { received: '2026-08-20', planned: '2027-02-28' },
    ])
  })

  it.each([{}, { override_reason: '   ' }])('rejects an override without a reason (%j)', async (extra) => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    await expect(notice({ happenedAt: '2026-08-20T00:00:00Z', derived: '2027-02-28T00:00:00Z', key: 'n2',
      metadata: { override: true, ...extra } })).rejects.toThrow(/termination_notice_override_reason_required/)
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
    expect(await eventCount()).toBe(1)
  })

  it.each([
    ['before the contract start', '2026-02-20T00:00:00Z', `update public.customer_contracts set signed_at='2026-01-01'`],
    ['before signing', '2026-02-05T00:00:00Z', `update public.customer_contracts set actual_start_date=null, starts_at=null`],
    ['before a requested start without delivery', '2026-02-20T00:00:00Z', `update public.customer_contracts set actual_start_date=null, signed_at='2026-01-01'`],
  ])('rejects a receipt %s', async (_label, happenedAt, setup) => {
    await db.exec(setup)
    await expect(notice({ happenedAt, derived: '2027-03-01T00:00:00Z', key: 'early' }))
      .rejects.toThrow(/termination_notice_before_contract_start/)
    await expect(notice({ happenedAt, key: 'early-override',
      metadata: { override: true, override_reason: 'försök' } }))
      .rejects.toThrow(/termination_notice_before_contract_start/)
    expect(await state()).toEqual({ notice: null, ended: null })
    expect(await eventCount()).toBe(0)
    expect(await receipts()).toHaveLength(0)
  })

  it('keeps tenant isolation and service-role requirement', async () => {
    await expect(notice({ happenedAt: '2026-09-01T00:00:00Z', key: 'x' }, otherCompany))
      .rejects.toThrow(/customer_contract_not_found_for_tenant/)
    await db.exec(`select set_config('request.jwt.claim.role', 'authenticated', false)`)
    try {
      await expect(notice({ happenedAt: '2026-09-01T00:00:00Z', key: 'y' }))
        .rejects.toThrow(/customer_contract_event_service_role_required/)
    } finally {
      await db.exec(`select set_config('request.jwt.claim.role', 'service_role', false)`)
    }
    expect(await eventCount()).toBe(0)
  })

  describe.each(['terminated', 'cancelled'])('%s event metadata', (eventType) => {
    const close = (key: string, metadata: Record<string, unknown>) => db.query(
      `select public.gridex_record_customer_contract_event_v1($1,$2,$3,$4,'2027-03-01T00:00:00Z',null,$5::jsonb,$6,null,$7)`,
      [company, contract, customer, eventType, JSON.stringify(metadata), actor, key])
    const recorded = async () => notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })

    it('keeps a recorded notice date silently while closing the contract', async () => {
      await recorded()
      const today = new Date().toISOString().slice(0, 10)
      await close('c1', { termination_notice_date: today, ended_at: `${today}T00:00:00Z` })
      expect((await db.query(`select status, termination_notice_date::text as notice, ended_at::date::text as ended
        from public.customer_contracts`)).rows[0]).toEqual({ status: eventType, notice: '2026-09-01', ended: today })
    })

    it('sets the notice date from metadata when none is recorded', async () => {
      await close('c1', { termination_notice_date: '2026-10-15' })
      expect((await state() as { notice: string }).notice).toBe('2026-10-15')
    })

    it('reads the metadata notice date as a Europe/Stockholm calendar date', async () => {
      await close('c1', { termination_notice_date: '2026-10-14T22:30:00Z' })
      expect((await state() as { notice: string }).notice).toBe('2026-10-15')
    })

    it('rejects an override without reason and audits an override with reason', async () => {
      await recorded()
      await expect(close('c1', { termination_notice_date: '2026-10-15', override: true }))
        .rejects.toThrow(/termination_notice_override_reason_required/)
      expect((await state() as { notice: string }).notice).toBe('2026-09-01')
      await close('c2', { termination_notice_date: '2026-10-15', override: true, override_reason: 'Rättat datum' })
      expect((await state() as { notice: string }).notice).toBe('2026-10-15')
      const audit = (await db.query<{ metadata: Record<string, unknown> }>(`select metadata from public.customer_contract_events
        where event_type=$1`, [eventType])).rows[0].metadata
      expect(audit.termination_notice_override).toMatchObject({ reason: 'Rättat datum',
        previous_termination_notice_date: '2026-09-01', new_termination_notice_date: '2026-10-15' })
    })
  })

  it('requires a derived end when overriding a contract that already has ended_at', async () => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    await expect(notice({ happenedAt: '2026-08-20T00:00:00Z', key: 'n2',
      metadata: { override: true, override_reason: 'Rättat' } }))
      .rejects.toThrow(/termination_notice_override_ends_at_required/)
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
  })

  it('allows an override without derived end when no end is stored', async () => {
    await notice({ happenedAt: '2026-09-01T00:00:00Z', key: 'n1' })
    await notice({ happenedAt: '2026-08-20T00:00:00Z', key: 'n2', metadata: { override: true, override_reason: 'Rättat' } })
    expect(await state()).toEqual({ notice: '2026-08-20', ended: null })
  })
})

describe('later fixes on the command still hold', () => {
  it('20261124004800: stores the Europe/Stockholm calendar date (00:30 local on the start day)', async () => {
    await notice({ happenedAt: '2026-02-28T23:30:00Z', key: 'tz' })
    expect((await state() as { notice: string }).notice).toBe('2026-03-01')
    const again = await notice({ happenedAt: '2026-03-01T10:00:00Z', key: 'tz-2' })
    expect(again.rows[0].result).toMatchObject({ existing: true })
    expect(await eventCount()).toBe(1)
  })

  it('20261124004800: a summer-time evening receipt is the next Stockholm day', async () => {
    await notice({ happenedAt: '2026-08-31T22:30:00Z', key: 'tz-summer' })
    expect((await state() as { notice: string }).notice).toBe('2026-09-01')
    expect(await receipts()).toEqual([{ received: '2026-09-01', planned: null }])
  })

  it('20261124005300: writes a receipt row in the event transaction and returns terminationNotice', async () => {
    const result = await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    expect(result.rows[0].result).toMatchObject({ existing: false,
      terminationNotice: { noticeReceivedOn: '2026-09-01', plannedContractEndOn: '2027-03-01' } })
    const row = (await db.query(`select r.company_id, r.customer_id, r.contract_id, r.event_id = e.id as linked,
        r.stored_ended_at::date::text as stored
      from gridex_contract_notice_receipts.receipts r join public.customer_contract_events e on e.id = r.event_id`)).rows
    expect(row).toEqual([{ company_id: company, customer_id: customer, contract_id: contract, linked: true, stored: '2027-03-01' }])
    const replay = await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    expect(replay.rows[0].result).toMatchObject({ existing: true,
      terminationNotice: { noticeReceivedOn: '2026-09-01', plannedContractEndOn: '2027-03-01' } })
    expect(await receipts()).toHaveLength(1)
  })

  it('20261124005300: a stored contract end leaves the planned end empty', async () => {
    await db.exec(`update public.customer_contracts set ends_at='2027-12-31'`)
    await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
    expect(await receipts()).toEqual([{ received: '2026-09-01', planned: null }])
  })

  it.each(['terminated', 'cancelled', 'expired'])(
    '20261124030200: a notice on a %s contract keeps the final ended_at', async (status) => {
      await db.exec(`update public.customer_contracts set status='${status}', ended_at='2026-11-30T00:00:00Z'`)
      const result = await notice({ happenedAt: '2026-09-01T00:00:00Z', derived: '2027-03-01T00:00:00Z', key: 'n1' })
      expect(await state()).toEqual({ notice: '2026-09-01', ended: '2026-11-30' })
      expect(result.rows[0].result).toMatchObject({
        terminationNotice: { noticeReceivedOn: '2026-09-01', plannedContractEndOn: null } })
      // A correction on a final contract needs no derived end and still keeps ended_at.
      await notice({ happenedAt: '2026-08-20T00:00:00Z', key: 'n2',
        metadata: { override: true, override_reason: 'Rättat' } })
      expect(await state()).toEqual({ notice: '2026-08-20', ended: '2026-11-30' })
      expect(await receipts()).toEqual([
        { received: '2026-09-01', planned: null },
        { received: '2026-08-20', planned: null },
      ])
    })
})

describe('direct table writes cannot bypass the first-wins rule', () => {
  it.each([
    ['before the start', '2026-02-20', ''],
    ['before signing (Stockholm date)', '2026-02-10', `, signed_at='2026-02-10T23:30:00Z'`],
  ])('rejects a direct first setting %s', async (_label, date, extra) => {
    if (extra) await db.exec(`update public.customer_contracts set starts_at=null, actual_start_date=null${extra}`)
    await expect(db.exec(`update public.customer_contracts set termination_notice_date='${date}'`))
      .rejects.toThrow(/termination_notice_before_contract_start/)
    expect((await state() as { notice: string | null }).notice).toBeNull()
  })

  it('accepts a direct first setting on or after the start', async () => {
    await db.exec(`update public.customer_contracts set termination_notice_date='2026-03-01'`)
    expect((await state() as { notice: string }).notice).toBe('2026-03-01')
  })

  it.each([`'2026-10-15'`, 'null'])('rejects a direct change of a recorded date to %s', async (value) => {
    await db.exec(`update public.customer_contracts set termination_notice_date='2026-09-01'`)
    await expect(db.exec(`update public.customer_contracts set termination_notice_date=${value}`))
      .rejects.toThrow(/termination_notice_already_recorded/)
    expect((await state() as { notice: string }).notice).toBe('2026-09-01')
  })

  it('does not block other column updates or keeping the same date', async () => {
    await db.exec(`update public.customer_contracts set termination_notice_date='2026-09-01'`)
    await db.exec(`update public.customer_contracts set termination_reason='customer_request',
      termination_notice_date='2026-09-01', ended_at='2027-03-01T00:00:00Z'`)
    expect(await state()).toEqual({ notice: '2026-09-01', ended: '2027-03-01' })
  })

  it('still lets the command override after a direct first write, and clears its marker', async () => {
    await db.exec(`update public.customer_contracts set termination_notice_date='2026-09-01'`)
    await notice({ happenedAt: '2026-08-20T00:00:00Z', key: 'o1', metadata: { override: true, override_reason: 'Rättat' } })
    expect((await state() as { notice: string }).notice).toBe('2026-08-20')
    await expect(db.exec(`update public.customer_contracts set termination_notice_date='2026-10-15'`))
      .rejects.toThrow(/termination_notice_already_recorded/)
  })
})
