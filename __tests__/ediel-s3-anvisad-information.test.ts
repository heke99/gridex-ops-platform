// ediel-rule: ANVISAD-INFO-FRIST
// ediel-defect: G2-ANVISAD-INFO
// Elmarknadshandboken 26B s. 75-76 (Z04A-SUPPLIER-INFO): anvisad leverantör
// informerar kunden utan dröjsmål och därefter minst en gång per kvartal. Kör
// den riktiga köningen av notisen, regelregistret och SQL-funktionerna i PGlite
// med syntetiska data; bara Supabase-transporten och e-postutskicket är ersatta.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => from(table) } }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: vi.fn() }))

import {
  addMonths,
  planAssignedSupplyInformation,
  completeAssignedSupplyQuarterlyInformation,
  sendAssignedSupplyQuarterlyInformation,
  startAssignedSupplyInformation,
} from '@/lib/customer-notifications/assignedSupplyInformation'
import { getCompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uid(1), companyB = uid(2), customerA = uid(11), customerB = uid(12), messageA = uid(31)

async function rpc(name: string, args: Row) {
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

// Ändlig läs- och insättningsport mot PGlite. Behåller varje filter från anroparen.
function from(table: string) {
  if (!['customer_operation_jobs', 'company_email_templates', 'customer_operation_tasks'].includes(table)) throw Error(`Unexpected table ${table}`)
  const column = (value: string) => { if (!/^[a-z_]+$/.test(value)) throw Error(`Unexpected column ${value}`); return value }
  const values: unknown[] = [], where: string[] = []
  const p = (value: unknown) => { values.push(value); return `$${values.length}` }
  let selection = '*', insertRow: Row | null = null, updateRow: Row | null = null
  const run = async () => {
    if (insertRow) {
      const cols = Object.keys(insertRow).map(column)
      const params = cols.map((c) => insertRow![c])
      const sql = `INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING ${selection}`
      return (await db().query<Row>(sql, params.map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v)))).rows
    }
    if (updateRow) {
      const changes = Object.entries(updateRow).map(([c, v]) => `${column(c)}=${p(v && typeof v === 'object' ? JSON.stringify(v) : v)}`).join(',')
      return (await db().query<Row>(`UPDATE ${table} SET ${changes} WHERE ${where.join(' AND ')} RETURNING ${selection}`, values)).rows
    }
    return (await db().query<Row>(`SELECT ${selection} FROM ${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`, values)).rows
  }
  const q = {
    select(columns = '*') { selection = columns === '*' ? '*' : columns.split(',').map((c) => column(c.trim())).join(','); return q },
    insert(row: Row) { insertRow = row; return q },
    update(row: Row) { updateRow = row; return q },
    eq(c: string, v: unknown) { where.push(`${column(c)}=${p(v)}`); return q },
    order() { return q },
    limit() { return q },
    async maybeSingle() { const rows = JSON.parse(JSON.stringify(await run())) as Row[]; return { data: rows[0] ?? null, error: null } },
    async single() { const rows = JSON.parse(JSON.stringify(await run())) as Row[]; return rows.length === 1 ? { data: rows[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not single' } } },
    async then<T>(resolve: (value: { data: Row[]; error: null }) => T) { return resolve({ data: JSON.parse(JSON.stringify(await run())) as Row[], error: null }) },
  }
  return q
}

const tasks = async () => (await db().query<Row>(`SELECT * FROM customer_operation_tasks ORDER BY (metadata->>'sequence')::int, created_at`)).rows
const jobs = async () => (await db().query<Row>(`SELECT * FROM customer_operation_jobs ORDER BY created_at`)).rows

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
    CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, site_id uuid);
    CREATE TABLE public.company_email_templates (id uuid PRIMARY KEY, company_id uuid, template_key text, language text, is_active boolean);
    CREATE TABLE public.customer_operation_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid, customer_site_id uuid, metering_point_id uuid,
      job_type text NOT NULL, status text NOT NULL, priority integer, idempotency_key text, payload jsonb, request_snapshot jsonb,
      run_after timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE (company_id, job_type, idempotency_key));
    CREATE TABLE public.customer_operation_tasks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid, metering_point_id uuid,
      task_type text NOT NULL, status text NOT NULL DEFAULT 'open', priority text NOT NULL DEFAULT 'normal', title text NOT NULL,
      description text, assigned_to uuid, due_at timestamptz, resolved_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid);
  `)
  await db().exec(readFileSync('supabase/migrations/20261208721000_ediel_assigned_supply_information.sql', 'utf8'))
  await db().query(`INSERT INTO customers VALUES ($1,$2),($3,$4)`, [customerA, companyA, customerB, companyB])
}, 60_000)

afterAll(async () => { await db().close() })
beforeEach(async () => { await db().exec('DELETE FROM customer_operation_tasks; DELETE FROM customer_operation_jobs') })

describe('frist och intervall ur regelregistret', () => {
  it('första notisen samma dag, därefter var tredje månad; inga påminnelser efter 2027-06-30', () => {
    expect(planAssignedSupplyInformation('2027-01-15T10:00:00+01:00')).toMatchObject({
      initialDueAt: '2027-01-15T22:59:59.999Z', nextDueAt: '2027-04-15T08:00:00.000Z', lage: 'manuell',
    })
    // Nästa kvartal ligger efter avvecklingen av anvisade avtal: ingen ny påminnelse.
    expect(planAssignedSupplyInformation('2027-05-01T10:00:00+02:00')?.nextDueAt).toBeNull()
    expect(planAssignedSupplyInformation('2027-07-01T10:00:00+02:00')).toBeNull()
  })

  it('månadstillägget stannar på månadens sista dag', () => {
    expect(addMonths('2026-11-30T12:00:00Z', 3).toISOString()).toBe('2027-02-28T12:00:00.000Z')
    expect(addMonths('2027-01-31T12:00:00Z', 3).toISOString()).toBe('2027-04-30T11:00:00.000Z') // 13.00 svensk tid båda dagarna
  })

  // SIM-20: 1 mars 00.00 svensk tid är 28 februari i UTC.
  it('räknar i svensk kalender', () => {
    expect(addMonths('2027-02-28T23:00:00Z', 3).toISOString()).toBe('2027-05-31T22:00:00.000Z')
    expect(addMonths('2026-12-31T23:00:00Z', 3).toISOString()).toBe('2027-03-31T22:00:00.000Z')
    expect(addMonths('2026-12-28T01:30:00Z', 3).toISOString()).toBe('2027-03-28T01:30:00.000Z') // 02.30 finns inte den dagen
  })
})

describe('vid anvisning', () => {
  it('köar kundnotisen direkt och schemalägger första kvartalsinformationen, en gång per anvisning', async () => {
    const input = { companyId: companyA, customerId: customerA, sourceMessageId: messageA, assignedAt: '2027-01-15T10:00:00+01:00', startDate: '2027-01-16' }
    expect(await startAssignedSupplyInformation(input)).toEqual({ notice: 'queued', schedule: 'created' })
    expect(await startAssignedSupplyInformation(input)).toEqual({ notice: 'queued', schedule: 'existing' })
    const [job] = await jobs()
    expect(await jobs()).toHaveLength(1)
    expect(job).toMatchObject({ company_id: companyA, customer_id: customerA, job_type: 'dispatch_lifecycle_notification', status: 'queued',
      idempotency_key: `lifecycle_notification:assigned_supply:${messageA}:supply.assigned_information` })
    const [task] = await tasks()
    expect(await tasks()).toHaveLength(1)
    expect(task).toMatchObject({ company_id: companyA, customer_id: customerA, task_type: 'assigned_supply_quarterly_info', status: 'open' })
    expect(new Date(task.due_at as string).toISOString()).toBe('2027-04-15T08:00:00.000Z')
    expect(task.metadata).toMatchObject({ sequence: 1, ruleId: 'ANVISAD-INFO-FRIST', sourceRef: `ediel:${messageA}` })
  })

  it('kräver bolag och kund i samma bolag', async () => {
    await expect(startAssignedSupplyInformation({ companyId: companyA, customerId: customerB, sourceMessageId: messageA, assignedAt: '2027-01-15T10:00:00+01:00' }))
      .rejects.toThrow(/assigned_supply_info_customer_not_in_company/)
    await expect(startAssignedSupplyInformation({ companyId: '', customerId: customerA, sourceMessageId: messageA, assignedAt: '2027-01-15T10:00:00+01:00' }))
      .rejects.toThrow(/company_required/)
    expect(await tasks()).toHaveLength(0)
  })

  it('anläggning och mätpunkt måste tillhöra bolaget, kunden och anläggningen', async () => {
    const siteA = 'a0000000-0000-4000-8000-000000000001', siteB = 'a0000000-0000-4000-8000-000000000002'
    const mpA = 'b0000000-0000-4000-8000-000000000001', mpB = 'b0000000-0000-4000-8000-000000000002'
    await db().query(`INSERT INTO customer_sites VALUES ($1,$2,$3),($4,$5,$6) ON CONFLICT DO NOTHING`, [siteA, companyA, customerA, siteB, companyB, customerB])
    await db().query(`INSERT INTO metering_points VALUES ($1,$2,$3),($4,$5,$6) ON CONFLICT DO NOTHING`, [mpA, companyA, siteA, mpB, companyB, siteB])
    const base = { companyId: companyA, customerId: customerA, sourceMessageId: messageA, assignedAt: '2027-01-15T10:00:00+01:00' }
    await expect(startAssignedSupplyInformation({ ...base, siteId: siteB })).rejects.toThrow(/assigned_supply_info_site_not_in_company/)
    await expect(startAssignedSupplyInformation({ ...base, meteringPointId: mpB })).rejects.toThrow(/assigned_supply_info_metering_point_not_in_company/)
    expect(await tasks()).toHaveLength(0)
    expect(await startAssignedSupplyInformation({ ...base, siteId: siteA, meteringPointId: mpA })).toMatchObject({ schedule: 'created' })
  })
})

describe('kvartalsinformationen', () => {
  async function scheduled() {
    await startAssignedSupplyInformation({ companyId: companyA, customerId: customerA, sourceMessageId: messageA, assignedAt: '2027-01-15T10:00:00+01:00' })
    return String((await tasks())[0].id)
  }

  /** Köar och bekräftar skickat, som jobbet gör. */
  async function sendAndConfirm(input: Parameters<typeof sendAssignedSupplyQuarterlyInformation>[0]) {
    const { jobId } = await sendAssignedSupplyQuarterlyInformation(input)
    expect((await tasks())[0]).toMatchObject({ status: 'in_progress', metadata: { delivery: { state: 'queued', attempt: 1, jobId } } })
    await expect(sendAssignedSupplyQuarterlyInformation(input)).rejects.toThrow(/redan köad/)
    return completeAssignedSupplyQuarterlyInformation({ ...input, jobId })
  }

  it('köar notisen, stänger uppgiften och schemalägger nästa kvartal', async () => {
    const taskId = await scheduled()
    const result = await sendAndConfirm({ companyId: companyA, taskId, customerId: customerA, sentAt: '2027-03-01T09:00:00+01:00', stillAssigned: true, actorUserId: uid(5) })
    expect(result).toMatchObject({ taskId, onTime: true })
    expect(result.nextTaskId).toEqual(expect.any(String))
    const rows = await tasks()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ id: taskId, status: 'completed' })
    expect(rows[1]).toMatchObject({ id: result.nextTaskId, status: 'open' })
    expect(new Date(rows[1].due_at as string).toISOString()).toBe('2027-06-01T07:00:00.000Z')
    expect(rows[1].metadata).toMatchObject({ sequence: 2 })
    expect((await jobs()).map((job) => job.idempotency_key)).toContain(`lifecycle_notification:assigned_supply_quarterly:${taskId}:supply.assigned_quarterly_information`)
  })

  it('schemalägger ingen påminnelse efter att anvisade avtal avvecklats 2027-06-30', async () => {
    const taskId = await scheduled()
    expect((await sendAndConfirm({ companyId: companyA, taskId, customerId: customerA, sentAt: '2027-04-10T09:00:00+02:00', stillAssigned: true, actorUserId: null })).nextTaskId).toBeNull()
    expect(await tasks()).toHaveLength(1)
  })

  it('schemalägger ingen ny påminnelse när kunden inte längre har anvisat avtal; en stängd uppgift kan inte skickas igen', async () => {
    const taskId = await scheduled()
    expect((await sendAndConfirm({ companyId: companyA, taskId, customerId: customerA, sentAt: '2027-03-01T09:00:00+01:00', stillAssigned: false, actorUserId: null })).nextTaskId).toBeNull()
    expect(await tasks()).toHaveLength(1)
    await expect(sendAssignedSupplyQuarterlyInformation({ companyId: companyA, taskId, customerId: customerA, sentAt: '2027-04-11T09:00:00+02:00', stillAssigned: true, actorUserId: null }))
      .rejects.toThrow(/assigned_supply_info_task_closed/)
  })

  it('ett annat bolag kan inte stänga uppgiften', async () => {
    const taskId = await scheduled()
    await expect(sendAssignedSupplyQuarterlyInformation({ companyId: companyB, taskId, customerId: customerB, sentAt: '2027-04-10T09:00:00+02:00', stillAssigned: true, actorUserId: null }))
      .rejects.toThrow(/assigned_supply_info_task_not_in_company/)
    expect((await tasks())[0]).toMatchObject({ status: 'open' })
  })

  it('mallarna anger att avtalet är anvisat, startdagen och jämförelsetjänsten', async () => {
    const vars = { customer_name: 'Testa Testsson', company_name: 'Syntetiska Elbolaget AB', support_email: 'kundservice@example.invalid', start_date: '2027-01-16', portal_url: 'https://portal.example.invalid/' }
    const initial = renderEmailTemplate((await getCompanyEmailTemplate(companyA, 'supply.assigned_information'))!, vars, { eventKey: 'supply.assigned_information' })
    expect(initial.subject).toContain('anvisat elavtal')
    expect(initial.text).toContain('anvisat elavtal hos Syntetiska Elbolaget AB')
    expect(initial.text).toContain('2027-01-16')
    const quarterly = renderEmailTemplate((await getCompanyEmailTemplate(companyA, 'supply.assigned_quarterly_information'))!, vars, { eventKey: 'supply.assigned_quarterly_information' })
    expect(quarterly.text).toContain('Elpriskollen')
    expect(quarterly.text).toContain('andra elavtal')
  })
})
