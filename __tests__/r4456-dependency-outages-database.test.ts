// r4456: 16.4, 19.6
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, B, C, createAlarmMailDatabase, DRIFT, DRIFT_A, id, seed } from './helpers/alarmMailDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => {
  vi.stubEnv('PLATFORM_FALLBACK_FROM_EMAIL','no-reply@example.invalid')
  vi.stubEnv('NEXT_PUBLIC_APP_URL','https://ops.example.invalid')
  return { company:"00000000-0000-4000-8000-000000000001",db:null as unknown as PGlite, deliver:vi.fn(async (mail:{to:string;idempotencyKey:string}) => ({ status:'sent',providerMessageId:'local-'+mail.idempotencyKey })) }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:pgliteServiceClient(()=>io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError:class extends Error {}, getEmailProvider:()=>({ sendEmail:io.deliver }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations:async()=>({deferred:0}) }))

vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/lib/admin/guards',()=>({
  requireAdminPageAccess:async (permissions:string[])=>{
    expect(permissions).toEqual(['admin.dashboard.read'])
    return {userId:'00000000-0000-4000-8000-000000000013',companyId:io.company,isPlatformAdmin:io.company===null}
  },
  isPlatformAdminContext:(admin:{isPlatformAdmin:boolean})=>admin.isPlatformAdmin,
}))
vi.mock('@/app/admin/system-health/actions',()=>({}))
vi.mock('@/app/admin/system-health/internalJobPanel',()=>({internalJobPanel:async()=>null}))
import SystemHealthPage from '@/app/admin/system-health/page'
import { renderToStaticMarkup } from 'react-dom/server'
const status=async()=>renderToStaticMarkup(await SystemHealthPage())
import { runEdielDriftAlarms } from '@/lib/ediel/ops/driftAlarms'
import { runAlarmMail } from '@/lib/ediel/operations/alarmMail'

const companies = [A,B,C]
const check = () => runEdielDriftAlarms({environment:'test'})
const pending = async () => (await io.db.query(`select company_id,kind,recipient_email from gridex_ops_alarm_mail_queue_v1() order by company_id`)).rows
beforeAll(async()=>{
  io.db = await createAlarmMailDatabase(['20270102100000_ediel_actor_test_watch','20270120541400_supply_reception_alarm','20270120545000_actor_test_alarm_recipients',
    '20270120545100_alarm_delivery_recipient'])
  await seed(io.db,`
    insert into ediel_inbound_poll_runs(worker_id,environment,started_at) values ('local-196','test',now());
    ${companies.map((company,n)=>`
      insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,contrl_status,message_sent_at)
        values ('${id(100+n)}','${company}','test','outbound','PRODAT','Z03','sent','pending',now()-interval '2 days')
    `).join(';')}`)
},240_000)
afterAll(async()=>{ vi.unstubAllEnvs(); if(io.db&&!io.db.closed) await io.db.close() })

it('stänger den lokala databasen i 30 sekunder och hämtar väntande larm exakt en gång vid återstart',async()=>{
  expect(await check()).toMatchObject({created:3,failedWrites:0,unavailable:{}})
  const expected = companies.map(company=>({company_id:company,kind:'ack_overdue',recipient_email:company===A?DRIFT_A:DRIFT}))
  expect(await pending()).toEqual(expected)
  const snapshot = await io.db.dumpDataDir('none')
  await io.db.close()
  const start = performance.now()
  await expect(io.db.query('select 1')).rejects.toThrow()
  const unavailable = await status()
  expect(unavailable).toContain('Systemstatus kunde inte läsas från databasen')
  expect(unavailable).not.toContain('Inga öppna launch-fel')
  const outage = await check()
  expect(Object.keys(outage.unavailable)).toHaveLength(5)
  await expect(runAlarmMail()).rejects.toThrow()
  expect(io.deliver).not.toHaveBeenCalled()
  await sleep(30_000)
  expect(performance.now()-start).toBeGreaterThanOrEqual(30_000)
  await expect(io.db.query('select 1')).rejects.toThrow()
  io.db = new PGlite({loadDataDir:snapshot,extensions:{btree_gist}})
  const restored = await status()
  expect(restored).not.toContain('Systemstatus kunde inte läsas från databasen')
  expect(restored).toContain('Fel på servern')
  expect(await pending()).toEqual(expected)
  expect(await check()).toMatchObject({created:0,failedWrites:0,unavailable:{}})
  expect(await runAlarmMail()).toMatchObject({queued:3,failed:0,withoutRecipient:0})
  expect(await runAlarmMail()).toMatchObject({queued:0,failed:0,withoutRecipient:0})
  expect(await pending()).toEqual([])
  expect((await io.db.query('select company_id,to_email,status,attempts from tenant_email_outbox order by company_id')).rows)
    .toEqual(expected.map(row=>({company_id:row.company_id,to_email:row.recipient_email,status:'sent',attempts:0})))
  const deliveries = io.deliver.mock.calls.map(([mail])=>mail)
  expect(deliveries.map(mail=>mail.to).sort()).toEqual([DRIFT_A,DRIFT,DRIFT].sort())
  expect(new Set(deliveries.map(mail=>mail.idempotencyKey)).size).toBe(3)
},150_000)
