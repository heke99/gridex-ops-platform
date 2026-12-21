// Plan §11 owner decisions 2026-12-20: migration 20261222811000 replaces
// gridex_register_contract_facility_values_v1 (810000 applied first, as in production).
// Two companies, synthetic ids and synthetic GSRNs; the permission helper is stubbed on one
// grants table. Checked:
//   * decision 1: a grid-owner verified value (site or metering point) and a value after
//     signing are overwritten only with a confirmation of the exact stored value and the
//     same protections; audited with the reason; a facility id of another site stays refused;
//   * decision 2: the facility id is copied into an empty meter_point_id only when it is a
//     valid Swedish GSRN; a meter_point_id of another metering point is refused; a different
//     meter_point_id follows the confirm flow; idempotent; company-bound.
// 812000 (verification reset) is applied on top; its own effects are proved in
// contract-facility-overwrite-resets-verification-sql.test.ts.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const MIGRATIONS = [
  'supabase/migrations/20261222810000_contract_send_facility_write_back.sql',
  'supabase/migrations/20261222811000_contract_facility_confirmed_overwrite.sql',
  // 812000 replaces the function again (verification reset); the 811000 behaviour below is unchanged.
  'supabase/migrations/20261222812000_contract_facility_overwrite_resets_verification.sql',
]
const A = 'a4000000-0000-4000-8000-00000000000a'
const B = 'b4000000-0000-4000-8000-00000000000b'
const staffA = 'a4000000-0000-4000-8000-000000000001'
const staffB = 'b4000000-0000-4000-8000-000000000002'
const custA = 'a4000000-0000-4000-8000-0000000000c1'
const custB = 'b4000000-0000-4000-8000-0000000000c2'
const siteA = 'a4000000-0000-4000-8000-000000000051'
const siteA2 = 'a4000000-0000-4000-8000-000000000052'
const siteB = 'b4000000-0000-4000-8000-000000000053'
const pointA = 'a4000000-0000-4000-8000-0000000000e1'
const pointA2 = 'a4000000-0000-4000-8000-0000000000e2'
const pointB = 'b4000000-0000-4000-8000-0000000000e3'
const contractA = 'a4000000-0000-4000-8000-0000000000d1'
const contractB = 'b4000000-0000-4000-8000-0000000000d2'
// Synthetic GSRNs with a valid GS1 check digit (prefix 735999).
const G1 = '735999000000000013'
const G2 = '735999000000000020'
const G3 = '735999000000000037'
const BAD_CHECK = '735999000000000019'

const base = `
  do $roles$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $roles$;
  create table public.grants(user_id uuid, company_id uuid, permission text);
  create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
    returns boolean language sql stable as $$ select exists(select from public.grants g
      where g.user_id = p_actor_user_id and g.company_id = p_company_id and g.permission = p_permission) $$;
  create function public.gridex_normalize_facility_id(p_value text) returns text language sql immutable
    as $$ select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;
  create table public.customer_contracts(id uuid primary key, company_id uuid, customer_id uuid, status text,
    signed_at timestamptz, site_id uuid, customer_site_id uuid, metering_point_id uuid);
  create table public.customer_sites(id uuid primary key, company_id uuid, customer_id uuid, facility_id text,
    normalized_facility_id text generated always as (public.gridex_normalize_facility_id(facility_id)) stored,
    grid_owner_id uuid, grid_area_code text, price_area_code text, facility_data_status text not null default 'unverified',
    facility_data_verified_at timestamptz, metadata jsonb not null default '{}', updated_at timestamptz, updated_by uuid);
  create table public.metering_points(id uuid primary key, company_id uuid, site_id uuid, customer_site_id uuid,
    meter_point_id text, site_facility_id text, grid_area_code text, price_area_code text,
    verification_status text not null default 'pending', facility_data_status text not null default 'unverified',
    facility_data_verified_at timestamptz, metadata jsonb not null default '{}', updated_at timestamptz, updated_by uuid);
  create unique index metering_points_company_meter_point_uk on public.metering_points (company_id, meter_point_id)
    where company_id is not null and meter_point_id is not null;
  create table public.facility_data_quality_issues(id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_id uuid, customer_site_id uuid, metering_point_id uuid, customer_application_id uuid, grid_owner_id uuid,
    issue_type text not null, status text not null default 'open', severity text not null default 'blocking',
    facility_id text, ediel_metering_point_id text, grid_area_code text, price_area text,
    source text not null default 'system', source_actor_id uuid, source_error_code text, source_error_text text,
    recommended_action text not null, retry_allowed boolean not null default false,
    next_readiness_required boolean not null default true, metadata jsonb not null default '{}',
    created_at timestamptz not null default now(), resolved_at timestamptz, resolved_by uuid);
  create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid,
    actor_type text not null, system_actor text, entity_type text not null, entity_id text not null, action text not null,
    old_values jsonb, new_values jsonb, metadata jsonb, request_id text not null, correlation_id text not null,
    resource_type text not null, resource_id text, previous_status text, new_status text);
  create table public.grid_owner_information_requests(id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_site_id uuid, status text, facility_verification_status text, facility_id text, metering_point_id text,
    grid_area_code text, price_area text);
  create table public.customer_site_resolution(id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_site_id uuid, resolution_status text, grid_area_code text, price_area text, result_snapshot jsonb not null default '{}');
  create table public.customer_info_requests(id uuid primary key default gen_random_uuid(), company_id uuid not null,
    site_id uuid, verified_payload jsonb not null default '{}');
`

let db: PGlite

async function reset() {
  await db.exec(`
    truncate public.grants, public.customer_contracts, public.customer_sites, public.metering_points,
      public.facility_data_quality_issues, public.audit_logs;
    insert into public.grants values ('${staffA}', '${A}', 'contracts.write'), ('${staffB}', '${B}', 'contracts.write');
    insert into public.customer_sites(id, company_id, customer_id) values
      ('${siteA}', '${A}', '${custA}'), ('${siteA2}', '${A}', '${custA}'), ('${siteB}', '${B}', '${custB}');
    insert into public.metering_points(id, company_id, site_id, customer_site_id) values
      ('${pointA}', '${A}', '${siteA}', '${siteA}'), ('${pointA2}', '${A}', '${siteA2}', '${siteA2}'),
      ('${pointB}', '${B}', '${siteB}', '${siteB}');
    insert into public.customer_contracts values
      ('${contractA}', '${A}', '${custA}', 'pending_signature', null, '${siteA}', '${siteA}', '${pointA}'),
      ('${contractB}', '${B}', '${custB}', 'draft', null, '${siteB}', null, '${pointB}');
  `)
}

type Entry = Record<string, unknown>
type Result = { ok: boolean; code?: string; changed: Entry[]; conflicts: Entry[]; refused: Entry[]; issue_id: string | null }

async function register(values: Record<string, string | null>, opts: { company?: string; customer?: string; contract?: string; actor?: string; confirm?: string | null } = {}): Promise<Result> {
  const { rows } = await db.query<{ r: Result }>(
    'select public.gridex_register_contract_facility_values_v1($1, $2, $3, $4, $5::jsonb, $6) as r',
    [opts.company ?? A, opts.customer ?? custA, opts.contract ?? contractA, opts.actor ?? staffA, JSON.stringify(values), opts.confirm ?? null],
  )
  return rows[0].r
}

const site = async (id = siteA) => (await db.query<Entry>('select * from public.customer_sites where id = $1', [id])).rows[0]
const point = async (id = pointA) => (await db.query<Entry>('select * from public.metering_points where id = $1', [id])).rows[0]
const audits = async () => (await db.query<Entry>('select company_id, action, old_values, new_values, metadata from public.audit_logs order by action')).rows
const issues = async () => (await db.query<Entry>('select * from public.facility_data_quality_issues order by created_at')).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  for (const file of MIGRATIONS) await db.exec(readFileSync(file, 'utf8'))
})
afterAll(async () => { await db.close() })
beforeEach(reset)

describe('gridex_is_valid_swedish_facility_id_v1', () => {
  it('accepts 18-digit 735999 GSRNs with a valid check digit only', async () => {
    const check = async (value: string | null) =>
      (await db.query<{ ok: boolean }>('select public.gridex_is_valid_swedish_facility_id_v1($1) as ok', [value])).rows[0].ok
    expect(await check(G1)).toBe(true)
    expect(await check('735 999-000 000 000 013')).toBe(true)
    expect(await check(BAD_CHECK)).toBe(false)
    expect(await check('735998000000000014')).toBe(false)
    expect(await check('73599900000000001')).toBe(false)
    expect(await check('OLD-111111')).toBe(false)
    expect(await check(null)).toBe(false)
  })
})

describe('decision 1: confirmed overwrite of grid-owner verified values and after signing', () => {
  it('a verified site value is a protected conflict and is overwritten only when confirmed; audited with the reason', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G1}', price_area_code = 'SE3', facility_data_status = 'verified' where id = '${siteA}'`)
    const sent = await register({ facility_id: G2, price_area_code: 'SE4' })
    expect(sent.refused).toEqual([])
    expect(sent.conflicts).toEqual([
      { field: 'facility_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] },
      { field: 'price_area_code', stored: 'SE3', entered: 'SE4', protections: ['grid_owner_verified'] },
    ])
    expect(await site()).toMatchObject({ facility_id: G1, price_area_code: 'SE3' })

    const confirmed = await register({ facility_id: G2, price_area_code: 'SE4' }, { confirm: sent.issue_id })
    expect(confirmed.conflicts).toEqual([])
    expect(confirmed.changed).toContainEqual(expect.objectContaining({
      field: 'facility_id', target: 'site', from: G1, to: G2, confirmed: true,
      reason: 'confirmed overwrite of verified value', protections: ['grid_owner_verified'],
    }))
    expect(await site()).toMatchObject({ facility_id: G2, price_area_code: 'SE4', updated_by: staffA })
    expect((await issues())[0]).toMatchObject({ status: 'resolved', resolved_by: staffA })
    const registered = (await audits()).find((a) => a.action === 'contract_facility_values.registered')
    expect(registered).toMatchObject({ company_id: A })
    expect(registered?.old_values).toMatchObject({ facility_id: G1, price_area_code: 'SE3' })
    expect(registered?.new_values).toMatchObject({ facility_id: G2, price_area_code: 'SE4' })
    expect((registered?.metadata as Entry).reason).toBe('confirmed overwrite of verified value')
  })

  it('after signing a different value needs confirmation and is audited "after signing"', async () => {
    await db.exec(`update public.customer_sites set grid_area_code = 'STH' where id = '${siteA}';
      update public.customer_contracts set status = 'signed', signed_at = now() where id = '${contractA}'`)
    const sent = await register({ grid_area_code: 'MMO', price_area_code: 'SE4' })
    expect(sent.refused).toEqual([])
    expect(sent.conflicts).toEqual([{ field: 'grid_area_code', stored: 'STH', entered: 'MMO', protections: ['contract_signed'] }])
    // An empty value is still filled without confirmation.
    expect(sent.changed).toContainEqual(expect.objectContaining({ field: 'price_area_code', target: 'site', from: null, to: 'SE4' }))
    expect((await site()).grid_area_code).toBe('STH')

    const confirmed = await register({ grid_area_code: 'MMO' }, { confirm: sent.issue_id })
    expect(confirmed.changed).toContainEqual(expect.objectContaining({ field: 'grid_area_code', from: 'STH', to: 'MMO', reason: 'after signing' }))
    expect((await site()).grid_area_code).toBe('MMO')
    const metadata = (await audits()).filter((a) => a.action === 'contract_facility_values.registered').map((a) => (a.metadata as Entry).reason)
    expect(metadata).toContain('after signing')
  })

  it('a confirmation recorded before the value became verified (or the contract was signed) does not count', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G1}' where id = '${siteA}'`)
    const sent = await register({ facility_id: G2 })
    expect(sent.conflicts).toEqual([{ field: 'facility_id', stored: G1, entered: G2, protections: [] }])
    await db.exec(`update public.customer_sites set facility_data_verified_at = now() where id = '${siteA}'`)
    const stale = await register({ facility_id: G2 }, { confirm: sent.issue_id })
    expect(stale.conflicts).toEqual([{ field: 'facility_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] }])
    expect((await site()).facility_id).toBe(G1)
    // Staff see the new protection and confirm again.
    const again = await register({ facility_id: G2 }, { confirm: sent.issue_id })
    expect(again.conflicts).toEqual([])
    expect((await site()).facility_id).toBe(G2)
  })

  it('a verified metering point value is shown with its stored value and overwritten only when confirmed', async () => {
    await db.exec(`update public.metering_points set site_facility_id = 'GRID-999999', verification_status = 'verified' where id = '${pointA}'`)
    const sent = await register({ facility_id: 'NEW-222222' })
    expect(sent.refused).toEqual([])
    expect(sent.conflicts).toEqual([{ field: 'facility_id', stored: null, entered: 'NEW-222222', point_stored: 'GRID-999999', protections: ['grid_owner_verified'] }])
    expect((await site()).facility_id).toBeNull()
    const confirmed = await register({ facility_id: 'NEW-222222' }, { confirm: sent.issue_id })
    expect(confirmed.changed).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'facility_id', target: 'site', to: 'NEW-222222' }),
      expect.objectContaining({ field: 'facility_id', target: 'metering_point', from: 'GRID-999999', to: 'NEW-222222', reason: 'confirmed overwrite of verified value' }),
    ]))
    expect(await point()).toMatchObject({ site_facility_id: 'NEW-222222' })
  })

  it('a facility id used by another site of the company stays refused, also with a confirmation', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G3}' where id = '${siteA2}';
      update public.customer_sites set facility_id = '${G1}', facility_data_status = 'verified' where id = '${siteA}'`)
    const sent = await register({ facility_id: G3 })
    expect(sent.refused).toEqual([{ field: 'facility_id', stored: G1, entered: G3, reason: 'facility_id_used_by_other_site' }])
    expect(sent.conflicts).toEqual([])
    expect((await site()).facility_id).toBe(G1)
  })
})

describe('decision 2: facility id copied into meter_point_id', () => {
  it('fills an empty meter_point_id with a valid Swedish facility id (digits only); idempotent', async () => {
    const first = await register({ facility_id: '735 999 000 000 000 013' })
    expect(first.changed).toContainEqual({ field: 'meter_point_id', target: 'metering_point', from: null, to: G1, confirmed: false })
    expect(await point()).toMatchObject({ meter_point_id: G1, site_facility_id: '735 999 000 000 000 013' })
    const registered = (await audits()).find((a) => a.action === 'contract_facility_values.registered')
    expect((registered?.new_values as Entry).metering_point).toMatchObject({ meter_point_id: G1 })

    const again = await register({ facility_id: G1 })
    expect(again).toMatchObject({ ok: true, changed: [], conflicts: [], refused: [] })
    expect(await audits()).toHaveLength(1)
  })

  it('also fills meter_point_id when the site already had the same facility id', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G1}' where id = '${siteA}'`)
    const result = await register({ facility_id: G1 })
    expect(result.changed).toContainEqual(expect.objectContaining({ field: 'meter_point_id', to: G1 }))
    expect((await point()).meter_point_id).toBe(G1)
  })

  it('does not copy an invalid GSRN (wrong check digit or not 735999) and says why', async () => {
    const bad = await register({ facility_id: BAD_CHECK })
    expect(bad.refused).toEqual([{ field: 'meter_point_id', stored: null, entered: BAD_CHECK, reason: 'not_swedish_facility_id' }])
    expect((await site()).facility_id).toBe(BAD_CHECK)
    expect((await point()).meter_point_id).toBeNull()
  })

  it('refuses a meter_point_id another metering point of the company uses; another company does not count', async () => {
    await db.exec(`update public.metering_points set meter_point_id = '${G1}' where id = '${pointA2}';
      update public.metering_points set meter_point_id = '${G2}' where id = '${pointB}'`)
    const taken = await register({ facility_id: G1 })
    expect(taken.refused).toEqual([{ field: 'meter_point_id', stored: null, entered: G1, reason: 'meter_point_id_used_by_other_point' }])
    expect((await point()).meter_point_id).toBeNull()

    // G2 is used in company B only: company A may use it.
    await reset()
    await db.exec(`update public.metering_points set meter_point_id = '${G2}' where id = '${pointB}'`)
    const own = await register({ facility_id: G2 })
    expect(own.refused).toEqual([])
    expect((await point()).meter_point_id).toBe(G2)
    expect((await point(pointB)).meter_point_id).toBe(G2)
  })

  it('a different meter_point_id is a conflict confirmed together with the facility id', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G1}' where id = '${siteA}';
      update public.metering_points set meter_point_id = '${G1}', verification_status = 'verified' where id = '${pointA}'`)
    const sent = await register({ facility_id: G2 })
    expect(sent.conflicts).toEqual([
      { field: 'facility_id', stored: G1, entered: G2, protections: [] },
      { field: 'meter_point_id', stored: G1, entered: G2, protections: ['grid_owner_verified'] },
    ])
    expect((await point()).meter_point_id).toBe(G1)

    const confirmed = await register({ facility_id: G2 }, { confirm: sent.issue_id })
    expect(confirmed.conflicts).toEqual([])
    expect(confirmed.changed).toContainEqual(expect.objectContaining({
      field: 'meter_point_id', from: G1, to: G2, confirmed: true, reason: 'confirmed overwrite of verified value',
    }))
    expect(await point()).toMatchObject({ meter_point_id: G2 })
    expect((await site()).facility_id).toBe(G2)
  })

  it('with only the meter_point_id different, the facility id stays and meter_point_id waits for confirmation', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G2}' where id = '${siteA}';
      update public.metering_points set meter_point_id = '${G1}' where id = '${pointA}'`)
    const sent = await register({ facility_id: G2 })
    expect(sent.conflicts).toEqual([{ field: 'meter_point_id', stored: G1, entered: G2, protections: [] }])
    const confirmed = await register({ facility_id: G2 }, { confirm: sent.issue_id })
    expect(confirmed.changed).toContainEqual(expect.objectContaining({ field: 'meter_point_id', from: G1, to: G2 }))
    expect((await point()).meter_point_id).toBe(G2)
  })
})

describe('tenant binding (two companies)', () => {
  it('another company cannot write, confirm or see company A data', async () => {
    await db.exec(`update public.customer_sites set facility_id = '${G1}', facility_data_status = 'verified' where id = '${siteA}'`)
    const sent = await register({ facility_id: G2 })
    await expect(register({ facility_id: G2 }, { actor: staffB, confirm: sent.issue_id })).rejects.toThrow(/contract_facility_permission_denied/)
    await expect(register({ facility_id: G2 }, { company: B, actor: staffB, confirm: sent.issue_id })).rejects.toThrow(/contract_facility_contract_not_found/)
    expect(await register({ facility_id: G3 }, { company: B, customer: custB, contract: contractB, actor: staffB, confirm: sent.issue_id }))
      .toEqual({ ok: false, code: 'confirmation_not_found' })
    expect((await site()).facility_id).toBe(G1)

    const own = await register({ facility_id: G3 }, { company: B, customer: custB, contract: contractB, actor: staffB })
    expect(own.changed.map((c) => `${c.target}:${c.field}`)).toEqual(['site:facility_id', 'metering_point:facility_id', 'metering_point:meter_point_id'])
    expect((await point(pointB)).meter_point_id).toBe(G3)
    expect((await point()).meter_point_id).toBeNull()
    expect((await audits()).filter((a) => a.company_id === B)).toHaveLength(1)
  })
})
