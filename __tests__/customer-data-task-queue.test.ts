import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import TaskGuide from '@/app/admin/operations/tasks/TaskGuide'
import { operationTaskLabel, taskTarget } from '@/lib/operations/taskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'

vi.mock('server-only', () => ({}))
const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const migration = 'supabase/migrations/20270120679131_customer_data_task_queue.sql'

it('links open history to a single company task, keeps work and permits a later recurrence', async () => {
  const sql = readFileSync(migration, 'utf8')
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  const table = (name: string) => schema.match(new RegExp('CREATE TABLE public\\.'+name+' \\([\\s\\S]*?\\n\\);'))![0]
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      ${table('customer_data_tasks')}
      ${table('customer_operation_tasks')}
      create table customers(id uuid, company_id uuid);
      create table customer_sites(id uuid, company_id uuid,customer_id uuid);
      create table metering_points(id uuid, company_id uuid,customer_id uuid,site_id uuid,customer_site_id uuid);
      insert into customers values ('${id(11)}','${id(1)}'), ('${id(12)}','${id(2)}');
      insert into customer_sites values ('${id(31)}','${id(1)}','${id(11)}');
      insert into customer_data_tasks(company_id,customer_id,task_type,status,description,assigned_to,due_at) values
        ('${id(1)}','${id(11)}','invoice_review_required','open','Januari',null,null),
        ('${id(1)}','${id(11)}','invoice_review_required','in_progress','Januari','${id(9)}','2027-01-03T11:00Z'),
        ('${id(1)}','${id(11)}','invoice_review_required','open','Februari',null,null),
        ('${id(2)}','${id(12)}','invoice_review_required','open','Januari',null,null),
        ('${id(1)}','${id(11)}','contact_customer','completed','Tidigare',null,null);
      insert into customer_operation_tasks(company_id,customer_id,task_type,status,title) values
        ('${id(1)}','${id(11)}','missing_grid_owner','in_progress','Arbete pågår');
      insert into customer_data_tasks(company_id,customer_id,task_type)
        values ('${id(1)}','${id(11)}','missing_grid_owner');
    `)
    await db.exec(sql)
    const active = async () => (await db.query(`select company_id,description,status,assigned_to,due_at from customer_operation_tasks
      where status in ('open','in_progress','blocked','action_required')`)).rows
    const rows = await active()
    expect(rows).toHaveLength(4)
    expect(rows).toContainEqual(expect.objectContaining({company_id:id(1),description:'Januari',status:'in_progress',assigned_to:id(9),due_at:new Date('2027-01-03T11:00Z')}))
    const again = () => db.exec(`insert into customer_data_tasks(company_id,customer_id,task_type,description)
      values ('${id(1)}','${id(11)}','invoice_review_required','Januari')`)
    await again()
    expect(await active()).toHaveLength(4)
    await db.exec(`update customer_operation_tasks set status='done' where company_id='${id(1)}' and description='Januari'`)
    expect((await db.query("select status from customer_data_tasks where description='Januari' order by company_id")).rows)
      .toEqual([{status:'completed'},{status:'completed'},{status:'open'}])
    await again()
    expect(await active()).toHaveLength(4)
    await expect(db.exec(`insert into customer_data_tasks(company_id,customer_id,customer_site_id,task_type)
      values ('${id(2)}','${id(12)}','${id(31)}','contact_customer')`)).rejects.toThrow()
    expect(await active()).toHaveLength(4)
    const fallback = () => db.exec(`insert into customer_operation_tasks(company_id,customer_id,task_type,status,title,metadata)
      values ('${id(2)}','${id(12)}','cancelled_permission_request','action_required','Kontrollera begäran',
        '{"source":"customer_data_tasks_fallback"}')`)
    await fallback()
    await fallback()
    expect(await active()).toHaveLength(5)
  } finally { await db.close() }
}, 30_000)

it.each(['missing_facility_id','missing_metering_point','missing_grid_owner','grid_owner_review_required',
  'contact_grid_owner','contact_customer','request_customer_completion','invoice_review_required',
  'cancelled_permission_request','send_z18_market_termination','ediel_ack_overdue','ediel_z04_overdue',
  'final_invoice_pending','billing_export_blocker','supplier_switch_stopped_followup','grid_agreement_missing',
  'break_fee_review','ediel_negative_aperak','ediel_customer_life_event','contract_lifecycle_readiness'])(
  'gives the handler a reason, action, permitted destination and honest deadline for %s', type => {
    const task = {task_type:type, status:'open', metadata:{}, customer_id:id(11)} as CustomerOperationTaskRow
    const render = (permissions: string[]) => renderToStaticMarkup(React.createElement(TaskGuide,
      {task,access:{isPlatformAdmin:false,userId:id(9),permissions}}))
    expect(operationTaskLabel(type)).toBeTruthy()
    const html = render(['customers.read'])
    expect(html).toContain('Nästa steg')
    expect(html).toContain('Ingen fastställd frist')
    expect(html).toContain('/admin/customers/'+id(11))
    expect(render([])).not.toContain('href=')
  })

it('links the exact request without constructing a link from an invalid reference', () => {
  const followup = (sourceId: string) => taskTarget({task_type:'ediel_ack_overdue',customer_id:id(1),metadata:{sourceId}})
  expect(followup(id(5))?.href).toBe('/admin/outbound?requestId='+id(5))
  expect(followup('../annan')?.href).toBe('/admin/customers/'+id(1))
})
