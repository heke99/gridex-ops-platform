// r4456: 11.8, SV.15, C04
// Två körningar får samma källäge innan någondera hinner skriva. Verklig uppdatering,
// lagringsadapter och SQL i PGlite. Nätet ersätts av ett lokalt felsvar.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: rpc.run } }))

import { refreshCrlSources, supabaseCrlSnapshotStore } from '@/lib/ediel/security/crl/crlRefresh'

const db = new PGlite()
const id = (n: number) => `81000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companies = [id(1), id(2), id(3)] // Alfa, Beta och Gridex El
const host = 'crl.synthetic.example.invalid'
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
const sql = async <T>(query: string, values: unknown[] = []) => (await db.query<T>(query, values)).rows
const failures = (source: string) => sql<{ id: string; code: string; previous_snapshot_id: string | null }>(
  'select id,code,previous_snapshot_id from gridex_certificate_trust.crl_fetch_alarms where source_id=$1 order by failed_at', [source])
const record = async (source: string, time: string, code = 'crl_http_status') =>
  (await sql<{ id: string }>('select public.gridex_ediel_crl_fetch_failure_record_v1($1,$2,$3) id', [source, code, time]))[0].id

beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select false $$;
    set check_function_bodies = on`)
  for (const name of [
    '20260930163734_ediel_versioned_certificate_trust_authority_v1',
    '20261208810000_ediel_trust_four_eyes_and_crl_snapshots',
    '20261213310000_ediel_crl_sources_ldap_cdp',
    '20261228200000_ediel_crl_refresh_due_times',
    '20270120541800_ediel_crl_refresh_overlap',
  ]) await db.exec(migration(name))

  for (const [n, company] of companies.entries()) {
    await sql('insert into public.companies values($1)', [company])
    await sql(`insert into gridex_certificate_trust.authority_versions(id,company_id,environment,receiver_ediel_id,
      register_version,original_reference,original_sha256,legal_authority_reference,process_authority_reference,
      owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
      values ($1,$2,'test','21660','1','synthetic',repeat('a',64),'L','P','O','2026-01-01','2099-01-01',
        '["synthetic"]','["test"]','[]','["test"]','synthetic')`, [id(10 + n), company])
    for (const k of [20, 30]) {
      await sql(`insert into gridex_certificate_trust.crl_sources(id,authority_version_id,company_id,url) values($1,$2,$3,$4)`,
        [id(k + n), id(10 + n), company, 'https://' + host + '/' + k + '.crl'])
    }
  }

  rpc.run.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'gridex_ediel_crl_sources_v1') {
      return { data: (await sql<{ sources: unknown }>('select public.gridex_ediel_crl_sources_v1() sources'))[0].sources, error: null }
    }
    if (name !== 'gridex_ediel_crl_fetch_failure_record_v1') throw Error('unexpected RPC')
    return { data: await record(String(args.p_source_id), String(args.p_failed_at), String(args.p_code)), error: null }
  })
}, 30_000)
afterAll(async () => { await db.close() })

it('två samtidiga körningar sparar ett larm per källa även när tre bolag delar adress', async () => {
  const store = supabaseCrlSnapshotStore()
  let arrived = 0
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  const fetch = vi.fn(async () => {
    if (++arrived === 2) release()
    await ready
    return new Response(null, { status: 503 })
  })
  const run = (now: string) => refreshCrlSources({ store, fetch, now: new Date(now), allowedHosts: [host] })
  await db.exec('set role service_role')
  try {
    expect(await Promise.all([run('2027-01-01T04:59:59Z'), run('2027-01-01T05:00:00Z')]))
      .toEqual([{ refreshed: 0, failed: 6 }, { refreshed: 0, failed: 6 }])
  } finally { await db.exec('reset role') }
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(rpc.run.mock.calls.filter(([name]) => name === 'gridex_ediel_crl_fetch_failure_record_v1')).toHaveLength(12)
  const rows = await sql(`select source_id,company_id,code from gridex_certificate_trust.crl_fetch_alarms order by source_id`)
  expect(rows).toEqual([20, 30].flatMap(k => companies.map((company_id, n) => ({
    source_id: id(k + n), company_id, code: 'crl_http_status',
  }))))
})

it('räknar en rullande timme för källan även med omvänd skrivordning och olika felkoder', async () => {
  const source = id(20), before = await failures(source)
  await db.exec('set role service_role')
  try {
    const first = await record(source, '2027-01-02T04:59:59Z')
    expect(await record(source, '2027-01-02T04:59:58Z')).toBe(first)
    expect(await record(source, '2027-01-02T05:59:58.999Z', 'crl_store_failed')).toBe(first)
    expect(await record(source, '2027-01-02T05:59:59Z')).not.toBe(first)
  } finally { await db.exec('reset role') }
  expect(await failures(source)).toHaveLength(before.length + 2)
})

it('en ny sparad lista tillåter genast ett nytt larm och tidigare larm är oförändrade', async () => {
  const source = id(21), before = await failures(source)
  await db.exec('set role service_role')
  try {
    await db.exec('begin')
    const first = await record(source, '2027-01-03T08:00:00Z')
    const pem = '-----BEGIN X509 CRL-----synthetic'
    const save = () => sql(`select public.gridex_ediel_crl_snapshot_record_v1($1,$2,encode(sha256(convert_to($2,'UTF8')),'hex'),
      '2027-01-03T07:00Z','2027-01-03T08:02Z','2027-01-03T08:01Z')`, [source, pem])
    await save()
    const listed = await sql("select entry->>'lastFailureAt' last_failure from jsonb_array_elements(public.gridex_ediel_crl_sources_v1()) entry where entry->>'sourceId' = $1", [source])
    expect(listed).toEqual([{ last_failure: null }])
    const second = await record(source, '2027-01-03T08:02:00Z')
    expect(second).not.toBe(first)
    await save() // Samma lista igen ska inte börja en ny larmperiod.
    expect(await record(source, '2027-01-03T08:03:00Z')).toBe(second)
    await db.exec('commit')
  } finally { await db.exec('reset role') }
  const after = await failures(source)
  expect(after.slice(0, -2)).toEqual(before)
  expect(after.at(-2)?.previous_snapshot_id).toBeNull()
  expect(after.at(-1)?.previous_snapshot_id).toEqual(expect.any(String))
})

it('ogiltig kod, saknad källa och obehörig anropare kan inte skriva ens under pågående timme', async () => {
  const source = id(22), before = await failures(source)
  await db.exec('set role service_role')
  try {
    await expect(record(id(99), '2027-01-01T05:01:00Z')).rejects.toMatchObject({ code: 'P0002' })
    await expect(record(source, '2027-01-01T05:01:00Z', 'ogiltigt')).rejects.toMatchObject({ code: '23514' })
  } finally { await db.exec('reset role') }
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role)
    try { await expect(record(source, '2027-01-01T05:01:00Z')).rejects.toMatchObject({ code: '42501' }) }
    finally { await db.exec('reset role') }
  }
  expect(await failures(source)).toEqual(before)
})

it('bara tjänsterollen får anropa den interna skrivningen och omslaget', async () => {
  for (const fn of ['gridex_certificate_trust.crl_fetch_failure_record_v1', 'public.gridex_ediel_crl_fetch_failure_record_v1']) {
    expect(await sql(`select rolname,has_function_privilege(rolname,$1,'EXECUTE') as allowed from pg_roles
      where rolname in ('service_role','anon','authenticated','gridex_ediel_certificate_authority_owner') order by rolname`, [fn + '(uuid,text,timestamptz)']))
      .toEqual([
        { rolname: 'anon', allowed: false },
        { rolname: 'authenticated', allowed: false },
        { rolname: 'gridex_ediel_certificate_authority_owner', allowed: false },
        { rolname: 'service_role', allowed: true },
      ])
  }
})

it('avbryter om skrivarens tidigare funktion har ändrats', async () => {
  await expect(db.exec(migration('20270120541800_ediel_crl_refresh_overlap'))).rejects.toThrow('ediel_crl_failure_prerequisite_changed')
})
