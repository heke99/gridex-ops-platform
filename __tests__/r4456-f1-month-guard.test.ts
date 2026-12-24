// r4456: F1
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('binder beredningen till rätt månad, bolag och aktiv låsinnehavare', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role service_role; create role authenticated; create role anon;
      create table public.automation_locks(company_id uuid, lock_key text, lock_token uuid, expires_at timestamptz);
      create table public.billing_automation_runs(company_id uuid, period_month text, status text, id uuid, lock_key text, lock_token uuid, created_at timestamptz default clock_timestamp());
      grant select on public.automation_locks,public.billing_automation_runs to service_role;
      set check_function_bodies=on;`)
    await db.exec(readFileSync('supabase/migrations/20270120000001_billing_month_preparation_guard.sql','utf8'))
    const id = (n: number) => '49000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const allowed = async (tenant: number, run: number | null = null, token = tenant + 10) =>
      (await db.query<{ ok: boolean }>("select public.gridex_billing_month_ready_v1($1,'2026-11',$2,$3) ok", [id(tenant), id(token), run && id(run)])).rows[0].ok
    for (const n of [1,2,3]) {
      await db.query("insert into automation_locks values ($1,$2,$3,now()+interval '1 hour')", [id(n), 'billing-monthly-prepare:'+id(n)+':2026-11', id(n+10)])
    }
    await db.exec(`insert into billing_automation_runs select company_id,'2026-10','failed',gen_random_uuid(),lock_key,lock_token from automation_locks`)
    const insert = async (status: string, run: number) => db.query(`insert into billing_automation_runs select company_id,'2026-11',$1,$2,lock_key,lock_token from automation_locks where company_id=$3`, [status,id(run),id(1)])
    await insert('running',21)
    expect(await Promise.all([allowed(1), allowed(2), allowed(3)])).toEqual([false,true,true])
    expect(await allowed(1,21)).toBe(true)
    expect(await allowed(1,21,12)).toBe(false)
    expect(await allowed(2,21)).toBe(false)
    await db.exec("update billing_automation_runs set status='failed' where status='running'")
    expect(await allowed(1)).toBe(false)
    expect(await allowed(1,21)).toBe(false)
    await insert('completed',22)
    expect(await allowed(1)).toBe(true)
    await db.exec("update automation_locks set expires_at=now()")
    expect(await allowed(1)).toBe(false)
    await db.exec('set role authenticated')
    await expect(allowed(1)).rejects.toMatchObject({code:'42501'})
  } finally { await db.close() }
}, 30_000)
