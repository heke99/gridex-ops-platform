// r4456: 14.5
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { APPROVER, PLATFORM_ADMIN, CLIENT_A as A, CLIENT_B as B, GRIDEX, seed } from './helpers/newBusinessGateDatabase'
import { renderToStaticMarkup } from 'react-dom/server'
import { callNative } from './helpers/twoTenantNativeSql'

let db: PGlite
let actor = APPROVER
const scan = vi.hoisted(() => vi.fn(async () => ({ issues: 0 })))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect(path: string) { throw new Error(path) } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/analytics/dataQuality', () => ({ scanCompanyDataQuality: scan }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null } }) },
    rpc: (name: string, args: Record<string, unknown>) => callNative(db, { role: 'authenticated', userId: actor }, name, args),
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: (name: string, args: Record<string, unknown>) => client.rpc(name, args),
} }))
const client = pgliteServiceClient(() => db)
const daily = 'analytics/daily', monthly = 'analytics/monthly', forecast = 'forecast/run'
const quality = 'data-quality/scan', metering = 'metering/deadline'
const claimName = 'gridex_internal_job_claim_v1'
const finishName = 'gridex_internal_job_finish_v1'
const watchName = 'gridex_internal_job_watch_v1'
const clock = '2027-03-29T11:00:00Z' // efter övergången till sommartid, måndag
const claim = (company = A, job = daily, extra = {}) => client.rpc(claimName, {
  p_company_id: company, p_job: job, p_at: clock, p_mode: 'scheduled', ...extra,
})
type Claim = { token: string, periods: { day: string, dueAt: string, current: boolean }[] }
async function take(company = A, job = daily, extra = {}) {
  const { data,error } = await claim(company,job,extra)
  expect(error).toBeNull()
  return data as Claim
}
async function finish(company: string, job: string, token: string, day: string, success: boolean) {
  return client.rpc(finishName, {
    p_company_id: company, p_job: job, p_token: token, p_period: day, p_success: success,
  })
}
async function calendar(job: string, at = clock) {
  return (await db.query<{ day: string, due: string }>(`select period::text as day,
    to_char(due_at at time zone 'UTC','YYYY-MM-DD HH24:MI') as due
    from gridex_internal_jobs.calendar_v1($1,$2) order by period`,[job,at])).rows
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(addProductionConstraints())
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db,'20270120544000_internal_job_periods')
  await seed(db,`
    insert into auth.users(id,email_confirmed_at) values ('${APPROVER}',now()),('${PLATFORM_ADMIN}',now());
    insert into user_profiles(id,user_status) values ('${APPROVER}','active'),('${PLATFORM_ADMIN}','active');
    insert into admin_users(user_id,role,is_active) values ('${APPROVER}','super_admin',true),('${PLATFORM_ADMIN}','platform_admin',true);
    insert into companies(id,name,status,created_at) values
      ('${A}','Uppdrag A','active','2026-01-01'),('${B}','Uppdrag B','onboarding','2026-01-01'),
      ('${GRIDEX}','Gridex elhandel','active','2026-01-01');`)
},180000)
beforeEach(async () => {
  await db.exec(`delete from gridex_internal_jobs.periods;
    delete from automation_locks where lock_key like 'internal-job:%';
    delete from ediel_drift_alarms where alarm_kind='internal_job_missed';
    update gridex_internal_jobs.tracking set since='2027-03-27T00:00:00Z'`)
})
afterAll(async () => { await db?.close() })

it('begränsar perioderna per jobb och följer svensk kl 09 över båda tidsomställningarna', async () => {
  expect((await calendar(daily)).map(row => row.day)).toHaveLength(36)
  expect((await calendar(quality))[0].day).toBe('2027-03-22')
  expect((await calendar(monthly)).map(row => row.day)).toEqual(['2027-01-01','2027-02-01','2027-03-01'])
  expect((await calendar(forecast)).map(row => row.day)).toEqual(['2027-03-29'])
  expect(await calendar(forecast,'2027-03-29T04:04:59Z')).toHaveLength(0)
  expect((await calendar(metering,'2027-03-28T07:00Z')).map(row => row.due)).toEqual(['2027-03-27 08:00','2027-03-28 07:00'])
  expect((await calendar(metering,'2027-10-31T08:00Z')).map(row => row.due)).toEqual(['2027-10-30 07:00','2027-10-31 08:00'])
  expect((await calendar(metering,'2027-10-31T07:59Z')).map(row => row.day)).toEqual(['2027-10-30'])
})

it('tar högst en lucka före dagens period och behåller den tidigare luckan vid delvis fel', async () => {
  for (const id of [A,B,GRIDEX]) {
    const { periods,token } = await take(id)
    expect(periods.map(p => p.day)).toEqual(['2027-03-27','2027-03-29'])
    expect((await take(id)).periods).toEqual([])
    for (const p of periods) expect((await finish(id,daily,token,p.day,p.current || id !== A)).data).toBe(true)
  }
  expect((await take(A)).periods.map(p => p.day)).toEqual(['2027-03-27'])
  expect((await take(B)).periods.map(p => p.day)).toEqual(['2027-03-28'])
  expect((await take(GRIDEX)).periods.map(p => p.day)).toEqual(['2027-03-28'])
})

it('återtar samma mätdygn efter avbrott och nekar gammalt kvitto samt fel bolag', async () => {
  const first = await take(A,metering)
  expect(first.periods.map(p => p.day)).toEqual(['2027-03-28','2027-03-29'])
  await db.query("update automation_locks set locked_at=now()-interval '6 hours',expires_at=now()-interval '5 hours' where company_id=$1",[A])
  const next = await take(A,metering,{ p_mode:'watch' })
  expect(next.periods.map(p => p.day)).toEqual(['2027-03-28'])
  for (const [id,token] of [[A,first.token],[B,next.token]]) {
    expect((await finish(id,metering,token,'2027-03-28',true)).data).toBe(false)
  }
  expect((await finish(A,metering,next.token,'2027-03-28',true)).data).toBe(true)
  expect((await take(A,metering)).periods.map(p => p.day)).toEqual(['2027-03-29'])
})

it('larmar efter mer än 24 timmar en gång per jobb och bolag och släcker bara rätt larm', async () => {
  const watch = async (at: string) => {
    const result = await client.rpc(watchName,{ p_at:at })
    expect(result.error).toBeNull()
    return result.data
  }
  const alarms = async () => (await db.query<{ company_id: string }>(`select company_id from ediel_drift_alarms
    where alarm_kind='internal_job_missed' and details->>'job'='analytics/daily' and status='open' order by company_id`)).rows
  await watch('2027-03-28T03:45Z')
  expect(await alarms()).toEqual([])
  await watch('2027-03-28T03:46Z')
  await watch('2027-03-28T03:47Z')
  expect((await alarms()).map(r => r.company_id)).toEqual([GRIDEX,A,B])
  const { token } = await take(A,daily,{ p_mode:'watch' })
  expect((await finish(A,daily,token,'2027-03-27',true)).data).toBe(true)
  await watch('2027-03-28T03:48Z')
  expect((await alarms()).map(r => r.company_id)).toEqual([GRIDEX,B])
})

it('startar inte tidigare än införande eller bolagets egen start och nekar pausat bolag', async () => {
  await db.exec(`update gridex_internal_jobs.tracking set since='2027-03-28T10:00Z'`)
  expect((await take(A)).periods.map(p => p.day)).toEqual(['2027-03-29'])
  await seed(db,`update companies set created_at='2027-03-29T10:00Z' where id='${B}';
    update companies set status='paused' where id='${GRIDEX}'`)
  try {
    expect((await take(B)).periods).toEqual([])
    expect((await claim(GRIDEX)).error?.code).toBe('55000')
  } finally { await seed(db,`update companies set created_at='2026-01-01' where id='${B}';
    update companies set status='active' where id='${GRIDEX}'`) }
})

it('kräver global superadmin, skäl och tillåten period vid omstart, loggar i rätt bolag', async () => {
  const args = { p_company_id:A,p_job:daily,p_mode:'manual',p_period:'2027-03-28',p_reason:'Test av omstart',p_actor_user_id:APPROVER,p_at:clock }
  expect((await callNative(db,{role:'authenticated',userId:APPROVER},claimName,args)).error?.code).toBe('42501')
  expect((await claim(A,daily,{...args,p_actor_user_id:PLATFORM_ADMIN})).error?.code).toBe('42501')
  expect((await claim(A,daily,{...args,p_reason:' '})).error?.code).toBe('22023')
  expect((await claim(A,daily,{...args,p_period:'2027-02-21'})).error?.code).toBe('22023')
  expect((await claim(A,daily,{...args,p_job:forecast})).error?.code).toBe('22023')
  expect((await take(A,daily,args)).periods.map(p=>p.day)).toEqual(['2027-03-28'])
  expect((await db.query(`select company_id,actor_user_id,metadata->>'reason' reason from audit_logs
    where action='internal_job_restart'`)).rows).toEqual([{company_id:A,actor_user_id:APPROVER,reason:args.p_reason}])
})

it('visar omstart för superadmin och kör bara den valda perioden med begärt skäl', async () => {
  const { internalJobPanel } = await import('@/app/admin/system-health/internalJobPanel')
  const { restartInternalJob } = await import('@/app/admin/system-health/restartInternalJob')
  const date = (await db.query<{ day: string }>(`select ((now() at time zone 'Europe/Stockholm')::date-1 )::text as day`)).rows[0].day
  const form = new FormData()
  form.set('job',quality)
  form.set('period',date)
  form.set('reason','Kontroll efter avbrott')
  actor = PLATFORM_ADMIN
  expect(await internalJobPanel(actor,A)).toBeNull()
  expect(await restartInternalJob(A,null,form)).toMatchObject({ ok:false })
  expect(scan).not.toHaveBeenCalled()
  actor = APPROVER
  const page = async () => renderToStaticMarkup(await internalJobPanel(actor,A))
  expect(await page()).toContain('Starta om')
  expect(await restartInternalJob(A,null,form)).toMatchObject({ ok:true })
  expect(scan.mock.calls).toEqual([[A,date.slice(0,7)+'-01']])
  expect((await db.query('select company_id,job,period::text from gridex_internal_jobs.periods where succeeded_at is not null')).rows)
    .toEqual([{company_id:A,job:quality,period:date}])
  expect(await page()).toContain(date)
  expect(renderToStaticMarkup(await internalJobPanel(actor,B))).not.toContain('Senast klar '+date)
  actor = ''
  await expect(restartInternalJob(A,null,form)).rejects.toThrow('/login')
})
