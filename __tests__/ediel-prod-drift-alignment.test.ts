// masterplan: R44.3 produktionsdrift — outbound_requests status och activate_customer_supply_v1 search_path
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261221110000_ediel_prod_drift_alignment.sql', 'utf8')
const legacy = `CHECK (status = ANY (ARRAY['queued'::text, 'prepared'::text, 'sent'::text, 'acknowledged'::text, 'failed'::text, 'cancelled'::text]))`
let db: PGlite

async function boot(constraint: string | null, searchPath: string) {
  db = new PGlite()
  await db.exec(`create table public.outbound_requests(id int primary key, status text not null default 'queued');
    create function public.activate_customer_supply_v1(p_company_id uuid, p_supplier_switch_request_id uuid, p_source_message_id uuid,
      p_actual_start_date date default null, p_actor_user_id uuid default null, p_idempotency_key text default null)
      returns int language sql set search_path to ${searchPath} as $$select 1$$;`)
  if (constraint) await db.exec(`alter table public.outbound_requests add constraint outbound_requests_status_check ${constraint}`)
}
const config = async () => (await db.query<{ c: string[] }>(
  "select proconfig c from pg_proc where proname='activate_customer_supply_v1'")).rows[0].c
const insert = (id: number, status: string) => db.query('insert into public.outbound_requests(id,status) values($1,$2)', [id, status])

describe('production drift alignment migration', () => {
  afterEach(async () => { await db?.close() })

  it('extends the production status check with waiting_attention and keeps validation, idempotently', async () => {
    await boot(legacy, 'public')
    await expect(insert(1, 'waiting_attention')).rejects.toMatchObject({ code: '23514' })
    await db.exec(migration)
    await db.exec(migration)
    await insert(1, 'waiting_attention')
    await insert(2, 'sent')
    await expect(insert(3, 'unknown')).rejects.toMatchObject({ code: '23514' })
    expect(await config()).toEqual(['search_path=pg_catalog'])
  })

  it('is a no-op on the canonical schema without the legacy check', async () => {
    await boot(null, 'pg_catalog')
    await db.exec(migration)
    expect((await db.query("select count(*)::int n from pg_constraint where conname='outbound_requests_status_check'")).rows[0]).toEqual({ n: 0 })
    expect(await config()).toEqual(['search_path=pg_catalog'])
  })

  it('stops on an unexpected legacy definition instead of guessing', async () => {
    await boot(`CHECK (status = ANY (ARRAY['queued'::text, 'sent'::text]))`, 'public')
    await expect(db.exec(migration)).rejects.toThrow(/outbound_requests_status_check_unexpected_definition/)
  })
})
