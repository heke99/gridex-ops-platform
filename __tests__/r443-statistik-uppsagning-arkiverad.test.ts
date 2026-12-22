// r443: statistik uppsägning arkiverad
// Ägarbeslut 2026-12-21: ett avtal som arkiveras (status cancelled) efter kundens
// uppsägning räknas bara som "Uppsägningar (alla typer)", inte som "Avvisade och
// avbrutna avtal". Beviset är termination_notice_received_at (20261221500100), som
// bara kundens uppsägning sätter. Kommandot körs ur supabase/schema.sql plus
// framåtmigreringen i PGlite med syntetiska rader; måtten körs mot en PostgREST-lik
// filterattrapp.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const select = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: select }))
import { readActivityMetrics } from '@/lib/analytics/activityMetrics'

const forward = fs.readFileSync('supabase/migrations/20261221500100_customer_contract_termination_notice_received_at.sql', 'utf8')
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const COMMAND = 'public.gridex_record_customer_contract_event_v1('
function capturedCommand() {
  const start = schema.indexOf('CREATE FUNCTION ' + COMMAND)
  const end = schema.indexOf('\n$$;\n', start)
  if (start < 0 || end < 0) throw Error('command not found in schema.sql')
  return schema.slice(start, end + 5)
}
const NEW_LINE = '        termination_notice_received_at = coalesce(termination_notice_received_at, p_happened_at),\n'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), customer = uid(11), actor = uid(5)

// Bara kolumner som kommandot läser eller skriver; övriga produktionstriggrar och RLS
// ligger utanför detta bevis (samma avgränsning som contract-termination-first-notice-wins-sql).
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
  create schema gridex_contract_notice_receipts;
  create table gridex_contract_notice_receipts.receipts (
    event_id uuid primary key references public.customer_contract_events(id) on delete cascade,
    recorded_order bigint generated always as identity unique,
    company_id uuid not null, customer_id uuid not null, contract_id uuid not null,
    notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz);
  create schema gridex_ediel_retention;
  create table gridex_ediel_retention.record_class_catalog (retention_class text primary key, source_table text not null);
  create table gridex_ediel_retention.record_tombstones (retention_class text not null, target_id uuid not null);
  insert into gridex_ediel_retention.record_class_catalog values ('customer_contract_record', 'customer_contracts');
`
const prosrc = async (db: PGlite) => (await db.query<{ sha: string }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') sha
  from pg_proc where oid='public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)'::regprocedure`)).rows[0].sha

async function fresh() {
  const db = new PGlite()
  await db.exec(harness)
  await db.exec(capturedCommand())
  return db
}
const addContract = (db: PGlite, id: string, companyId = companyA, status = 'active') =>
  db.query(`insert into public.customer_contracts(id,company_id,customer_id,status,starts_at,actual_start_date,signed_at)
    values ($1,$2,$3,$4,'2026-03-01','2026-03-01','2026-02-10T09:00:00Z')`, [id, companyId, customer, status])
const record = (db: PGlite, contract: string, type: string, happenedAt: string, metadata: Row = {}, key = `${type}:${happenedAt}:${contract}`) =>
  db.query(`select public.gridex_record_customer_contract_event_v1($1,$2,$3,$4,$5::timestamptz,null,$6::jsonb,$7,null,$8) result`,
    [companyA, contract, customer, type, happenedAt, JSON.stringify(metadata), actor, key])
// Exakt den metadata gridex_archive_customer_v1 skickar (schema.sql, 'customer-archive:').
const archive = (db: PGlite, contract: string, at: string) => record(db, contract, 'cancelled', at, {
  ends_at: at.slice(0, 10), termination_notice_date: at, termination_reason: 'other', rejected_reason: 'Kunden arkiverades',
}, `customer-archive:${customer}:${contract}`)
const row = async (db: PGlite, id: string) => (await db.query<Row>(`select status, termination_notice_date::text notice,
  termination_notice_received_at received from public.customer_contracts where id=$1`, [id])).rows[0]
const iso = (value: unknown) => (value === null ? null : new Date(value as string).toISOString())

describe('migreringen 20261221500100', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await fresh()
    await db.exec(forward)
    await db.exec(`select set_config('request.jwt.claim.role', 'service_role', false)`)
  }, 60_000)
  afterAll(async () => { await db.close() })
  beforeEach(async () => {
    await db.exec(`truncate public.customer_contracts, public.customer_contract_events, public.domain_events,
      public.event_outbox, gridex_contract_notice_receipts.receipts`)
  })

  it('kroppen är schema.sql plus exakt en rad i kundens uppsägningsgren', async () => {
    const start = forward.indexOf('CREATE OR REPLACE FUNCTION ' + COMMAND)
    const body = forward.slice(start, forward.indexOf('\n$$;\n', start) + 5)
    expect(body.split(NEW_LINE)).toHaveLength(2)
    // schema.sql är fångad efter denna migrering och har alltså raden.
    expect(body.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION')).toBe(capturedCommand())
    expect(body.indexOf(NEW_LINE)).toBeGreaterThan(body.indexOf("elsif p_event_type = 'termination_notice_received' then"))
    // Utan raden är kroppen exakt den pinnade förtillståndskroppen (prod och staging e7b09b11).
    const before = new PGlite()
    try {
      await before.exec(harness)
      await before.exec(body.replace(NEW_LINE, ''))
      expect(await prosrc(before)).toBe('e7b09b1162ba4ba1b979548d28852c8bf9007ffc38e02c1ef0994cd5741e081f')
    } finally { await before.close() }
    expect(await prosrc(db)).toBe('1a42e0215371a262867e75f08134712a97e9e0f9f8f9e1f2d998194fbe35cadb')
  })

  it('stoppar på ett drivet kommando', async () => {
    const other = new PGlite()
    try {
      await other.exec(harness)
      await other.exec(capturedCommand().replace("'note'\n     ) then", "'note', 'drifted'\n     ) then"))
      await expect(other.exec(forward)).rejects.toThrow(/termination_notice_received_at_prerequisite_changed/)
    } finally { await other.close() }
  })

  it('kundens uppsägning sätter kolumnen till händelsens tidpunkt, första vinner', async () => {
    const c = uid(21)
    await addContract(db, c)
    await record(db, c, 'termination_notice_received', '2027-03-05T09:15:00Z')
    expect(iso((await row(db, c)).received)).toBe('2027-03-05T09:15:00.000Z')
    await record(db, c, 'termination_notice_received', '2027-03-07T10:00:00Z',
      { override: 'true', override_reason: 'Fel dag registrerad' }, 'override')
    expect(await row(db, c)).toMatchObject({ notice: '2027-03-07' })
    expect(iso((await row(db, c)).received)).toBe('2027-03-05T09:15:00.000Z')
  })

  it('en direkt skrivning av kolumnen utanför kommandot stoppas, både insert och update', async () => {
    const c = uid(24)
    await addContract(db, c)
    await expect(db.query(`update public.customer_contracts set termination_notice_received_at = now() where id = $1`, [c]))
      .rejects.toThrow(/termination_notice_received_at_command_only/)
    await record(db, c, 'termination_notice_received', '2027-03-05T09:15:00Z')
    await expect(db.query(`update public.customer_contracts set termination_notice_received_at = null where id = $1`, [c]))
      .rejects.toThrow(/termination_notice_received_at_command_only/)
    await expect(db.query(`update public.customer_contracts set termination_notice_received_at = now() - interval '1 day' where id = $1`, [c]))
      .rejects.toThrow(/termination_notice_received_at_command_only/)
    expect(iso((await row(db, c)).received)).toBe('2027-03-05T09:15:00.000Z')
    const d = uid(25)
    await expect(db.query(`insert into public.customer_contracts (id, company_id, customer_id, status, termination_notice_received_at)
      values ($1, $2, $3, 'active', now())`, [d, companyA, customer])).rejects.toThrow(/termination_notice_received_at_command_only/)
  })

  it('arkivering ensam sätter inte kolumnen men sätter uppsägningsdagen', async () => {
    const c = uid(22)
    await addContract(db, c)
    await archive(db, c, '2027-03-10T08:00:00Z')
    expect(await row(db, c)).toEqual({ status: 'cancelled', notice: '2027-03-10', received: null })
  })

  it('arkivering efter kundens uppsägning behåller beviset och uppsägningsdagen', async () => {
    const c = uid(23)
    await addContract(db, c)
    await record(db, c, 'termination_notice_received', '2027-03-05T09:15:00Z')
    await archive(db, c, '2027-03-20T08:00:00Z')
    const after = await row(db, c)
    expect(after).toMatchObject({ status: 'cancelled', notice: '2027-03-05' })
    expect(iso(after.received)).toBe('2027-03-05T09:15:00.000Z')
  })

  it('avslut och leverantörens avslut sätter inte kolumnen', async () => {
    const c = uid(24)
    await addContract(db, c)
    await record(db, c, 'terminated', '2027-03-11T08:00:00Z', { termination_notice_date: '2027-03-11T08:00:00Z', termination_reason: 'move_out' })
    expect((await row(db, c)).received).toBeNull()
  })
})

describe('backfill i 20261221500100', () => {
  it('fyller tidigaste uppsägningen per avtal, bara där kolumnen är NULL och inom samma bolag och kund', async () => {
    const db = await fresh()
    try {
      // Kolumnen finns redan (t.ex. omkörning); befintligt värde får inte skrivas över.
      await db.exec('alter table public.customer_contracts add column termination_notice_received_at timestamptz')
      const [two, kept, archivedOnly, foreign, tombstoned, none] = [31, 32, 33, 34, 35, 36].map(uid)
      for (const id of [two, kept, archivedOnly, tombstoned, none]) await addContract(db, id, companyA, 'cancelled')
      await addContract(db, foreign, companyB, 'cancelled')
      await db.query(`update public.customer_contracts set termination_notice_received_at='2027-01-01T00:00:00Z' where id=$1`, [kept])
      await db.query(`insert into gridex_ediel_retention.record_tombstones values ('customer_contract_record',$1)`, [tombstoned])
      const event = (contract: string, type: string, at: string, companyId = companyA, customerId = customer) =>
        db.query(`insert into public.customer_contract_events(company_id,customer_contract_id,customer_id,event_type,happened_at)
          values ($1,$2,$3,$4,$5)`, [companyId, contract, customerId, type, at])
      await event(two, 'termination_notice_received', '2027-03-09T10:00:00Z')
      await event(two, 'termination_notice_received', '2027-03-04T07:30:00Z')
      await event(two, 'cancelled', '2027-03-01T00:00:00Z')
      await event(kept, 'termination_notice_received', '2027-03-04T07:30:00Z')
      await event(archivedOnly, 'cancelled', '2027-03-04T07:30:00Z')
      await event(tombstoned, 'termination_notice_received', '2027-03-04T07:30:00Z')
      // Händelse som pekar på ett annat bolags avtal eller en annan kund fyller inget.
      await event(foreign, 'termination_notice_received', '2027-03-04T07:30:00Z', companyA)
      await event(none, 'termination_notice_received', '2027-03-04T07:30:00Z', companyA, uid(99))
      await db.exec(forward)
      const received = async (id: string) => iso((await row(db, id)).received)
      expect(await received(two)).toBe('2027-03-04T07:30:00.000Z')
      expect(await received(kept)).toBe('2027-01-01T00:00:00.000Z')
      expect(await received(archivedOnly)).toBeNull()
      expect(await received(tombstoned)).toBeNull()
      expect(await received(foreign)).toBeNull()
      expect(await received(none)).toBeNull()
      // Omkörning är idempotent.
      await db.exec(forward)
      expect(await received(two)).toBe('2027-03-04T07:30:00.000Z')
    } finally { await db.close() }
  }, 60_000)
})

// --- Måtten: PostgREST-lika filter på tenantSelect-attrappen ---
const period = { from: '2027-03-01', to: '2027-03-31', start: '2027-02-28T23:00:00.000Z', end: '2027-03-31T22:00:00.000Z' }
let tables: Record<string, Row[]> = {}
const orFilters: string[] = []
function mockQuery(companyId: string, table: string) {
  let rows = (tables[table] ?? []).filter((r) => r.company_id === companyId)
  const nullish = (v: unknown) => v === null || v === undefined
  const cmp = (cell: unknown, op: string, value: string) => {
    if (op === 'not.is') { expect(value).toBe('null'); return !nullish(cell) }
    if (nullish(cell)) return false
    if (op === 'neq') return String(cell) !== value
    const [a, b] = /T/.test(value) ? [Date.parse(String(cell)), Date.parse(value)] : [String(cell), value]
    return op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'lt' ? a < b : a > b
  }
  const q = {
    order: () => q, limit: () => q,
    eq(k: string, v: unknown) { rows = rows.filter((r) => r[k] === v); return q },
    neq(k: string, v: unknown) { rows = rows.filter((r) => !nullish(r[k]) && r[k] !== v); return q },
    is(k: string, v: null) { expect(v).toBeNull(); rows = rows.filter((r) => nullish(r[k])); return q },
    in(k: string, vs: unknown[]) { rows = rows.filter((r) => vs.includes(r[k])); return q },
    gt(k: string, v: string) { rows = rows.filter((r) => cmp(r[k], 'gt', v)); return q },
    gte(k: string, v: string) { rows = rows.filter((r) => cmp(r[k], 'gte', v)); return q },
    lt(k: string, v: string) { rows = rows.filter((r) => cmp(r[k], 'lt', v)); return q },
    lte(k: string, v: string) { rows = rows.filter((r) => cmp(r[k], 'lte', v)); return q },
    or(condition: string) {
      if (table !== 'customer_contracts') return q
      orFilters.push(condition)
      const groups = [...condition.matchAll(/and\(([^()]*)\)/g)].map(([, body]) => body.split(',').map((part) => {
        const [, column, op, value] = /^([a-z_]+)\.(gte|lte|lt|gt|neq|not\.is)\.(.+)$/.exec(part) ?? []
        expect(column, part).toBeTruthy()
        return { column, op, value }
      }))
      expect(groups.map((g) => `and(${g.map((c) => `${c.column}.${c.op}.${c.value}`).join(',')})`).join(',')).toBe(condition)
      rows = rows.filter((r) => groups.some((g) => g.every(({ column, op, value }) => cmp(r[column], op, value))))
      return q
    },
    then(resolve: (result: unknown) => void) { resolve({ data: rows.slice(0, 2), count: rows.length, error: null }) },
  }
  return q
}

const terminations = 'Uppsägningar (alla typer)'
const rejectedOrCancelled = 'Avvisade och avbrutna avtal'
const contract = (id: string, fields: Row = {}): Row => ({
  company_id: 'A', id, customer_id: 'k-' + id, status: 'active', signed_at: '2026-06-01T10:00:00Z',
  termination_notice_date: null, withdrawal_requested_at: null, termination_notice_received_at: null, ...fields,
})

describe('måtten för arkiverade avtal', () => {
  beforeEach(() => {
    tables = {}
    orFilters.length = 0
    select.mockReset().mockImplementation(mockQuery)
  })

  it('arkiverat efter kundens uppsägning räknas bara som uppsägning, utan uppsägning bara som avvisat', async () => {
    tables.customer_contracts = [
      // Kunden sa upp 2027-03-05, kunden arkiverades 2027-03-20.
      contract('upp', { status: 'cancelled', termination_notice_date: '2027-03-05', termination_notice_received_at: '2027-03-05T08:15:00Z',
        termination_reason: 'other', rejected_reason: 'Kunden arkiverades' }),
      // Arkiverad utan föregående uppsägning.
      contract('ark', { status: 'cancelled', termination_notice_date: '2027-03-20', termination_reason: 'other', rejected_reason: 'Kunden arkiverades' }),
    ]
    expect(await readActivityMetrics('A', period)).toMatchObject({ [terminations]: 1, [rejectedOrCancelled]: 1 })
    tables.customer_contracts = [tables.customer_contracts[0]]
    expect(await readActivityMetrics('A', period)).toMatchObject({ [terminations]: 1, [rejectedOrCancelled]: 0 })
    tables.customer_contracts = [contract('ark', { status: 'cancelled', termination_notice_date: '2027-03-20' })]
    expect(await readActivityMetrics('A', period)).toMatchObject({ [terminations]: 0, [rejectedOrCancelled]: 1 })
  })

  it('dagen är fortfarande uppsägningsdagen, inte tidpunkten för uppsägningen eller arkiveringen', async () => {
    tables.customer_contracts = [
      // Uppsägning före perioden, arkiverad i perioden: inte i någon av måtten.
      contract('fore', { status: 'cancelled', termination_notice_date: '2027-02-27', termination_notice_received_at: '2027-02-27T09:00:00Z' }),
      // Uppsägning sista dagen i perioden (svensk tid) räknas.
      contract('sist', { status: 'cancelled', termination_notice_date: '2027-03-31', termination_notice_received_at: '2027-03-31T21:30:00Z' }),
      contract('efter', { status: 'cancelled', termination_notice_date: '2027-04-01', termination_notice_received_at: '2027-04-01T06:00:00Z' }),
    ]
    expect(await readActivityMetrics('A', period)).toMatchObject({ [terminations]: 1, [rejectedOrCancelled]: 0 })
  })

  it('måtten överlappar aldrig och läser bara det egna bolaget', async () => {
    const cases: Row[] = []
    let n = 0
    for (const status of ['active', 'terminated', 'cancelled'])
      for (const withdrawal of [null, '2027-03-08T10:00:00Z'])
        for (const received of [null, '2027-03-08T09:00:00Z'])
          cases.push(contract(`c${n++}`, { status, withdrawal_requested_at: withdrawal, termination_notice_received_at: received, termination_notice_date: '2027-03-08' }))
    tables.customer_contracts = [...cases, { ...contract('b', { status: 'cancelled', termination_notice_date: '2027-03-08', termination_notice_received_at: '2027-03-08T09:00:00Z' }), company_id: 'B' }]
    const result = await readActivityMetrics('A', period)
    // Varje fall hamnar i exakt ett mått; bara cancelled utan ånger och utan kundens uppsägning är avvisat.
    expect(result[terminations]).toBe(cases.length - 1)
    expect(result[rejectedOrCancelled]).toBe(1)
    expect(select.mock.calls.every(([id]) => id === 'A')).toBe(true)
    expect(orFilters).toContain([
      'and(termination_notice_date.gte.2027-03-01,termination_notice_date.lte.2027-03-31,status.neq.cancelled)',
      'and(termination_notice_date.gte.2027-03-01,termination_notice_date.lte.2027-03-31,withdrawal_requested_at.not.is.null)',
      'and(termination_notice_date.gte.2027-03-01,termination_notice_date.lte.2027-03-31,termination_notice_received_at.not.is.null)',
      'and(withdrawal_requested_at.gte.2027-02-28T23:00:00.000Z,withdrawal_requested_at.lt.2027-03-31T22:00:00.000Z)',
    ].join(','))
  })
})
