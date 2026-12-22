// r443: NOT NULL-konvergens
// 20261223900100 mot hela schema.sql, efter de frysta skrivarna i migreringsordning: en uppgift
// utan kund lagras bara när den kommer från en skrivare som sant saknar kund. Varje skrivare
// körs på riktigt (svarsfristens trigger, återkallelsebevakningen och Z04A-anmälan) och får lagra
// sin uppgift utan kund; samma uppgift utan skrivarens markör, med en annan markör, utan bolag
// eller med en annan uppgiftstyp avvisas av tillståndets CHECK.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const migration = (file: string) => fs.readFileSync(`supabase/migrations/${file}.sql`, 'utf8')
const id = (n: number) => `a4431000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), ACK_MESSAGE = id(10), WITHDRAWAL_MESSAGE = id(11), NOTICE_MESSAGE = id(12), TIMER = id(20)
const CHECK = /customer_operation_tasks_customer_id_state_check/

type Task = { id: string; task_type: string; customer_id: string | null; company_id: string; metadata: Record<string, unknown> }

describe('r443 20261223900100: uppgifter utan kund från de skrivare som sant saknar kund', () => {
  let db: PGlite
  const tasks = async (where: string) => (await db.query<Task>(
    `select id, task_type, customer_id, company_id, metadata from public.customer_operation_tasks where ${where}`)).rows
  // Samma uppgift som skrivaren lagrade, utan kund, med ändrat bolag, typ eller metadata.
  const copy = (task: Task, change: { company?: string | null; type?: string; metadata: string }) => db.query(
    `insert into public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, metadata)
       select $2, null, $3, t.status, t.priority, t.title, ${change.metadata} from public.customer_operation_tasks t where t.id = $1`,
    [task.id, change.company === undefined ? task.company_id : change.company, change.type ?? task.task_type])

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    for (const file of ['20261223100000_last_resort_supply_cases', '20261223110000_last_resort_due_day_end',
      '20261223310000_ediel_response_risk_notice', '20261223320000_ediel_withdrawal_watch',
      '20261223900000_main_align_prod_not_null', '20261223900100_prod_not_null_truthful_state_checks']) await db.exec(migration(file))
    // Referensdata som migreringarna lägger in och schemaexporten saknar.
    await db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks');
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    // Meddelanden utan kund: nätets Z04A och två mottagna meddelanden vars svar bevakas.
    await db.exec(`set session_replication_role = replica;
      insert into public.companies (id, name, operations_contact) values ('${COMPANY}', 'Syntetisk Elhandel AB', '{}');
      insert into public.ediel_messages (id, company_id, environment, direction, message_standard, message_family, message_code, status, message_received_at) values
        ('${ACK_MESSAGE}', '${COMPANY}', 'production', 'inbound', 'edifact', 'PRODAT', 'Z04', 'received', '2026-11-18T10:00:00Z'),
        ('${WITHDRAWAL_MESSAGE}', '${COMPANY}', 'production', 'outbound', 'edifact', 'PRODAT', 'Z03', 'sent', null),
        ('${NOTICE_MESSAGE}', '${COMPANY}', 'production', 'inbound', 'edifact', 'PRODAT', 'Z04', 'received', '2027-07-02T08:00:00Z');
      insert into public.ediel_sla_timers (id, company_id, ediel_message_id, timer_type, status, due_at)
        values ('${TIMER}', '${COMPANY}', '${ACK_MESSAGE}', 'aperak_due', 'open', '2026-11-18T10:34:00Z');
      insert into public.ediel_manual_review_items (company_id, ediel_message_id, issue_type, title, status, payload)
        values ('${COMPANY}', '${WITHDRAWAL_MESSAGE}', 'ediel_withdrawal_watch', 'Återkallelse', 'open',
          '{"environment":"production","deadline":{"expiresAt":"2026-11-18T10:00:00Z"}}');
      set session_replication_role = origin;`)
  }, 300_000)
  afterAll(async () => { await db?.close() })

  it('svarsfristens trigger lagrar uppgiften utan kund; utan dess markör avvisas den', async () => {
    await db.exec(`update public.ediel_sla_timers set status = 'critical', updated_at = '2026-11-18T10:30:00Z' where id = '${TIMER}'`)
    const [task, ...rest] = await tasks(`metadata ->> 'source' = 'ediel_ack_deadline'`)
    expect(rest).toEqual([])
    expect(task).toMatchObject({ task_type: 'ediel_response_risk', customer_id: null, company_id: COMPANY,
      metadata: { source: 'ediel_ack_deadline', edielMessageId: ACK_MESSAGE, eventKey: `${ACK_MESSAGE}:APERAK` } })
    for (const change of [{ metadata: `t.metadata - 'source'` }, { metadata: `t.metadata || '{"source":"manual"}'` },
      { metadata: `t.metadata - 'edielMessageId'` }, { company: null, metadata: 't.metadata' },
      { type: 'contract_end_notice', metadata: 't.metadata' }, { type: 'last_resort_notice', metadata: 't.metadata' }]) {
      await expect(copy(task, change)).rejects.toThrow(CHECK)
    }
  }, 60_000)

  it('återkallelsebevakningen lagrar uppgiften utan kund; utan dess markör avvisas den', async () => {
    expect((await db.query(`select public.gridex_save_ediel_withdrawal_review_v1($1, $2, '{"state":"uncertain","authorizeSend":false}', '2026-11-18T10:05:00Z') r`,
      [COMPANY, WITHDRAWAL_MESSAGE])).rows).toEqual([{ r: 'notified' }])
    const [task, ...rest] = await tasks(`metadata ->> 'source' = 'ediel_withdrawal_watch'`)
    expect(rest).toEqual([])
    expect(task).toMatchObject({ task_type: 'ediel_response_risk', customer_id: null, company_id: COMPANY,
      metadata: { source: 'ediel_withdrawal_watch', edielMessageId: WITHDRAWAL_MESSAGE, eventKey: `withdrawal:${WITHDRAWAL_MESSAGE}` } })
    for (const change of [{ metadata: `t.metadata - 'source'` }, { metadata: `t.metadata || '{"source":"routeDecisionEngine"}'` },
      { metadata: `t.metadata - 'edielMessageId'` }, { company: null, metadata: 't.metadata' },
      { type: 'route_missing_customer_id', metadata: 't.metadata' }]) {
      await expect(copy(task, change)).rejects.toThrow(CHECK)
    }
  }, 60_000)

  it('Z04A-anmälan lagrar uppgiften utan kund; utan dess markör avvisas den', async () => {
    expect((await db.query(`select public.gridex_last_resort_notice_task_v1($1, $2) r`, [COMPANY, NOTICE_MESSAGE])).rows)
      .toEqual([{ r: 'created' }])
    const [task, ...rest] = await tasks(`task_type = 'last_resort_notice'`)
    expect(rest).toEqual([])
    expect(task).toMatchObject({ customer_id: null, company_id: COMPANY,
      metadata: { createdBy: 'last_resort_supply', lastResortTaskKey: `notice:${NOTICE_MESSAGE}`, lastResortMessageId: NOTICE_MESSAGE } })
    for (const change of [{ metadata: `t.metadata - 'createdBy'` }, { metadata: `t.metadata || '{"createdBy":"manual"}'` },
      { metadata: `t.metadata || '{"lastResortTaskKey":"notice:annat"}'` }, { metadata: `t.metadata - 'lastResortMessageId' - 'lastResortTaskKey'` },
      { company: null, metadata: 't.metadata' }, { type: 'last_resort_urgent_review', metadata: 't.metadata' }]) {
      await expect(copy(task, change)).rejects.toThrow(CHECK)
    }
  }, 60_000)

  it('en uppgift med kund lagras som förut, och ingen annan rad saknar kund', async () => {
    const customer = id(30)
    await db.exec(`set session_replication_role = replica;
      insert into public.customers (id, company_id, full_name) values ('${customer}', '${COMPANY}', 'Syntetisk Kund');
      set session_replication_role = origin;`)
    await db.query(`insert into public.customer_operation_tasks (company_id, customer_id, task_type, title, metadata)
      values ($1, $2, 'contract_end_notice', 't', '{}')`, [COMPANY, customer])
    expect((await db.query(`select task_type, metadata ->> 'source' source from public.customer_operation_tasks where customer_id is null order by 1, 2`)).rows)
      .toEqual([{ task_type: 'ediel_response_risk', source: 'ediel_ack_deadline' }, { task_type: 'ediel_response_risk', source: 'ediel_withdrawal_watch' },
        { task_type: 'last_resort_notice', source: null }])
  }, 60_000)
})
