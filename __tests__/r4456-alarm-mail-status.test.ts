// r4456: R-ALLM-X-063, 16.4c
// Statusläsning efter mottagarbyte. Kön byggs med databasens ordinarie
// funktion. Bara utfallet av det misslyckade försöket läggs in för hand.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/app/admin/ediel/settings/alarm-mail-actions', () => ({ saveAlarmMailSettingsAction: vi.fn() }))
import AlarmMailSettings from '@/app/admin/ediel/settings/AlarmMailSettings'
import { readAlarmMailStatus } from '@/lib/ediel/operations/alarmMail'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companies = ['Bolag A', 'Bolag B', 'Egen elhandel'].map((name, i) => ({ name, id: id(i + 1) }))
const [a, b, own] = companies
const rows = async (sql: string) => (await io.db.query(sql)).rows
const view = async () => renderToStaticMarkup(React.createElement(AlarmMailSettings, {
  status: await readAlarmMailStatus(), companies, feedback: null,
}))
const seed = (sql: string) => io.db.exec(`set session_replication_role=replica; ${sql}; set session_replication_role=origin;`)

beforeAll(async () => {
  vi.stubGlobal('React', React)
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await io.db.exec(addProductionConstraints(false))
  await applyForwardMigration(io.db, '20270120546000_alarm_mail_status_after_attempt')
  await seed(`
    insert into companies(id,name,status) values ${companies.map(c => `('${c.id}','${c.name}','active')`).join(',')};
    insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by)
      values ('gammal@drift.test','${own.id}','${id(9)}')`)
}, 180_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })
beforeEach(async () => {
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from ediel_drift_alarms;
    update ops_alarm_mail_settings set recipient_email='gammal@drift.test'`)
})

it('visar ett misslyckat samlingsmejl i kön efter mottagarbyte utan att släppa någon händelse', async () => {
  for (const [i, company] of companies.entries()) {
    const alarms = [id(10 + i), id(20 + i)]
    await seed(`insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary)
      values ${alarms.map(key => `('${key}','${company.id}','production','ack_deadline_overdue','${key}','critical','Prov')`).join(',')}`)
    const result = await io.db.query(
      "select gridex_queue_ops_alarm_mail_v1($1,'gammal@drift.test',$2,'larm@drift.test','Prov','<p>Prov</p>','Prov') as outcome",
      [company.id, alarms.map(key => 'drift:' + key)],
    )
    expect(result.rows).toEqual([{ outcome: 'queued' }])
  }
  expect((await readAlarmMailStatus()).notDelivered).toBe(0)
  await seed(`update tenant_email_outbox set attempts=1,last_error='Prov',next_attempt_at=now()-interval '1 minute'
      where company_id='${a.id}';
    update ops_alarm_mail_settings set recipient_email='ny@drift.test'`)
  const snapshot = () => rows(`select o.*, m.event_key from tenant_email_outbox o join ops_alarm_mails m
    on m.outbox_id=o.id and m.company_id=o.company_id order by m.event_key`)
  const before = await snapshot()
  expect(before).toHaveLength(6)
  expect(await readAlarmMailStatus()).toMatchObject({
    notDelivered: 1, queuedAfterAttempt: 1, recipientEmail: 'ny@drift.test', withoutRecipient: 0,
  })
  const html = await view()
  expect(html).toMatch(/role="alert"[^>]*>[^<]*1 larmmejl/)
  expect(html).toContain('1 ligger kvar i kön efter ett sändningsförsök')
  expect(html).toContain('skickas inte automatiskt till en ny mottagare')
  expect(html).not.toContain('gammal@drift.test')
  expect(await snapshot()).toEqual(before)
  expect(await rows('select event_key from gridex_ops_alarm_mail_queue_v1()')).toEqual([])
  await seed(`update tenant_email_outbox set status='sent',sent_at=now() where company_id='${a.id}'`)
  expect(await readAlarmMailStatus()).toMatchObject({ notDelivered: 0, queuedAfterAttempt: 0 })
  expect(await view()).not.toContain('ligger kvar i kön')
}, 60_000)

it('behåller sjudagarsfönstret och räknar bara rätt typ och läge, en gång per mejl', async () => {
  await seed(`insert into tenant_email_outbox(company_id,email_type,status,attempts,created_at,to_email,subject,html_body)
    select c,kind,s,n,ts,'prov@drift.test','Prov','Prov' from (values
      ('${a.id}'::uuid,'ops.alarm','failed',5,now()),
      ('${b.id}','ops.alarm','blocked_tenant_state',1,now()),
      ('${own.id}','ops.alarm','delivery_uncertain',0,now()),
      ('${own.id}','ops.alarm','queued',2,now()),
      ('${own.id}','ops.alarm','queued',0,now()),
      ('${b.id}','ops.alarm','queued',null,now()),
      ('${a.id}','ops.alarm','queued',1,now()-interval '7 days'),
      ('${a.id}','ops.alarm','failed',5,now()-interval '8 days'),
      ('${b.id}','ops.alarm','processing',1,now()),
      ('${own.id}','ops.alarm','cancelled',1,now()),
      ('${own.id}','customer.contact','queued',1,now())
    ) v(c,kind,s,n,ts)`)
  expect(await readAlarmMailStatus()).toMatchObject({ notDelivered: 4, queuedAfterAttempt: 1 })
  await seed(`update tenant_email_outbox set status='cancelled' where company_id='${own.id}' and status='queued'`)
  expect(await readAlarmMailStatus()).toMatchObject({ notDelivered: 3, queuedAfterAttempt: 0 })
  expect(await view()).not.toContain('ligger kvar i kön')
})

it('tillåter endast tjänsterollen av API-rollerna att läsa larmstatus', async () => {
  expect(await rows(`select r,has_function_privilege(r,'public.gridex_ops_alarm_mail_status_v1()','execute') ok
    from unnest(array['anon','authenticated','service_role']) r order by r`)).toEqual([
    { r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true },
  ])
})
