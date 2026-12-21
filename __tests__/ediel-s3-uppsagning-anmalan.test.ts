// ediel-rule: UPPSAGNING-ANMALAN-FRIST
// ediel-defect: G2-UPPSAGNING-2027
// Elmarknadslagen 12 kap. 12 § (FT-04, Svk37): en uppsägning ska anmälas till
// nätföretaget samma dag. Kör den riktiga avtalshändelsen, regelregistret och
// SQL-funktionerna i PGlite med syntetiska data; bara Supabase-transporten är ersatt.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, eventCreatedAt: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => query(table) } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => { throw Error('tenantDb not expected') } }))

import { addCustomerContractEvent } from '@/lib/customer-contracts/db'
import {
  completeGridTerminationNotice,
  ensureGridTerminationNoticeTask,
  evaluateGridTerminationNotice,
  planGridTerminationNotice,
  watchGridTerminationNotices,
} from '@/lib/customer-contracts/terminationGridNotice'
import { param } from '@/lib/ediel/rules/registry'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), customerA = uid(11), customerB = uid(12), contractA = uid(21), contractB = uid(22)

async function rpc(name: string, args: Row) {
  if (name === 'gridex_record_customer_contract_event_v1') {
    return { data: { event: { id: uid(99), company_id: args.p_company_id, event_type: args.p_event_type, created_at: port.eventCreatedAt } }, error: null }
  }
  const keys = Object.keys(args)
  if (!/^gridex_[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  await db().exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const result = await db().query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) result`, keys.map((key) => args[key]))
    await db().exec('COMMIT')
    return { data: JSON.parse(JSON.stringify(result.rows[0].result ?? null)), error: null }
  } catch (error) {
    await db().exec('ROLLBACK')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

function query(table: string) {
  if (table !== 'customer_operation_tasks') throw Error(`Unexpected table ${table}`)
  const values: unknown[] = [], where: string[] = []
  const p = (value: unknown) => { values.push(value); return `$${values.length}` }
  let selection = '*', maximum = 1000
  const q = {
    select(columns: string) { selection = columns; return q },
    eq(c: string, v: unknown) { where.push(`${c}=${p(v)}`); return q },
    in(c: string, list: unknown[]) { where.push(`${c} IN (${list.map(p).join(',')})`); return q },
    lt(c: string, v: unknown) { where.push(`${c}<${p(v)}`); return q },
    or(filter: string) {
      expect(filter).toBe('metadata->>overdue.is.null,metadata->>overdue.eq.false')
      where.push("(metadata->>'overdue' IS NULL OR metadata->>'overdue' = 'false')")
      return q
    },
    order() { return q },
    limit(n: number) { maximum = n; return q },
    async then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
      const sql = `SELECT ${selection} FROM ${table} WHERE ${where.join(' AND ')} ORDER BY due_at LIMIT ${maximum}`
      return resolve({ data: JSON.parse(JSON.stringify((await db().query<Row>(sql, values)).rows)) as Row[], error: null })
    },
  }
  return q
}

const tasks = async () => (await db().query<Row>(`SELECT * FROM customer_operation_tasks ORDER BY created_at, id`)).rows

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid NOT NULL);
    CREATE TABLE public.customer_operation_tasks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid, metering_point_id uuid,
      task_type text NOT NULL, status text NOT NULL DEFAULT 'open', priority text NOT NULL DEFAULT 'normal', title text NOT NULL,
      description text, assigned_to uuid, due_at timestamptz, resolved_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid);
    GRANT USAGE ON SCHEMA public TO service_role;
  `)
  await db().exec(readFileSync('supabase/migrations/20261208720000_ediel_termination_grid_notice_task.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261221000001_ediel_notice_precision.sql', 'utf8'))
  await db().query(`INSERT INTO customer_contracts VALUES ($1,$2,$3),($4,$5,$6)`, [contractA, companyA, customerA, contractB, companyB, customerB])
}, 60_000)

afterAll(async () => { await db().close() })
beforeEach(async () => { await db().exec('DELETE FROM customer_operation_tasks') })

describe('fristen kommer ur regelregistret', () => {
  it('gäller från 2027-01-01 och är samma dag i Stockholm, utan helgflytt', () => {
    expect(planGridTerminationNotice('2026-12-31T22:59:59.999Z')).toBeNull()
    expect(param('UPPSAGNING-ANMALAN-FRIST', 'langd', '2027-01-01T00:00:00+01:00')).toBe(0)
    expect(planGridTerminationNotice('2027-01-04T09:15:00+01:00')).toMatchObject({ dueAt: '2027-01-04T22:59:59.999Z', ruleId: 'UPPSAGNING-ANMALAN-FRIST', lage: 'manuell', periodFrom: '2027-01-01' })
    // Lördag: lagen säger samma dag, så fristen flyttas inte till måndag.
    expect(planGridTerminationNotice('2027-01-02T23:30:00+01:00')?.dueAt).toBe('2027-01-02T22:59:59.999Z')
    // Sommartid.
    expect(planGridTerminationNotice('2027-06-15T08:00:00+02:00')?.dueAt).toBe('2027-06-15T21:59:59.999Z')
  })

  it('bevakningen ger pass i tid, fail för sent eller saknad och pending före fristen', () => {
    const registeredAt = '2027-01-04T09:15:00+01:00'
    expect(evaluateGridTerminationNotice({ registeredAt, notifiedAt: '2027-01-04T16:00:00+01:00', checkedAt: '2027-01-05T08:00:00+01:00' }).utfall.status).toBe('pass')
    expect(evaluateGridTerminationNotice({ registeredAt, notifiedAt: '2027-01-05T00:00:00+01:00', checkedAt: '2027-01-05T08:00:00+01:00' }).utfall.status).toBe('fail')
    expect(evaluateGridTerminationNotice({ registeredAt, notifiedAt: null, checkedAt: '2027-01-05T00:00:00+01:00' }).utfall.status).toBe('fail')
    expect(evaluateGridTerminationNotice({ registeredAt, notifiedAt: null, checkedAt: '2027-01-04T23:59:59+01:00' }).utfall.status).toBe('pending')
  })
})

describe('uppgiften när uppsägningen registreras', () => {
  // PROV.A24. Avtalseventets kvitto är simulerat. Den manuella kvittensvägen
  // bevisar varken faktisk leverans till systemansvarig eller omedelbar eskalering.
  it.each([
    ['2027-01-05T16:30:00+01:00', '2027-01-05T16:31:00+01:00', true],
    ['2027-01-05T23:59:59.999+01:00', '2027-01-06T00:01:00+01:00', true],
    ['2027-01-06T00:00:00+01:00', '2027-01-06T00:01:00+01:00', false],
  ] as const)('PROV.A24 kl. 16.20 skapas uppgiften direkt och anmälan %s bedöms mot samma dag', async (notifiedAt, recordedAt, onTime) => {
    port.eventCreatedAt = '2027-01-05T16:20:00+01:00'
    const register = () => addCustomerContractEvent({
      companyId: companyA, customerContractId: contractA, customerId: customerA,
      eventType: 'terminated', happenedAt: port.eventCreatedAt, actorUserId: uid(5),
    })
    await register()
    const [task] = await tasks()
    expect(task).toMatchObject({
      company_id: companyA, customer_id: customerA, status: 'open', priority: 'high',
      task_type: 'grid_termination_notice', metadata: { contractId: contractA, sourceEvent: 'terminated' },
    })
    expect(new Date(task.due_at as string).toISOString()).toBe('2027-01-05T22:59:59.999Z')
    await register()
    const receipt = { companyId: companyA, taskId: String(task.id), notifiedAt, recordedAt,
      channel: 'Syntetisk kanal', receiptReference: 'A24-1', actorUserId: uid(5) }
    await expect(completeGridTerminationNotice({ ...receipt, channel: ' ' }))
      .rejects.toThrow(/termination_notice_receipt_invalid/)
    await expect(completeGridTerminationNotice({ ...receipt, companyId: companyB }))
      .rejects.toThrow(/termination_notice_task_not_in_company/)
    expect(await tasks()).toEqual([task])
    expect(task.metadata).not.toHaveProperty('notifiedAt')
    expect(await completeGridTerminationNotice(receipt)).toEqual({ taskId: task.id, contractId: contractA, onTime })
    const [closed] = await tasks()
    expect(closed).toMatchObject({ id: task.id, status: 'completed', company_id: companyA,
      metadata: { contractId: contractA, channel: receipt.channel, receiptReference: receipt.receiptReference, onTime, recordedBy: uid(5) } })
    const evidence = closed.metadata as Record<string, string>
    expect(Date.parse(evidence.notifiedAt)).toBe(Date.parse(notifiedAt))
    expect(Date.parse(evidence.recordedAt)).toBe(Date.parse(recordedAt))
    await register()
    expect(await tasks()).toEqual([closed])
  })

  it('avtalshändelsen skapar en uppgift med frist samma dag, en gång per avtal', async () => {
    port.eventCreatedAt = '2027-01-04T09:15:00+01:00'
    await addCustomerContractEvent({ companyId: companyA, customerContractId: contractA, customerId: customerA, eventType: 'terminated', happenedAt: '2027-01-04T08:00:00Z', actorUserId: uid(5) })
    await addCustomerContractEvent({ companyId: companyA, customerContractId: contractA, customerId: customerA, eventType: 'terminated', happenedAt: '2027-01-04T08:00:00Z', actorUserId: uid(5) })
    const rows = await tasks()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ company_id: companyA, customer_id: customerA, task_type: 'grid_termination_notice', status: 'open', priority: 'high' })
    expect(new Date(rows[0].due_at as string).toISOString()).toBe('2027-01-04T22:59:59.999Z')
    expect(rows[0].metadata).toMatchObject({ contractId: contractA, sourceEvent: 'terminated', ruleId: 'UPPSAGNING-ANMALAN-FRIST', lage: 'manuell' })
  })

  it('andra avtalshändelser och uppsägningar före 2027 skapar ingen uppgift', async () => {
    port.eventCreatedAt = '2027-01-04T09:15:00+01:00'
    await addCustomerContractEvent({ companyId: companyA, customerContractId: contractA, customerId: customerA, eventType: 'note', actorUserId: uid(5) })
    port.eventCreatedAt = '2026-12-31T12:00:00+01:00'
    await addCustomerContractEvent({ companyId: companyA, customerContractId: contractA, customerId: customerA, eventType: 'terminated', actorUserId: uid(5) })
    expect(await tasks()).toHaveLength(0)
  })

  it('kräver bolag och avtal i samma bolag', async () => {
    await expect(ensureGridTerminationNoticeTask({ companyId: companyA, contractId: contractB, sourceEvent: 'terminated', registeredAt: '2027-01-04T09:15:00+01:00' }))
      .rejects.toThrow(/termination_notice_contract_not_in_company/)
    await expect(ensureGridTerminationNoticeTask({ companyId: '', contractId: contractA, sourceEvent: 'terminated', registeredAt: '2027-01-04T09:15:00+01:00' }))
      .rejects.toThrow(/company_required/)
    expect(await tasks()).toHaveLength(0)
  })
})

describe('kvitto och bevakning', () => {
  async function created(registeredAt = '2027-01-04T09:15:00+01:00') {
    await ensureGridTerminationNoticeTask({ companyId: companyA, contractId: contractA, sourceEvent: 'termination_notice_received', registeredAt })
    return String((await tasks())[0].id)
  }

  it.each(['2027-01-02T23:59:59.999999+01:00', '2027-07-03T23:59:59.999999+02:00'])(
    'R10 registrering och kvitto under dagens sista mikrosekund %s', async registeredAt => {
      const taskId = await created(registeredAt)
      await expect(completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: registeredAt,
        recordedAt: registeredAt, actorUserId: uid(5), channel: 'Syntetisk kanal', receiptReference: 'R10-test' }))
        .resolves.toMatchObject({ onTime: true })
    })

  it.each([
    ['2027-01-04T23:59:59.999999+01:00', true],
    ['2027-01-05T00:00:00+01:00', false],
  ] as const)('A24 fristen och bevakningen har samma gräns vid %s', async (at, onTime) => {
    const taskId = await created()
    const result = await rpc('gridex_mark_termination_grid_notice_overdue_v1', {
      p_company_id: companyA, p_task_id: taskId, p_checked_at: at, p_edition_hash: 'a'.repeat(64),
    })
    expect(result).toEqual({ data: !onTime, error: null })
    await expect(completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: at,
      recordedAt: at, actorUserId: uid(5), channel: 'Syntetisk kanal', receiptReference: 'A24-test' }))
      .resolves.toMatchObject({ onTime })
    const [closed] = await tasks()
    if (onTime) expect((closed.metadata as Row).notifiedAt).toContain('.999999')
  })

  it('sparar kanal, referens och tidpunkt och avgör om anmälan var i tid', async () => {
    const taskId = await created()
    const result = await completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: '2027-01-04T15:00:00+01:00', channel: 'E-post till nätföretaget', receiptReference: 'Kvitto 4711', actorUserId: uid(5), recordedAt: '2027-01-04T15:05:00+01:00' })
    expect(result).toEqual({ taskId, contractId: contractA, onTime: true })
    const [row] = await tasks()
    expect(row).toMatchObject({ status: 'completed' })
    expect(row.metadata).toMatchObject({ channel: 'E-post till nätföretaget', receiptReference: 'Kvitto 4711', onTime: true, recordedBy: uid(5) })
  })

  it('en sen anmälan sparas men markeras som för sen; kvitto utan referens avvisas', async () => {
    const taskId = await created()
    await expect(completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: '2027-01-05T10:00:00+01:00', channel: 'Portal', receiptReference: ' ', actorUserId: null, recordedAt: '2027-01-05T10:00:00+01:00' }))
      .rejects.toThrow(/termination_notice_receipt_invalid/)
    await expect(completeGridTerminationNotice({ companyId: companyB, taskId, notifiedAt: '2027-01-05T10:00:00+01:00', channel: 'Portal', receiptReference: 'R1', actorUserId: null, recordedAt: '2027-01-05T10:00:00+01:00' }))
      .rejects.toThrow(/termination_notice_task_not_in_company/)
    const late = await completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: '2027-01-05T10:00:00+01:00', channel: 'Portal', receiptReference: 'R1', actorUserId: null, recordedAt: '2027-01-05T10:00:00+01:00' })
    expect(late.onTime).toBe(false)
    await expect(completeGridTerminationNotice({ companyId: companyA, taskId, notifiedAt: '2027-01-05T10:00:00+01:00', channel: 'Portal', receiptReference: 'R2', actorUserId: null, recordedAt: '2027-01-05T10:00:00+01:00' }))
      .rejects.toThrow(/termination_notice_task_closed/)
  })

  it('bevakningen lyfter bara öppna uppgifter vars frist passerat', async () => {
    const taskId = await created()
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-04T23:00:00+01:00' })).toEqual({ scanned: 0, overdue: 0, failed: 0 })
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-05T00:00:01+01:00' })).toEqual({ scanned: 1, overdue: 1, failed: 0 })
    expect(await watchGridTerminationNotices({ checkedAt: '2027-01-05T01:00:00+01:00' })).toEqual({ scanned: 0, overdue: 0, failed: 0 })
    const [row] = await tasks()
    expect(row).toMatchObject({ id: taskId, priority: 'urgent' })
    expect(row.metadata).toMatchObject({ overdue: true })
  })

  it('låter nästa bolags uppgift nå bevakningen när den första redan har eskalerats', async () => {
    await created()
    await ensureGridTerminationNoticeTask({
      companyId: companyB, contractId: contractB, sourceEvent: 'termination_notice_received',
      registeredAt: '2027-01-05T09:15:00+01:00',
    })
    await db().query(`UPDATE customer_operation_tasks SET metadata = metadata || '{"overdue": false}'::jsonb WHERE company_id = $1`, [companyB])
    const watch = () => watchGridTerminationNotices({ checkedAt: '2027-01-06T09:00:00+01:00', limit: 1 })
    expect(await watch()).toEqual({ scanned: 1, overdue: 1, failed: 0 })
    const first = await tasks()
    expect(first.find(row => row.company_id === companyA)?.priority).toBe('urgent')
    expect(first.find(row => row.company_id === companyB)?.priority).toBe('high')
    expect(await watch()).toEqual({ scanned: 1, overdue: 1, failed: 0 })
    const second = await tasks()
    expect(second.find(row => row.company_id === companyB)?.priority).toBe('urgent')
    expect(second.find(row => row.company_id === companyA)).toEqual(first.find(row => row.company_id === companyA))
    expect(await watch()).toEqual({ scanned: 0, overdue: 0, failed: 0 })
  })

  it('funktionerna kan inte anropas av authenticated eller anon', async () => {
    for (const role of ['authenticated', 'anon']) {
      await db().exec(`BEGIN;SET LOCAL ROLE ${role}`)
      await expect(db().query(`SELECT public.gridex_mark_termination_grid_notice_overdue_v1($1,$2,now(),repeat('a',64))`, [companyA, uid(1)])).rejects.toThrow(/permission denied/)
      await db().exec('ROLLBACK')
    }
  })
})
