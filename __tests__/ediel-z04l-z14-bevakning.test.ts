// ediel-rule: Z04L-FRIST
// ediel-defect: C1-Z04-BEVAKNING
// ediel-defect: G-Z04L-24H
// ediel-defect: C1-HELGDAG
// r4456: 0.3 (ett sent svar öppnar ett avgjort ärende även efter ett byte av aktiv utgåva)
// Z04L-bevakningen räknar fristen via regelregistret (Z04L-FRIST) från
// leveranstiden för Z03L, och Z14-påminnelsen är intern och stängs när Z14
// kommer. Kör den riktiga övervakaren och de riktiga SQL-funktionerna i PGlite;
// bara Supabase-transporten är ersatt.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as PGlite | null, lage: null as null | 'logg' | 'aktiv' | 'manuell', edition: null as string | null, timeline: null as object | null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => query(table) } }))
// The rule file sets both Z04L periods to 'aktiv'. To prove the watch obeys
// the mode, a test may override only the returned period's mode.
vi.mock('@/lib/ediel/rules/registry', async (original) => {
  const real = await original<typeof import('@/lib/ediel/rules/registry')>()
  return { ...real, evaluateRule: (...args: Parameters<typeof real.evaluateRule>) => {
    const result = real.evaluateRule(...args)
    return port.lage ? { ...result, period: { ...result.period, lage: port.lage } } : result
  } }
})
// En ny version av koden med en annan aktiv utgåva, som också kan räkna fristerna annorlunda.
vi.mock('@/lib/ediel/rulebook/r443', async (original) => {
  const real = await original<typeof import('@/lib/ediel/rulebook/r443')>()
  return { ...real, switchTimeline: (...args: Parameters<typeof real.switchTimeline>) => ({ ...real.switchTimeline(...args), ...port.timeline }) }
})
vi.spyOn(console, 'warn').mockImplementation(() => undefined)

import { evaluateRule } from '@/lib/ediel/rules/registry'
import { closeZ14ReminderOnArrival, createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'
import { watchZ03lDeadlines } from '@/lib/ediel/operations/z03lDeadlineWatch'

const db = () => { if (!port.db) throw Error('PGlite not initialized'); return port.db }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2)

async function rpc(name: string, args: Row) {
  const keys = Object.keys(args)
  if (!/^[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  if (port.edition && name === 'gridex_ediel_rule_review_record_v1') args = { ...args, p_review: { ...args.p_review as Row, ruleEdition: port.edition } }
  await db().exec('SAVEPOINT port_rpc;SET ROLE service_role')
  try {
    const call = `public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')})`
    const values = keys.map((key) => args[key])
    // Set-returning functions come back as JSON rows, as PostgREST returns them.
    if (['gridex_z04l_watch_candidates_v1', 'gridex_z03l_deadline_candidates_v1'].includes(name)) {
      return { data: JSON.parse(JSON.stringify((await db().query<Row>(`SELECT * FROM ${call}`, values)).rows)) as Row[], error: null }
    }
    const result = await db().query<{ result: unknown }>(`SELECT ${call} result`, values)
    return { data: result.rows[0].result, error: null }
  } catch (error) {
    await db().exec('ROLLBACK TO SAVEPOINT port_rpc')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  } finally { await db().exec('RESET ROLE;RELEASE SAVEPOINT port_rpc') }
}

// Finite parameterized read port. It preserves every caller filter and cannot write.
function query(table: string) {
  if (!['outbound_requests', 'supplier_switch_requests'].includes(table)) throw Error(`Unexpected table ${table}`)
  const column = (value: string) => { if (!/^[a-z_]+$/.test(value)) throw Error(`Unexpected column ${value}`); return value }
  const values: unknown[] = [], where: string[] = []
  let selection = '*', ordering = '', maximum = 1000
  const p = (value: unknown) => { values.push(value); return `$${values.length}` }
  const q = {
    select(columns = '*') { selection = columns.split(',').map((c) => column(c.trim())).join(','); return q },
    eq(c: string, v: unknown) { where.push(`${column(c)}=${p(v)}`); return q },
    in(c: string, list: unknown[]) { where.push(list.length ? `${column(c)} IN (${list.map(p).join(',')})` : 'false'); return q },
    not(c: string, op: string, v: unknown) { if (op !== 'is' || v !== null) throw Error('Unexpected NOT'); where.push(`${column(c)} IS NOT NULL`); return q },
    is(c: string, v: unknown) { if (v !== null) throw Error('Unexpected IS'); where.push(`${column(c)} IS NULL`); return q },
    lt(c: string, v: unknown) { where.push(`${column(c)}<${p(v)}`); return q },
    gte(c: string, v: unknown) { where.push(`${column(c)}>=${p(v)}`); return q },
    order(c: string, o?: { ascending?: boolean }) { ordering = ` ORDER BY ${column(c)} ${o?.ascending === false ? 'DESC' : 'ASC'}`; return q },
    limit(n: number) { maximum = n; return q },
    async then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
      const sql = `SELECT ${selection} FROM ${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${ordering} LIMIT ${Math.floor(maximum)}`
      // PostgREST returns JSON: timestamps arrive as strings, never Date objects.
      return resolve({ data: JSON.parse(JSON.stringify((await db().query<Row>(sql, values)).rows)) as Row[], error: null })
    },
  }
  return q
}

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
    CREATE TABLE outbound_requests(id uuid PRIMARY KEY,company_id uuid,customer_id uuid,site_id uuid,metering_point_id uuid,grid_owner_id uuid,
      request_type text,message_family text,message_code text,source_type text,source_id uuid,sent_at timestamptz,acknowledged_at timestamptz,
      status text,external_reference text,updated_at timestamptz DEFAULT now(),failure_reason text);
    CREATE TABLE supplier_switch_requests(id uuid PRIMARY KEY,company_id uuid NOT NULL,status text);
    CREATE TABLE customer_operation_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid NOT NULL,customer_id uuid,site_id uuid,
      metering_point_id uuid,task_type text,status text,priority text,title text,description text,due_at timestamptz,resolved_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}',created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE TABLE ediel_messages(id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_family text,message_code text,
      outbound_request_id uuid,related_message_id uuid,transaction_reference text,sender_ediel_id text,receiver_ediel_id text,ack_outcome text,
      message_sent_at timestamptz,message_received_at timestamptz,raw_payload text,switch_request_id uuid);
    ALTER TABLE outbound_requests ADD COLUMN receiver_ediel_id text;
    CREATE TABLE companies(id uuid PRIMARY KEY);INSERT INTO companies VALUES('${companyA}'),('${companyB}');
    CREATE TABLE metering_points(id uuid PRIMARY KEY,company_id uuid,UNIQUE(company_id,id));
    CREATE TABLE platform_table_classification(table_name text PRIMARY KEY,kind text,rationale text,null_company_meaning text,classified_by text);
    CREATE FUNCTION gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    GRANT SELECT,INSERT,UPDATE ON outbound_requests,supplier_switch_requests,customer_operation_tasks,ediel_messages TO service_role;`)
  await db().exec(migration('20261123204700_register_atomic_ediel_overdue_task.sql'))
  await db().exec(migration('20261208600000_ediel_z04l_registry_deadline_and_z14_internal_reminder.sql'))
  await db().exec(migration('20261219000100_ediel_z04l_estimated_watch.sql'))
  await db().exec(migration('20261223200100_ediel_rule_reviews.sql'))
  await db().exec(migration('20261223200200_ediel_z03l_reception_deadlines.sql'))
  await db().exec(migration('20261226900000_ediel_rule_review_edition_kept.sql'))
  await db().exec(migration('20270120540300_ediel_rule_review_by_edition.sql'))
  await db().exec(migration('20270120655101_z03l_corrected_switch_withdrawn.sql'))
}, 30_000)
beforeEach(async () => { port.lage = null; port.edition = null; port.timeline = null; await db().exec('BEGIN') })
afterEach(async () => { await db().exec('ROLLBACK;RESET ROLE') })
afterAll(async () => { await port.db?.close(); port.db = null })

let serial = 100
async function z03(input: { sentAt: string | null; requestType?: string; status?: string; companyId?: string; switchStatus?: string; acknowledgedAt?: string }) {
  const id = uid(serial++), switchId = uid(serial++), companyId = input.companyId ?? companyA
  await db().query('INSERT INTO supplier_switch_requests VALUES($1,$2,$3)', [switchId, companyId, input.switchStatus ?? 'submitted'])
  await db().query(`INSERT INTO outbound_requests(id,company_id,customer_id,request_type,message_family,message_code,source_type,source_id,sent_at,acknowledged_at,status)
    VALUES($1,$2,$3,$4,'PRODAT','Z03','supplier_switch_request',$5,$6,$7,$8)`,
  [id, companyId, uid(serial++), input.requestType ?? 'supplier_switch', switchId, input.sentAt, input.acknowledgedAt ?? input.sentAt, input.status ?? 'application_accepted'])
  return id
}
async function z13(acknowledgedAt: string, companyId = companyA) {
  const id = uid(serial++)
  await db().query(`INSERT INTO outbound_requests(id,company_id,customer_id,request_type,message_family,message_code,sent_at,acknowledged_at,status)
    VALUES($1,$2,$3,'metering_access_request','PRODAT','Z13',$4,$4,'application_accepted')`, [id, companyId, uid(serial++), acknowledgedAt])
  return id
}
const tasks = async (type: string) => (await db().query<Row>('SELECT * FROM customer_operation_tasks WHERE task_type=$1 ORDER BY created_at', [type])).rows
const request = async (id: string) => (await db().query<Row>('SELECT * FROM outbound_requests WHERE id=$1', [id])).rows[0]
const iso = (value: unknown) => new Date(value as string).toISOString()
const fristTill = (sentAt: string, variant = 'Z03L') =>
  evaluateRule('Z04L-FRIST', { utlosandeVariant: variant, z03lStatus: 'aktiv', z04lMottagenAt: null, kontrolleradAt: null }, sentAt).utfall

describe('Z04L-FRIST i registret: tidsresan 2026-12-28 till 2027-01-04', () => {
  // Stockholm är UTC+1 i december och januari. 10:00 lokal tid = 09:00Z.
  it.each([
    ['2026-12-28T09:00:00Z', '2027-01-04T22:59:59.999Z'],
    ['2026-12-29T09:00:00Z', '2027-01-04T22:59:59.999Z'],
    ['2026-12-30T09:00:00Z', '2027-01-04T22:59:59.999Z'],
    ['2026-12-31T09:00:00Z', '2027-01-01T09:00:00.000Z'],
    ['2027-01-04T09:00:00Z', '2027-01-05T09:00:00.000Z'],
  ])('Z03L skickad %s har frist %s', (sentAt, due) => {
    expect(fristTill(sentAt)).toEqual({ status: 'pending', detalj: { fristTill: due } })
  })
  it.each(['Z03LK', 'Z03C'])('%s bevakas inte', (variant) => {
    expect(fristTill('2026-12-28T09:00:00Z', variant)).toEqual({ status: 'not_applicable' })
  })
})

describe('Z04L-bevakningen i drift', () => {
  it.each([
    ['2026-12-28T09:00:00Z', '2027-01-04T22:59:59.999Z', '2027-01-04T22:30:00Z', '2027-01-04T23:00:00Z'],
    ['2026-12-29T09:00:00Z', '2027-01-04T22:59:59.999Z', '2027-01-04T22:30:00Z', '2027-01-04T23:00:00Z'],
    ['2026-12-30T09:00:00Z', '2027-01-04T22:59:59.999Z', '2027-01-04T22:30:00Z', '2027-01-04T23:00:00Z'],
    ['2026-12-31T09:00:00Z', '2027-01-01T09:00:00.000Z', '2027-01-01T08:59:00Z', '2027-01-01T09:01:00Z'],
    ['2027-01-04T09:00:00Z', '2027-01-05T09:00:00.000Z', '2027-01-05T08:59:00Z', '2027-01-05T09:01:00Z'],
  ])('Z03L skickad %s larmar först efter fristen %s', async (sentAt, due, before, after) => {
    const id = await z03({ sentAt })
    expect(await createInboundOverdueTasks({ checkedAt: before })).toMatchObject({ z04Overdue: 0, unavailable: [], failedWrites: 0 })
    expect(await tasks('ediel_z04_overdue')).toEqual([])
    expect(await createInboundOverdueTasks({ checkedAt: after })).toMatchObject({ z04Overdue: 1, unavailable: [], failedWrites: 0 })
    const [task] = await tasks('ediel_z04_overdue')
    const estimated = sentAt >= '2026-12-31'
    expect(task).toMatchObject({ company_id: companyA, status: 'open',
      title: estimated ? 'Z04L saknas efter uppskattad frist' : 'Z04L saknas efter fristen' })
    if (estimated) {
      expect(task.description).toContain('Z03L skickades')
      expect(task.description).toContain('uppskattad frist')
      expect(task.description).not.toContain('levererad')
      expect(task.metadata).toMatchObject({ estimated: true, anchorSource: 'outbound_requests.sent_at' })
    } else {
      expect(task.metadata).not.toHaveProperty('estimated')
    }
    expect(iso(task.due_at)).toBe(due)
    expect(task.metadata).toMatchObject({ sourceId: id, ruleId: 'Z04L-FRIST', anchor: 'Z03L_LEVERANSTID', lage: 'aktiv' })
    expect((task.metadata as Row).editionHash).toMatch(/^[0-9a-f]{64}$/)
    expect(iso((task.metadata as Row).anchorAt)).toBe(iso(sentAt))
    // Idempotent: en andra körning skapar ingen ny uppgift.
    expect(await createInboundOverdueTasks({ checkedAt: after })).toMatchObject({ z04Overdue: 0 })
    expect(await tasks('ediel_z04_overdue')).toHaveLength(1)
  })

  it('räknar från leveranstiden, inte 24 timmar från APERAK (det gamla felet)', async () => {
    await z03({ sentAt: '2026-12-28T09:00:00Z', acknowledgedAt: '2026-12-28T09:10:00Z' })
    expect(await createInboundOverdueTasks({ checkedAt: '2026-12-30T12:00:00Z' })).toMatchObject({ z04Overdue: 0, failedWrites: 0 })
    expect(await tasks('ediel_z04_overdue')).toEqual([])
  })

  it.each([
    ['Z03LK (move_in)', { requestType: 'move_in' }],
    ['Z03LK (customer_and_supplier_change)', { requestType: 'customer_and_supplier_change' }],
    ['Z03C', { requestType: 'supplier_switch_cancellation' }],
    ['avvisad Z03L', { status: 'application_rejected' }],
    ['återtagen Z03L', { switchStatus: 'cancellation_sent' }],
    ['återtagen Z03L före start', { switchStatus: 'cancelled_before_start' }],
  ])('%s bevakas inte', async (_name, variant) => {
    const id = await z03({ sentAt: '2026-12-28T09:00:00Z', ...variant })
    const before = await request(id)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-02-01T12:00:00Z' })).toMatchObject({ z04Overdue: 0, failedWrites: 0 })
    expect(await tasks('ediel_z04_overdue')).toEqual([])
    expect(await request(id)).toEqual(before)
  })

  it('databasen avvisar en frist före ankaret, en frist som inte har passerat och fel regel', async () => {
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    const call = (dueAt: string, checkedAt: string, ruleId = 'Z04L-FRIST') => rpc('gridex_record_z04l_overdue_task_v1', {
      p_company_id: companyA, p_request_id: id, p_checked_at: checkedAt, p_due_at: dueAt, p_rule_id: ruleId,
      p_edition_hash: 'a'.repeat(64), p_period_from: '2026-12-31', p_period_mode: 'logg' })
    expect(await call('2026-12-31T08:00:00Z', '2027-01-02T00:00:00Z')).toEqual({ data: 'skipped', error: null })
    expect(await call('2027-01-01T09:00:00Z', '2027-01-01T08:00:00Z')).toEqual({ data: 'skipped', error: null })
    expect((await call('2027-01-01T09:00:00Z', '2027-01-02T00:00:00Z', 'ACK-FRIST-30MIN')).error).toMatchObject({ message: 'z04l_overdue_invalid_input' })
    expect(await tasks('ediel_z04_overdue')).toEqual([])
  })

  it('är tenant-isolerad: ett annat bolag kan inte skapa eller se bolagets uppgift', async () => {
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    const foreign = await rpc('gridex_record_z04l_overdue_task_v1', {
      p_company_id: companyB, p_request_id: id, p_checked_at: '2027-01-02T00:00:00Z', p_due_at: '2027-01-01T09:00:00Z',
      p_rule_id: 'Z04L-FRIST', p_edition_hash: 'a'.repeat(64), p_period_from: '2026-12-31', p_period_mode: 'logg' })
    expect(foreign).toEqual({ data: 'skipped', error: null })
    expect(await tasks('ediel_z04_overdue')).toEqual([])
    // En annullering i ett annat bolag påverkar inte bolagets Z03L.
    const switchId = (await request(id)).source_id
    await db().query('UPDATE supplier_switch_requests SET company_id=$1, status=$2 WHERE id=$3', [companyB, 'cancelled', switchId])
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-02T00:00:00Z' })).toMatchObject({ z04Overdue: 1 })
    expect((await tasks('ediel_z04_overdue')).map((task) => task.company_id)).toEqual([companyA])
  })

  it('läge aktiv: uppgift och utskicket sätts till waiting_attention', async () => {
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 1 })
    expect(await request(id)).toMatchObject({ status: 'waiting_attention', failure_reason: 'Z04L saknas efter uppskattad frist' })
    expect((await tasks('ediel_z04_overdue'))[0].metadata).toMatchObject({ lage: 'aktiv' })
  })

  it('läge manuell: hög prioritet, utskicket rörs inte och raden läses inte igen', async () => {
    port.lage = 'manuell'
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    const before = await request(id)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 1, failedWrites: 0 })
    expect(await request(id)).toEqual(before)
    expect((await tasks('ediel_z04_overdue'))[0]).toMatchObject({ status: 'open', priority: 'high', title: 'Z04L saknas efter uppskattad frist', metadata: { sourceId: id, lage: 'manuell' } })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-02T09:01:00Z' })).toMatchObject({ z04Overdue: 0 })
    expect(await tasks('ediel_z04_overdue')).toHaveLength(1)
  })

  it('läge logg: en egen loggad uppgift som lyfts när perioden blir aktiv', async () => {
    port.lage = 'logg'
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    const before = await request(id)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 1, failedWrites: 0 })
    expect(await request(id)).toEqual(before)
    expect(await tasks('ediel_z04_overdue')).toEqual([expect.objectContaining({ status: 'open', priority: 'low', title: 'Z04L-bevakning (logg, uppskattad frist)',
      metadata: expect.objectContaining({ sourceId: id, lage: 'logg' }) })])
    // I logg läses raden igen men ger ingen ny uppgift och rör inte utskicket.
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T10:00:00Z' })).toMatchObject({ z04Overdue: 0, failedWrites: 0 })
    expect(await request(id)).toEqual(before)
    expect(await tasks('ediel_z04_overdue')).toHaveLength(1)
    // Perioden blir aktiv: utskicket sätts till waiting_attention och uppgiften lyfts.
    await db().query(`UPDATE customer_operation_tasks SET description='Tidigare logg',
      metadata=metadata-'estimated'-'anchorSource' WHERE metadata->>'sourceId'=$1`, [id])
    port.lage = null
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T11:00:00Z' })).toMatchObject({ z04Overdue: 0, failedWrites: 0 })
    expect(await request(id)).toMatchObject({ status: 'waiting_attention', failure_reason: 'Z04L saknas efter uppskattad frist' })
    expect(await tasks('ediel_z04_overdue')).toEqual([expect.objectContaining({ status: 'open', priority: 'high', title: 'Z04L saknas efter uppskattad frist',
      description: expect.stringContaining('uppskattad frist'),
      metadata: expect.objectContaining({ sourceId: id, lage: 'aktiv', raisedFrom: 'logg', estimated: true, anchorSource: 'outbound_requests.sent_at' }) })])
  })

  it('svälter inte: fler återtagna Z03L än sidstorleken plus en förfallen rad', async () => {
    for (let i = 0; i < 7; i++) await z03({ sentAt: '2026-12-31T08:00:00Z', switchStatus: 'cancelled' })
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z', limit: 3 })).toMatchObject({ z04Overdue: 1, unavailable: [], failedWrites: 0 })
    expect((await tasks('ediel_z04_overdue')).map((task) => (task.metadata as Row).sourceId)).toEqual([id])
  })

  it('årsskiftet: 100 Z03L från 12-30 hindrar inte larmet för Z03L från 12-31 i tid', async () => {
    for (let i = 0; i < 100; i++) await z03({ sentAt: '2026-12-30T09:00:00Z' })
    const id = await z03({ sentAt: '2026-12-31T09:00:00Z' })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 1, unavailable: [], failedWrites: 0 })
    expect((await tasks('ediel_z04_overdue')).map((task) => (task.metadata as Row).sourceId)).toEqual([id])
    expect(iso((await tasks('ediel_z04_overdue'))[0].due_at)).toBe('2027-01-01T09:00:00.000Z')
  })

  it('bläddrar igenom alla sidor när många rader är förfallna', async () => {
    for (let i = 0; i < 7; i++) await z03({ sentAt: '2026-12-31T09:00:00Z' })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z', limit: 3 })).toMatchObject({ z04Overdue: 7 })
  })

  it('en Z03L utan leveranstid räknas som misslyckad och får en manuell uppgift', async () => {
    const id = await z03({ sentAt: null, acknowledgedAt: '2026-12-31T09:00:00Z' })
    const before = await request(id)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 0, z04Failed: 1, failedWrites: 0 })
    expect(await tasks('ediel_z04l_anchor_missing')).toEqual([expect.objectContaining({ company_id: companyA, status: 'open', metadata: expect.objectContaining({ sourceId: id, reason: 'anchor_missing' }) })])
    expect(await request(id)).toEqual(before)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-02T09:01:00Z' })).toMatchObject({ z04Failed: 0 })
    expect(await tasks('ediel_z04l_anchor_missing')).toHaveLength(1)
  })

  it('uppgiften för saknad leveranstid utesluter bara så länge sent_at saknas', async () => {
    const id = await z03({ sentAt: null, acknowledgedAt: '2026-12-31T09:00:00Z' })
    await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })
    expect(await tasks('ediel_z04l_anchor_missing')).toHaveLength(1)
    await db().query('UPDATE outbound_requests SET sent_at=$1 WHERE id=$2', ['2026-12-31T09:00:00Z', id])
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-01T09:01:00Z' })).toMatchObject({ z04Overdue: 1, z04Failed: 0 })
    expect((await tasks('ediel_z04_overdue')).map((task) => (task.metadata as Row).sourceId)).toEqual([id])
  })

  it.each([
    ['Z03LK', { requestType: 'move_in' }],
    ['återtagen Z03L', { switchStatus: 'cancelled' }],
  ])('saknad leveranstid: %s får ingen manuell uppgift', async (_name, variant) => {
    const id = await z03({ sentAt: null, acknowledgedAt: '2026-12-31T09:00:00Z', ...variant })
    expect(await rpc('gridex_record_z04l_anchor_missing_task_v1', { p_company_id: companyA, p_request_id: id, p_checked_at: '2027-01-01T09:01:00Z' }))
      .toEqual({ data: 'skipped', error: null })
    expect(await tasks('ediel_z04l_anchor_missing')).toEqual([])
  })

  it('kandidatfrågan stöds av ett partiellt index för Z03', async () => {
    const index = (await db().query<Row>("SELECT indexdef FROM pg_indexes WHERE indexname='outbound_requests_z04l_watch_idx'")).rows[0]
    expect(String(index?.indexdef)).toMatch(/\(message_code, status, COALESCE\(sent_at, '-infinity'::timestamp with time zone\), id\) WHERE \(message_code = 'Z03'::text\)/)
  })

  it('den gamla fristen i databasen är borttagen', async () => {
    const id = await z03({ sentAt: '2026-12-28T09:00:00Z' })
    for (const monitor of ['z04_overdue', 'z14_overdue']) {
      const result = await rpc('gridex_record_inbound_overdue_task_v1', { p_company_id: companyA, p_request_id: id, p_monitor: monitor, p_checked_at: '2027-02-01T00:00:00Z', p_deadline_minutes: 1440 })
      expect(result.error).toMatchObject({ message: 'inbound_overdue_monitor_retired' })
    }
  })
})

describe('Z14-påminnelsen är intern och stängs när Z14 kommer', () => {
  it('skapar en påminnelse efter 24 timmar och rör aldrig utskicket', async () => {
    const id = await z13('2027-01-10T09:00:00Z')
    const before = await request(id)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-11T08:59:00Z' })).toMatchObject({ z14Overdue: 0, unavailable: [] })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-11T09:01:00Z' })).toMatchObject({ z14Overdue: 1, unavailable: [] })
    expect(await request(id)).toEqual(before)
    expect(before).toMatchObject({ status: 'application_accepted', failure_reason: null })
    const [task] = await tasks('ediel_z14_reminder')
    expect(task).toMatchObject({ company_id: companyA, status: 'open', priority: 'normal', title: 'Påminnelse: Z14 har inte kommit', metadata: { sourceId: id, internal: true, monitor: 'z14_reminder' } })
    expect(await tasks('ediel_z14_overdue')).toEqual([])
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-12T09:00:00Z' })).toMatchObject({ z14Overdue: 0 })
    expect(await tasks('ediel_z14_reminder')).toHaveLength(1)
  })

  it('stängs idempotent och bara inom bolaget när Z14 kommer', async () => {
    const id = await z13('2027-01-10T09:00:00Z')
    const other = await z13('2027-01-10T09:00:00Z', companyB)
    await createInboundOverdueTasks({ checkedAt: '2027-01-11T10:00:00Z' })
    expect(await tasks('ediel_z14_reminder')).toHaveLength(2)
    expect(await closeZ14ReminderOnArrival({ companyId: companyB, requestId: id, closedAt: '2027-01-11T11:00:00Z' })).toBe(0)
    expect((await tasks('ediel_z14_reminder')).every((task) => task.status === 'open')).toBe(true)
    expect(await closeZ14ReminderOnArrival({ companyId: companyA, requestId: id, closedAt: '2027-01-11T11:00:00Z' })).toBe(1)
    expect(await closeZ14ReminderOnArrival({ companyId: companyA, requestId: id, closedAt: '2027-01-11T12:00:00Z' })).toBe(0)
    const byCompany = Object.fromEntries((await tasks('ediel_z14_reminder')).map((task) => [task.company_id as string, task]))
    expect(byCompany[companyA]).toMatchObject({ status: 'done', metadata: { sourceId: id, closedBy: 'z14_received' } })
    expect(iso(byCompany[companyA].resolved_at)).toBe('2027-01-11T11:00:00.000Z')
    expect(byCompany[companyB]).toMatchObject({ status: 'open', metadata: { sourceId: other } })
    // En stängd påminnelse skapas inte igen.
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-12T10:00:00Z' })).toMatchObject({ z14Overdue: 0 })
    expect(await tasks('ediel_z14_reminder')).toHaveLength(2)
  })
})

// r443: T25, J02 (R44.3 rad 26 och 120)
describe('T25, T05 och KQ7 från nätföretagets styrkta mottagning', () => {
  const unb = (stamp: string) => `UNB+UNOC:3+91100:ZZ+21660:ZZ+${stamp}+X'UNZ+0+X'`
  let origin = ''
  async function sentZ03l(sentAt: string, companyId = companyA) {
    const id = await z03({ sentAt, companyId })
    origin = uid(serial++)
    await db().query(`INSERT INTO ediel_messages(id,company_id,environment,direction,message_family,message_code,outbound_request_id,transaction_reference,message_sent_at)
      VALUES($1,$2,'production','outbound','PRODAT','Z03',$3,$4,$5)`, [origin, companyId, id, 'LI-' + id, sentAt])
    return id
  }
  async function inbound(family: string, code: string | null, requestId: string, receivedAt: string, stamp: string | null, extra: Row = {}) {
    const id = uid(serial++)
    const row: Row = { id, company_id: companyA, environment: 'production', direction: 'inbound', message_family: family, message_code: code,
      related_message_id: family === 'PRODAT' ? null : origin, outbound_request_id: family === 'PRODAT' ? requestId : null,
      transaction_reference: family === 'PRODAT' ? 'LI-' + requestId : null, ack_outcome: family === 'PRODAT' ? null : 'positive',
      message_received_at: receivedAt, raw_payload: stamp && unb(stamp), ...extra }
    const keys = Object.keys(row)
    await db().query(`INSERT INTO ediel_messages(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')})`, keys.map(key => row[key]))
    return id
  }
  const reviews = async (requestId: string, companyId = companyA) => Object.fromEntries((await db().query<Row>(
    `SELECT rule_id, status, due_at, due_on::text, outcome, input_refs FROM ediel_rule_reviews WHERE company_id=$1 AND subject_key=$2`,
    [companyId, requestId])).rows.map(row => [row.rule_id, row]))
  const watch = (checkedAt: string) => watchZ03lDeadlines({ checkedAt })

  it('larmet räknas från CONTRL:s uppgivna tid och inte från sändtiden; exakt 24 timmar är i tid', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    // 09:03 svensk tid = 08:03Z.
    const contrl = await inbound('CONTRL', null, id, '2027-01-12T08:04:10.5Z', '270112:0903')
    for (const checkedAt of ['2027-01-13T08:01:00Z', '2027-01-13T08:03:00Z', '2027-01-13T08:03:00.000000Z']) {
      expect(await createInboundOverdueTasks({ checkedAt })).toMatchObject({ z04Overdue: 0, z04Failed: 0, failedWrites: 0 })
    }
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-13T08:03:00.000001Z' })).toMatchObject({ z04Overdue: 1, failedWrites: 0 })
    const [task] = await tasks('ediel_z04_overdue')
    expect(task).toMatchObject({ company_id: companyA, title: 'Z04L saknas efter fristen',
      metadata: { sourceId: id, anchor: 'Z03L_MOTTAGEN', anchorMessageId: contrl } })
    expect(task.metadata).not.toHaveProperty('estimated')
    expect(iso(task.due_at)).toBe('2027-01-13T08:03:00.000Z')
    expect(iso((task.metadata as Row).anchorAt)).toBe('2027-01-12T08:03:00.000Z')
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-13T09:00:00Z' })).toMatchObject({ z04Overdue: 0 })
  })

  it('oläsbar UNB-tid ger kvittensens ankomst som senaste styrkta mottagning, med mikrosekunder', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    await inbound('APERAK', null, id, '2027-01-12T08:09:10.123456Z', null)
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-13T08:09:10.123456Z' })).toMatchObject({ z04Overdue: 0 })
    expect(await createInboundOverdueTasks({ checkedAt: '2027-01-13T08:09:10.123457Z' })).toMatchObject({ z04Overdue: 1 })
  })

  // r4456: 25.18. En rättad Z03 har en egen utskicksrad utan bytet som källa.
  it.each([['cancellation_sent', companyA, true], ['submitted', companyA, false], ['cancellation_sent', companyB, false]])(
    'rättad Z03 för ett byte i läget %s, bolag %s: återtaget %s', async (status, owner, withdrawn) => {
      const id = await sentZ03l('2027-01-12T08:00:00Z')
      await inbound('CONTRL', null, id, '2027-01-12T08:04:00Z', '270112:0903')
      const switchId = uid(serial++)
      await db().query('INSERT INTO supplier_switch_requests VALUES($1,$2,$3)', [switchId, owner, status])
      await db().query("UPDATE outbound_requests SET source_type='manual',source_id=$2 WHERE id=$1", [id, uid(serial++)])
      await db().query('UPDATE ediel_messages SET switch_request_id=$2 WHERE id=$1', [origin, switchId])
      const read = (await db().query<{ value: Row }>('SELECT gridex_z03l_reception_v1($1,$2) value', [companyA, id])).rows[0].value
      expect(read.withdrawn).toBe(withdrawn)
      await watch('2027-01-14T10:00:00Z')
      expect((await reviews(id)).T25?.status === 'late').toBe(!withdrawn)
    })

  it('ett annat bolags kvittens styrker aldrig mottagningen', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    const foreign = await inbound('CONTRL', null, id, '2027-01-12T08:04:00Z', '270112:0903', { company_id: companyB })
    await watch('2027-01-13T10:00:00Z')
    expect((await reviews(id)).T25).toMatchObject({ status: 'watch', outcome: { result: 'reception_not_proven' } })
    const write = await rpc('gridex_record_z04l_overdue_task_v2', { p_company_id: companyA, p_request_id: id, p_checked_at: '2027-01-14T00:00:00Z',
      p_due_at: '2027-01-13T08:03:00Z', p_rule_id: 'Z04L-FRIST', p_edition_hash: 'a'.repeat(64), p_period_from: '2026-12-31', p_period_mode: 'aktiv',
      p_anchor_at: '2027-01-12T08:03:00Z', p_anchor_message_id: foreign })
    expect(write.error).toMatchObject({ message: 'z04l_overdue_anchor_unproven' })
    expect(await reviews(id, companyB)).toEqual({})
  })

  it('T25, T05 och KQ7 prövas var för sig och en omkörning ändrar inget', async () => {
    // Torsdag 14 januari: tredje dagen är söndag 17 januari, som flyttas till måndag 18 januari.
    const id = await sentZ03l('2027-01-14T08:00:00Z')
    const contrl = await inbound('CONTRL', null, id, '2027-01-14T08:03:30Z', '270114:0903')
    expect(await watch('2027-01-14T08:10:00Z')).toEqual({ reviewed: 1, changed: 3, late: 0, failed: 0 })
    expect(await reviews(id)).toMatchObject({
      T25: { status: 'watch', due_at: new Date('2027-01-15T08:03:00Z'), input_refs: { reception: { messageId: contrl, basis: 'receipt_declared' } } },
      T05: { status: 'watch', due_on: '2027-01-18', due_at: new Date('2027-01-18T23:00:00Z'), outcome: { nominalDate: '2027-01-17' } },
      KQ7: { status: 'watch', due_at: new Date('2027-01-14T08:33:00Z') },
    })
    expect(await watch('2027-01-14T08:20:00Z')).toMatchObject({ changed: 0 })
    expect((await db().query('SELECT id FROM ediel_rule_review_events')).rows).toHaveLength(3)
    await inbound('APERAK', null, id, '2027-01-14T08:20:00Z', '270114:0919')
    await watch('2027-01-15T08:03:00.000000Z')
    expect(await reviews(id)).toMatchObject({ T25: { status: 'watch' }, KQ7: { status: 'observed', outcome: { result: 'on_time' } } })
    await watch('2027-01-15T08:03:00.000001Z')
    // T25 är försenad men T05 löper vidare för sig.
    expect(await reviews(id)).toMatchObject({ T25: { status: 'late', outcome: { result: 'missing', final: false } }, T05: { status: 'watch' } })
    const z04l = await inbound('PRODAT', 'Z04', id, '2027-01-18T22:59:59.999999Z', null)
    await watch('2027-01-19T00:00:00Z')
    expect(await reviews(id)).toMatchObject({
      T25: { status: 'late', outcome: { result: 'late', final: true, confirmationMessageId: z04l } },
      T05: { status: 'observed', outcome: { result: 'on_time', final: true, confirmationMessageId: z04l } },
    })
    expect(await watch('2027-01-19T01:00:00Z')).toMatchObject({ reviewed: 0 })
  })

  it('avgjorda T25, T05 och KQ7 rörs inte av ett utgåvebyte, men ett sent svar öppnar dem i sin egen utgåva', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    await inbound('CONTRL', null, id, '2027-01-12T08:03:30Z', '270112:0903')
    await watch('2027-01-13T10:00:00Z')
    // Personen avgör T25 och KQ7. T05 löper vidare, så ärendet prövas även i fortsättningen.
    await db().query(`UPDATE ediel_rule_reviews SET status='resolved', resolved_at=now(), resolved_by=$2, resolution='Klart.' WHERE subject_key=$1 AND rule_id IN ('T25','KQ7')`, [id, uid(9)])
    const saved = async () => (await db().query<Row>(`SELECT rule_id, status, due_at, outcome, resolution, rule_edition FROM ediel_rule_reviews WHERE subject_key=$1 AND rule_id <> 'T05' ORDER BY rule_id`, [id])).rows
    const decided = await saved()
    expect(decided).toMatchObject([{ rule_id: 'KQ7', status: 'resolved', outcome: { result: 'missing' } }, { rule_id: 'T25', status: 'resolved', outcome: { result: 'missing' } }])

    port.edition = 'R44.5.6:d139bf090d2c9c25'
    port.timeline = { T25: '2027-01-14T08:03:00.000Z', KQ7: '2027-01-12T10:03:00.000Z' }
    expect(await watch('2027-01-13T10:30:00Z')).toMatchObject({ reviewed: 1, changed: 0, failed: 0 })
    expect(await saved()).toEqual(decided)

    port.timeline = null
    const aperak = await inbound('APERAK', null, id, '2027-01-13T11:00:00Z', '270113:1159')
    const z04l = await inbound('PRODAT', 'Z04', id, '2027-01-13T12:00:00Z', null)
    expect(await watch('2027-01-13T12:30:00Z')).toMatchObject({ reviewed: 1, changed: 3, failed: 0 })
    expect(await saved()).toMatchObject([
      { rule_id: 'KQ7', status: 'late', outcome: { result: 'late', aperakMessageId: aperak }, resolution: null, rule_edition: decided[0].rule_edition },
      { rule_id: 'T25', status: 'late', outcome: { result: 'late', confirmationMessageId: z04l }, resolution: null, rule_edition: decided[1].rule_edition },
    ])
    expect(String(decided[1].rule_edition)).toMatch(/^R44\.3:/)
  })

  it('Z04L med fel ärendereferens avslutar inte bevakningen', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    await inbound('CONTRL', null, id, '2027-01-12T08:03:30Z', '270112:0903')
    await inbound('PRODAT', 'Z04', id, '2027-01-12T10:00:00Z', null, { transaction_reference: 'LI-annan' })
    await watch('2027-01-13T09:00:00Z')
    expect((await reviews(id)).T25).toMatchObject({ status: 'late', outcome: { result: 'missing' } })
  })

  it('Z04L exakt på 24 timmar är i tid och en mikrosekund senare är för sent', async () => {
    for (const [at, result] of [['2027-01-13T08:03:00.000000Z', 'on_time'], ['2027-01-13T08:03:00.000001Z', 'late']] as const) {
      const id = await sentZ03l('2027-01-12T08:00:00Z')
      await inbound('CONTRL', null, id, '2027-01-12T08:03:30Z', '270112:0903')
      await inbound('PRODAT', 'Z04', id, at, null)
      await watch('2027-01-13T12:00:00Z')
      expect((await reviews(id)).T25.outcome).toMatchObject({ result })
    }
  })

  it('avvisad Z03L har ingen T25, men KQ7 är prövad', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    await inbound('CONTRL', null, id, '2027-01-12T08:03:30Z', '270112:0903')
    await inbound('APERAK', null, id, '2027-01-12T08:50:00Z', '270112:0949', { ack_outcome: 'negative' })
    await watch('2027-01-14T12:00:00Z')
    expect(await reviews(id)).toMatchObject({ T25: { status: 'observed', outcome: { result: 'not_applicable' } },
      T05: { outcome: { result: 'rejected' } }, KQ7: { status: 'late', outcome: { result: 'late' } } })
  })

  it('mottagen 31 december 2026 har T05 men ingen T25', async () => {
    const id = await sentZ03l('2026-12-31T09:00:00Z')
    await inbound('CONTRL', null, id, '2026-12-31T09:02:00Z', '261231:1001')
    await watch('2027-01-02T09:00:00Z')
    expect(await reviews(id)).toMatchObject({ T25: { status: 'observed', outcome: { result: 'not_applicable' } },
      T05: { status: 'watch', due_on: '2027-01-04', outcome: { nominalDate: '2027-01-03' } } })
  })

  it('prövningen skickar inget och ändrar inte utskicket', async () => {
    const id = await sentZ03l('2027-01-12T08:00:00Z')
    await inbound('CONTRL', null, id, '2027-01-12T08:03:30Z', '270112:0903')
    const before = await request(id)
    await watch('2027-01-20T09:00:00Z')
    expect(await request(id)).toEqual(before)
    for (const row of Object.values(await reviews(id) as Record<string, Row>)) expect(row.outcome).toMatchObject({ canSend: false, grantAccess: false })
  })
})
