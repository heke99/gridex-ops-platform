// Migration 20261222840000: the follow-up that 812000 opens when a verified value is
// overwritten is resolved, with audit, when the grid owner has confirmed the stored value:
// only for exactly that company, site and field, from each of the three places a confirmation
// is stored, at commit (after the same transaction has written the site), and never at the
// cost of the answer itself. Two companies, synthetic ids and GSRNs.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const MIGRATIONS = [
  'supabase/migrations/20261222810000_contract_send_facility_write_back.sql',
  'supabase/migrations/20261222811000_contract_facility_confirmed_overwrite.sql',
  'supabase/migrations/20261222812000_contract_facility_overwrite_resets_verification.sql',
  'supabase/migrations/20261222840000_close_grid_owner_followup_on_confirmation.sql',
]
const A = 'a5000000-0000-4000-8000-00000000000a'
const B = 'b5000000-0000-4000-8000-00000000000b'
const staffA = 'a5000000-0000-4000-8000-000000000001'
const staffB = 'b5000000-0000-4000-8000-000000000002'
const custA = 'a5000000-0000-4000-8000-0000000000c1'
const custB = 'b5000000-0000-4000-8000-0000000000c2'
const siteA = 'a5000000-0000-4000-8000-000000000051'
const siteB = 'b5000000-0000-4000-8000-000000000053'
const pointA = 'a5000000-0000-4000-8000-0000000000e1'
const pointB = 'b5000000-0000-4000-8000-0000000000e3'
const contractA = 'a5000000-0000-4000-8000-0000000000d1'
const contractA2 = 'a5000000-0000-4000-8000-0000000000d3'
const contractB = 'b5000000-0000-4000-8000-0000000000d2'
const ownerA = 'a5000000-0000-4000-8000-0000000000f1'
// Synthetic GSRNs with a valid GS1 check digit (prefix 735999).
const G1 = '735999000000000013'
const G2 = '735999000000000020'
const G3 = '735999000000000037'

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
    created_at timestamptz not null default clock_timestamp(), resolved_at timestamptz, resolved_by uuid,
    constraint fdqi_severity check (severity in ('info', 'warning', 'blocking')),
    constraint fdqi_status check (status in ('open', 'waiting_customer', 'waiting_grid_owner', 'waiting_superadmin', 'resolved', 'ignored')));
  create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid,
    actor_type text not null, system_actor text, entity_type text not null, entity_id text not null, action text not null,
    old_values jsonb, new_values jsonb, metadata jsonb, request_id text not null, correlation_id text not null,
    resource_type text not null, resource_id text, previous_status text, new_status text,
    created_at timestamptz not null default clock_timestamp());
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
      public.facility_data_quality_issues, public.audit_logs, public.grid_owner_information_requests,
      public.customer_site_resolution, public.customer_info_requests;
    insert into public.grants values ('${staffA}', '${A}', 'contracts.write'), ('${staffB}', '${B}', 'contracts.write');
    -- Both sites hold grid-owner verified data; both metering points are verified.
    insert into public.customer_sites(id, company_id, customer_id, facility_id, grid_owner_id, grid_area_code, price_area_code,
        facility_data_status, facility_data_verified_at) values
      ('${siteA}', '${A}', '${custA}', '${G1}', '${ownerA}', 'STH', 'SE3', 'verified', now()),
      ('${siteB}', '${B}', '${custB}', '${G1}', null, 'STH', 'SE3', 'verified', now());
    insert into public.metering_points(id, company_id, site_id, customer_site_id, meter_point_id, site_facility_id,
        grid_area_code, price_area_code, verification_status, facility_data_status, facility_data_verified_at) values
      ('${pointA}', '${A}', '${siteA}', '${siteA}', '${G1}', '${G1}', 'STH', 'SE3', 'verified', 'verified', now()),
      ('${pointB}', '${B}', '${siteB}', '${siteB}', '${G1}', '${G1}', 'STH', 'SE3', 'verified', 'verified', now());
    insert into public.customer_contracts values
      ('${contractA}', '${A}', '${custA}', 'pending_signature', null, '${siteA}', '${siteA}', '${pointA}'),
      ('${contractA2}', '${A}', '${custA}', 'pending_signature', null, '${siteA}', '${siteA}', '${pointA}'),
      ('${contractB}', '${B}', '${custB}', 'pending_signature', null, '${siteB}', '${siteB}', '${pointB}');
  `)
}

type Entry = Record<string, unknown>
type Verification = {
  site: string | null; metering_point: string | null; note: string; followup_issue_id: string | null
  site_fields_reset: string[]; site_fields_kept: string[]; metering_point_fields_reset: string[]; metering_point_fields_kept: string[]
}
type Result = { ok: boolean; code?: string; changed: Entry[]; conflicts: Entry[]; refused: Entry[]; issue_id: string | null; verification: Verification | null }

async function register(values: Record<string, string | null>, opts: { company?: string; customer?: string; contract?: string; actor?: string; confirm?: string | null } = {}): Promise<Result> {
  const { rows } = await db.query<{ r: Result }>(
    'select public.gridex_register_contract_facility_values_v1($1, $2, $3, $4, $5::jsonb, $6) as r',
    [opts.company ?? A, opts.customer ?? custA, opts.contract ?? contractA, opts.actor ?? staffA, JSON.stringify(values), opts.confirm ?? null],
  )
  return rows[0].r
}

/** Sends, then confirms the recorded conflict (the staff confirm page). */
async function confirmOverwrite(values: Record<string, string>, opts: { company?: string; customer?: string; contract?: string; actor?: string } = {}) {
  const sent = await register(values, opts)
  expect(sent.conflicts.length).toBeGreaterThan(0)
  return register(values, { ...opts, confirm: sent.issue_id })
}

const followupAudits = async (company = A) => (await db.query<Entry>(
  `select * from public.audit_logs
    where company_id = $1 and entity_type = 'facility_data_quality_issue' order by created_at`, [company])).rows
const followups = async (company = A) => (await db.query<Entry>(
  `select * from public.facility_data_quality_issues where company_id = $1 and issue_type = 'needs_grid_owner_followup'`, [company])).rows


beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  for (const file of MIGRATIONS) await db.exec(readFileSync(file, 'utf8'))
})
afterAll(async () => { await db.close() })
beforeEach(reset)

const openB = { company: B, customer: custB, contract: contractB, actor: staffB }
const answer = (values: { company?: string; site?: string; facility?: string; point?: string; area?: string; price?: string; status?: string }) => db.query(
  `insert into public.grid_owner_information_requests(company_id, customer_site_id, status, facility_id, metering_point_id, grid_area_code, price_area)
   values ($1, $2, $3, $4, $5, $6, $7)`,
  [values.company ?? A, values.site ?? siteA, values.status ?? 'completed', values.facility ?? null, values.point ?? null, values.area ?? null, values.price ?? null])

describe('closing the grid-owner follow-up', () => {
  it('resolves the row with audit when the grid owner confirms the stored value; another company’s row stays open', async () => {
    await confirmOverwrite({ facility_id: G2 })
    await confirmOverwrite({ facility_id: G2 }, openB)
    expect((await followups())[0].status).toBe('open')
    await answer({ facility: G2 })

    expect(await followups()).toEqual([expect.objectContaining({ status: 'resolved', resolved_at: expect.any(Date),
      metadata: expect.objectContaining({ site_fields: [], metering_point_fields: [] }) })])
    expect((await followups(B))[0]).toMatchObject({ status: 'open', resolved_at: null })
    expect(await followupAudits()).toEqual([expect.objectContaining({ actor_type: 'system', system_actor: 'grid_owner_confirmation',
      previous_status: 'open', new_status: 'resolved', metadata: expect.objectContaining({ customer_site_id: siteA, contract_id: contractA }) })])
    expect(await followupAudits(B)).toEqual([])
    // The same answer stored again changes nothing.
    await answer({ facility: G2 })
    expect(await followupAudits()).toHaveLength(1)
  })

  it.each([
    ['a facility-verified resolution', `insert into public.customer_site_resolution(company_id, customer_site_id, resolution_status, result_snapshot)
      values ('${A}', '${siteA}', 'facility_verified', '{"facility":{"facilityId":"${G2}"}}')`],
    ['a verified Z02 payload', `insert into public.customer_info_requests(company_id, site_id, verified_payload)
      values ('${A}', '${siteA}', '{"z02":{"facility_id":"${G2}"}}')`],
  ])('also from %s', async (_name, sql) => {
    await confirmOverwrite({ facility_id: G2 })
    await db.exec(sql)
    expect((await followups())[0].status).toBe('resolved')
  })

  it('reads the site at commit: an answer that replaces the stored value in the same transaction closes the row', async () => {
    await confirmOverwrite({ facility_id: G2 })
    await db.transaction(async (tx) => {
      await tx.query(`insert into public.customer_site_resolution(company_id, customer_site_id, resolution_status, result_snapshot)
        values ($1, $2, 'facility_verified', $3::jsonb)`, [A, siteA, JSON.stringify({ facility: { facilityId: G3 } })])
      await tx.query(`update public.customer_sites set facility_id = $1 where id = $2`, [G3, siteA])
      await tx.query(`update public.metering_points set site_facility_id = $1, meter_point_id = $1 where id = $2`, [G3, pointA])
    })
    expect((await followups())[0].status).toBe('resolved')
  })

  it.each([
    ['another value', { facility: G3 }],
    ['another site', { facility: G2, site: 'a5000000-0000-4000-8000-000000000059' }],
    ['another company', { facility: G2, company: B }],
    ['a request that is not completed', { facility: G2, status: 'waiting_manual_response' }],
  ])('stays open for %s', async (_name, values) => {
    await confirmOverwrite({ facility_id: G2 })
    await answer(values)
    expect((await followups())[0].status).toBe('open')
    expect(await followupAudits()).toEqual([])
  })

  it('a field the grid owner did not confirm keeps the row open; the rest closes it later', async () => {
    await confirmOverwrite({ facility_id: G2 })
    // The site is verified again while the row is open; a second overwrite of another field
    // does not drop the first from the row.
    await db.query(`update public.customer_sites set facility_data_status = 'verified', facility_data_verified_at = now() where id = $1`, [siteA])
    await confirmOverwrite({ grid_area_code: 'MMO' })
    const fields = async () => ((await followups())[0].metadata as { site_fields: string[] }).site_fields
    expect(await fields()).toEqual(['facility_id', 'grid_area_code'])

    await answer({ facility: G2 })
    expect((await followups())[0].status).toBe('open')
    expect(await fields()).toEqual(['grid_area_code'])
    await answer({ facility: G2, area: 'MMO' })
    expect((await followups())[0].status).toBe('resolved')
    expect((await followupAudits()).map((row) => row.action)).toEqual(['facility_followup.partly_confirmed_by_grid_owner', 'facility_followup.resolved_by_grid_owner'])
  })

  it('a failure while closing never loses the grid owner’s answer', async () => {
    await confirmOverwrite({ facility_id: G2 })
    await db.exec(`alter table public.audit_logs add constraint synthetic_refusal check (system_actor is distinct from 'grid_owner_confirmation')`)
    try {
      await answer({ facility: G2 })
      expect((await db.query(`select id from public.grid_owner_information_requests`)).rows).toHaveLength(1)
      expect((await followups())[0].status).toBe('open')
    } finally {
      await db.exec(`alter table public.audit_logs drop constraint synthetic_refusal`)
    }
  })

  it('is closed to the application roles', async () => {
    expect((await db.query(`select has_function_privilege('authenticated', 'public.gridex_close_grid_owner_followups_v1(uuid, uuid)', 'execute') as a,
      has_function_privilege('service_role', 'public.gridex_close_grid_owner_followups_v1(uuid, uuid)', 'execute') as s`)).rows).toEqual([{ a: false, s: true }])
  })
})
