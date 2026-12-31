// In-memory inventory only. These rows are not certificate validation or permission to send.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const original = readFileSync(new URL('../supabase/migrations/20260613100000_actor_auto_readiness_certificates.sql', import.meta.url), 'utf8')
const change = readFileSync(new URL('../supabase/migrations/20270120679273_actor_certificate_date_refresh.sql', import.meta.url), 'utf8')
const rpc = 'select public.gridex_refresh_actor_certificate_statuses() as result'
const prior = (start: string, end: string) => {
  const from = original.indexOf(start)
  const to = original.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error('Missing certificate inventory predecessor')
  return original.slice(from, to)
}

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.platform_market_actors(id uuid primary key);
    create table public.platform_actor_send_readiness_v(
      actor_id uuid, ediel_id text, environment text, requires_certificate boolean, certificate_id uuid);
    ${prior('create table if not exists public.platform_actor_certificates', 'create table if not exists public.platform_actor_readiness_checks')}
    ${prior('create or replace function public.gridex_refresh_actor_certificate_statuses', '-- 6) Actor/route backfill')}
    revoke all on function public.gridex_refresh_actor_certificate_statuses(text) from public;
    grant execute on function public.gridex_refresh_actor_certificate_statuses(text) to service_role;
    insert into public.platform_actor_certificates(status) values ('mismatch');
  `)
  const snapshot = 'select to_jsonb(c) from public.platform_actor_certificates c'
  const before = (await db.query(snapshot)).rows
  await db.exec(change)
  expect((await db.query(snapshot)).rows).toEqual(before)
  expect((await db.query('select * from public.platform_actor_readiness_runs')).rows).toEqual([])
}, 30_000)

beforeEach(async () => { await db.exec("begin; set local timezone='Europe/Stockholm'; delete from public.platform_actor_certificates") })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })

it.each(['anon', 'authenticated'])('keeps the refresh unavailable to %s', async role => {
  await db.exec('set local role ' + role)
  await expect(db.query(rpc)).rejects.toMatchObject({ code: '42501' })
})

it('preserves all holds with both near and distant end dates, including after a retry', async () => {
  await db.exec(`
    insert into public.platform_actor_certificates(status, subject, fingerprint_sha256, valid_from, valid_to)
    select state, state, encode(sha256(convert_to(state || days, 'UTF8')), 'hex'), now()-interval '1 day', now()+days*interval '1 day'
    from unnest(array['missing','mismatch','invalid','unknown','expired']) state cross join unnest(array[15,150]) days;
    set local role service_role;`)
  for (let i = 0; i < 2; i++) {
    await db.query(rpc)
    await db.exec('reset role')
    const rows = await db.query<{ status: string; subject: string }>('select status, subject from public.platform_actor_certificates')
    expect(rows.rows).toHaveLength(10)
    for (const row of rows.rows) expect(row.status).toBe(row.subject)
    await db.exec('set local role service_role')
  }
})

const ago = "statement_timestamp() - interval '1 day'"
const later = "statement_timestamp() + interval '2 years'"
const fingerprint = "repeat('ab', 32)"
const cases = [
  ['not yet active', 'valid', "statement_timestamp()+interval '1 microsecond'", later, fingerprint, 'invalid'],
  ['starts now', 'valid', 'statement_timestamp()', later, fingerprint, 'valid'],
  ['missing start', 'valid', 'null', later, fingerprint, 'invalid'],
  ['missing end', 'valid', ago, 'null', fingerprint, 'invalid'],
  ['unbounded start', 'valid', "'-infinity'", later, fingerprint, 'invalid'],
  ['unbounded end', 'valid', ago, "'infinity'", fingerprint, 'invalid'],
  ['empty interval', 'valid', ago, ago, fingerprint, 'invalid'],
  ['inverted interval', 'valid', later, ago, fingerprint, 'invalid'],
  ['already expired', 'valid', ago, "statement_timestamp()-interval '1 microsecond'", fingerprint, 'expired'],
  ['exact end', 'valid', ago, 'statement_timestamp()', fingerprint, 'expired'],
  ['warning expires now', 'expires_soon', ago, 'statement_timestamp()', fingerprint, 'expired'],
  ['last microsecond', 'valid', ago, "statement_timestamp()+interval '1 microsecond'", fingerprint, 'expires_soon'],
  ['45 days', 'valid', ago, "statement_timestamp()+interval '1080 hours'", fingerprint, 'expires_soon'],
  ['more than 45 days', 'valid', ago, "statement_timestamp()+interval '1080 hours 1 microsecond'", fingerprint, 'valid'],
  ['existing warning', 'expires_soon', ago, later, fingerprint, 'expires_soon'],
  ['missing fingerprint', 'valid', ago, later, 'null', 'invalid'],
  ['blank fingerprint', 'valid', ago, later, "'   '", 'invalid'],
  ['broken fingerprint', 'valid', ago, later, "repeat('ab', 31)", 'invalid'],
  ['delimited fingerprint', 'valid', ago, later, "repeat('A1:', 31) || 'A1'", 'valid'],
]
it.each(cases)('%s even before the next directory lookup', async (_title, status, from, to, fp, expected) => {
  // One PostgreSQL statement gives the fixture and the RPC the same instant.
  await db.exec(`
    do $test$ begin
      insert into public.platform_actor_certificates(status, fingerprint_sha256, valid_from, valid_to, last_checked_at, next_check_at)
        values ('${status}', ${fp}, ${from}, ${to}, now()-interval '2 days', now()+interval '30 days');
      perform public.gridex_refresh_actor_certificate_statuses();
    end $test$;`)
  expect((await db.query('select status from public.platform_actor_certificates')).rows).toEqual([{ status: expected }])
})

it.each(['crlStatus', 'crl_status'])('preserves negative %s evidence, audit data and the pending lookup', async key => {
  await db.query(`insert into public.platform_actor_certificates(status, fingerprint_sha256, valid_from, valid_to, metadata, next_check_at)
    values ('valid', repeat('ab', 32), now()-interval '1 day', now()+interval '2 years', $1::jsonb, now())`,
    [JSON.stringify({ [key]: ' ReVoKeD ', original: true })])
  await db.query(rpc)
  expect((await db.query(`select status, last_checked_at, next_check_at = now() as pending,
    metadata->>'${key}' as crl, metadata->'original' as original from public.platform_actor_certificates`)).rows)
    .toEqual([{ status: 'invalid', last_checked_at: null, pending: true, crl: ' ReVoKeD ', original: true }])
})

it('keeps one placeholder per missing recipient and records each refresh without enabling any route', async () => {
  await db.exec(`
    with a as (insert into public.platform_market_actors values(gen_random_uuid()) returning id)
    insert into public.platform_actor_send_readiness_v select id,'70101','production',required,null
      from a cross join unnest(array[true,true,false]) required;
    set local role service_role;`)
  for (const count of [1, 0]) {
    const { rows } = await db.query<{ result: unknown }>(rpc)
    expect(rows[0].result).toMatchObject({ ok: true, missing_certificate_placeholders_created: count })
  }
  await db.exec('reset role')
  expect((await db.query('select ediel_id, status from public.platform_actor_certificates')).rows)
    .toEqual([{ ediel_id: '70101', status: 'missing' }])
  const runs = await db.query('select status, auto_enabled_count from public.platform_actor_readiness_runs')
  expect(runs.rows).toEqual(Array(2).fill({ status: 'completed', auto_enabled_count: 0 }))
})

it.each(['crlStatus', 'crl_status'])('applies every %s hold to both positive states without rewriting the evidence', async key => {
  const other = key === 'crlStatus' ? 'crl_status' : 'crlStatus'
  const holds = ['revoked', 'invalid', 'suspended', 'inactive', 'validation_failed', 'archived', 'deleted', 'mismatch', 'not_yet_valid']
  await db.query(`
    insert into public.platform_actor_certificates(subject, status, fingerprint_sha256, valid_from, valid_to, metadata,
        last_checked_at, next_check_at)
    select reason, state, encode(sha256(convert_to(reason || state, 'UTF8')), 'hex'), now()-interval '1 day',
      now()+interval '60 days', jsonb_build_object($2::text, ' ' || upper(reason) || ' ', $3::text, 'checked'),
      now(), now()+interval '7 days'
    from unnest($1::text[]) reason cross join unnest(array['valid','expires_soon']) state`, [holds, key, other])
  await db.query(rpc)
  const { rows } = await db.query(`select status, metadata->>'${key}' = ' ' || upper(subject) || ' ' as preserved,
    metadata->>'${other}' as unchanged from public.platform_actor_certificates`)
  expect(rows).toEqual(Array(2 * holds.length).fill({ status: 'invalid', preserved: true, unchanged: 'checked' }))
})

it('counts rechecks separately from actual changes and preserves every byte on an unchanged retry', async () => {
  await db.exec(`
    insert into public.platform_actor_certificates(status, fingerprint_sha256, valid_from, valid_to, updated_at, metadata)
    select state, encode(sha256(convert_to(state, 'UTF8')), 'hex'), now()-interval '1 day',
      now()+interval '60 days', now()-interval '2 days', '{"source":"original"}'
    from unnest(array['valid','expires_soon','mismatch','invalid','missing','unknown','expired']) state;
    insert into public.platform_actor_certificates(status, fingerprint_sha256, valid_from, valid_to, metadata)
      values ('valid',repeat('cd',32),now()-interval '1 day',now()+interval '2 days','{"source":"warning"}');`)
  const snapshot = 'select to_jsonb(c) from public.platform_actor_certificates c'
  const originals = snapshot + " where metadata->>'source'='original' order by id"
  const before = (await db.query(originals)).rows
  const run = async (changed: number) => {
    const { rows } = await db.query<{ result: { run_id: string } }>(rpc)
    const audit = await db.query(`select checked_certificate_count, metadata->'certificate_status_changes' as changes
      from public.platform_actor_readiness_runs where id=$1`, [rows[0].result.run_id])
    expect(audit.rows).toEqual([{ checked_certificate_count: 8, changes: changed }])
  }
  await run(1)
  expect((await db.query(originals)).rows).toEqual(before)
  const first = (await db.query(snapshot + ' order by id')).rows
  await run(0)
  expect((await db.query(snapshot + ' order by id')).rows).toEqual(first)
})

it('holds malformed metadata without replacing the original content', async () => {
  await db.exec(`insert into public.platform_actor_certificates(status, fingerprint_sha256, valid_from, valid_to, metadata)
      values ('valid',repeat('ab',32),now()-interval '1 day',now()+interval '2 years','["original"]');`)
  await db.query(rpc)
  expect((await db.query('select status, metadata from public.platform_actor_certificates')).rows)
    .toEqual([{ status: 'invalid', metadata: ['original'] }])
})
