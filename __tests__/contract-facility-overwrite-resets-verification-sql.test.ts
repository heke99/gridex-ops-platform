// Owner decision 2026-12-20: migration 20261219812000 replaces
// gridex_register_contract_facility_values_v1 again (810000 and 811000 applied first, as in
// production). A confirmed overwrite of a grid-owner verified value with a different value
// resets the verification (site facility_data_status 'unverified', metering point
// verification_status 'pending_verification', verified-at cleared), opens one grid-owner
// follow-up per site and is audited; a value the grid owner already confirmed for the same
// site (completed request, facility_verified resolution or Z02 verified payload) keeps it
// verified. Two companies, synthetic ids and synthetic GSRNs.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const MIGRATIONS = [
  'supabase/migrations/20261219810000_contract_send_facility_write_back.sql',
  'supabase/migrations/20261219811000_contract_facility_confirmed_overwrite.sql',
  'supabase/migrations/20261219812000_contract_facility_overwrite_resets_verification.sql',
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

const site = async (id = siteA) => (await db.query<Entry>('select * from public.customer_sites where id = $1', [id])).rows[0]
const point = async (id = pointA) => (await db.query<Entry>('select * from public.metering_points where id = $1', [id])).rows[0]
const registeredAudits = async (company = A) => (await db.query<Entry>(
  `select previous_status, new_status, metadata from public.audit_logs
    where company_id = $1 and action = 'contract_facility_values.registered' order by created_at`, [company])).rows
const followups = async (company = A) => (await db.query<Entry>(
  `select * from public.facility_data_quality_issues where company_id = $1 and issue_type = 'needs_grid_owner_followup'`, [company])).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  for (const file of MIGRATIONS) await db.exec(readFileSync(file, 'utf8'))
})
afterAll(async () => { await db.close() })
beforeEach(reset)

describe('reset path: the new value is not grid-owner confirmed', () => {
  it('resets the site and metering point verification, opens one follow-up and audits it', async () => {
    const confirmed = await confirmOverwrite({ facility_id: G2 })
    expect(confirmed.conflicts).toEqual([])
    expect(confirmed.verification).toMatchObject({
      site: 'reset', metering_point: 'reset', note: 'verification reset, awaiting grid owner confirmation',
      site_fields_reset: ['facility_id'], metering_point_fields_reset: ['facility_id', 'meter_point_id'],
    })

    const s = await site()
    expect(s).toMatchObject({ facility_id: G2, facility_data_status: 'unverified', facility_data_verified_at: null, updated_by: staffA })
    expect((s.metadata as Entry).facility_verification_reset).toMatchObject({
      contract_id: contractA, fields: ['facility_id'], previous_status: 'verified',
      reason: 'verification reset, awaiting grid owner confirmation',
    })
    const p = await point()
    expect(p).toMatchObject({
      meter_point_id: G2, site_facility_id: G2, verification_status: 'pending_verification',
      facility_data_status: 'unverified', facility_data_verified_at: null,
    })
    expect((p.metadata as Entry).facility_verification_reset).toMatchObject({ previous_status: 'verified' })

    const tasks = await followups()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      id: confirmed.verification?.followup_issue_id, company_id: A, customer_id: custA, customer_site_id: siteA,
      metering_point_id: pointA, grid_owner_id: ownerA, status: 'open', severity: 'warning', source: 'contract_send',
      source_actor_id: staffA, facility_id: G2, grid_area_code: 'STH', price_area: 'SE3',
    })

    const audit = (await registeredAudits()).at(-1)
    expect(audit).toMatchObject({ previous_status: 'verified', new_status: 'unverified' })
    expect((audit?.metadata as Entry).verification_note).toBe('verification reset, awaiting grid owner confirmation')
    expect((audit?.metadata as Entry).reason).toBe('confirmed overwrite of verified value')
  })

  it('a price area reset on the site alone; a completed request with a different value does not count', async () => {
    await db.exec(`insert into public.grid_owner_information_requests(company_id, customer_site_id, status, facility_id, price_area)
      values ('${A}', '${siteA}', 'completed', '${G1}', 'SE3'),
             ('${A}', '${siteA}', 'needs_review', '${G1}', 'SE4'),
             ('${A}', '${siteA}', 'completed', '${G1}', 'SE4')`)
    await db.exec(`update public.grid_owner_information_requests set facility_verification_status = 'needs_review'
      where price_area = 'SE4' and status = 'completed'`)
    const confirmed = await confirmOverwrite({ price_area_code: 'SE4' })
    expect(confirmed.verification).toMatchObject({ site: 'reset', site_fields_reset: ['price_area_code'] })
    expect((await site()).facility_data_status).toBe('unverified')
  })

  it('stays idempotent: the same values again change nothing; a second overwrite reuses the open follow-up', async () => {
    const first = await confirmOverwrite({ facility_id: G2 })
    const again = await register({ facility_id: G2 })
    expect(again).toMatchObject({ ok: true, changed: [], conflicts: [], verification: null })
    expect(await registeredAudits()).toHaveLength(1)

    // The data is now unverified: another contract's different value is an ordinary conflict
    // and resets nothing further; the follow-up stays one row.
    await db.exec(`update public.customer_sites set facility_data_status = 'verified', facility_data_verified_at = now() where id = '${siteA}'`)
    const second = await confirmOverwrite({ facility_id: G3 }, { contract: contractA2 })
    expect(second.verification?.followup_issue_id).toBe(first.verification?.followup_issue_id)
    const tasks = await followups()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ facility_id: G3 })
    expect((tasks[0].metadata as Entry).contract_id).toBe(contractA2)
  })
})

describe('kept-verified path: the value matches a grid-owner confirmation for this site', () => {
  it('a completed grid-owner request with the entered facility id keeps site and point verified', async () => {
    await db.exec(`insert into public.grid_owner_information_requests(company_id, customer_site_id, status, facility_id, metering_point_id, grid_area_code, price_area)
      values ('${A}', '${siteA}', 'completed', '735 999 000 000 000 020', '${G2}', 'STH', 'SE3')`)
    const confirmed = await confirmOverwrite({ facility_id: G2 })
    expect(confirmed.verification).toMatchObject({
      site: 'kept', metering_point: 'kept', note: 'kept verified: matches grid owner confirmation', followup_issue_id: null,
      site_fields_kept: ['facility_id'], metering_point_fields_kept: ['facility_id', 'meter_point_id'],
    })
    expect(await site()).toMatchObject({ facility_id: G2, facility_data_status: 'verified' })
    expect((await site()).facility_data_verified_at).not.toBeNull()
    expect(await point()).toMatchObject({ meter_point_id: G2, verification_status: 'verified', facility_data_status: 'verified' })
    expect(await followups()).toEqual([])
    const audit = (await registeredAudits()).at(-1)
    expect(audit).toMatchObject({ previous_status: null, new_status: null })
    expect((audit?.metadata as Entry).verification_note).toBe('kept verified: matches grid owner confirmation')
  })

  it('a facility_verified resolution and a Z02 verified payload count too', async () => {
    await db.exec(`insert into public.customer_site_resolution(company_id, customer_site_id, resolution_status, grid_area_code, price_area)
      values ('${A}', '${siteA}', 'facility_verified', 'MMO', 'SE4')`)
    const grid = await confirmOverwrite({ grid_area_code: 'mmo', price_area_code: 'SE4' })
    expect(grid.verification).toMatchObject({ site: 'kept', site_fields_kept: ['grid_area_code', 'price_area_code'] })
    expect((await site()).facility_data_status).toBe('verified')

    await reset()
    await db.exec(`insert into public.customer_info_requests(company_id, site_id, verified_payload)
      values ('${A}', '${siteA}', '{"z02": {"facility_id": "${G3}", "metering_point_id": "${G3}"}}')`)
    const z02 = await confirmOverwrite({ facility_id: G3 })
    expect(z02.verification).toMatchObject({ site: 'kept', metering_point: 'kept' })
    expect(await point()).toMatchObject({ meter_point_id: G3, verification_status: 'verified' })
  })

  it('a resolution that is not facility_verified does not count', async () => {
    await db.exec(`insert into public.customer_site_resolution(company_id, customer_site_id, resolution_status, grid_area_code)
      values ('${A}', '${siteA}', 'postal_suggested', 'MMO')`)
    const confirmed = await confirmOverwrite({ grid_area_code: 'MMO' })
    expect(confirmed.verification).toMatchObject({ site: 'reset' })
  })
})

describe('tenant binding (two companies)', () => {
  it("another company's grid-owner confirmation never keeps company A verified, and B is untouched", async () => {
    // Company B (and company B's site) hold a confirmation of G2; company A does not.
    await db.exec(`insert into public.grid_owner_information_requests(company_id, customer_site_id, status, facility_id)
      values ('${B}', '${siteB}', 'completed', '${G2}'), ('${B}', '${siteA}', 'completed', '${G2}');
      insert into public.customer_site_resolution(company_id, customer_site_id, resolution_status, result_snapshot)
      values ('${B}', '${siteA}', 'facility_verified', '{"facility": {"facilityId": "${G2}"}}')`)
    const a = await confirmOverwrite({ facility_id: G2 })
    expect(a.verification).toMatchObject({ site: 'reset', metering_point: 'reset' })
    expect((await site()).facility_data_status).toBe('unverified')
    expect(await followups(B)).toEqual([])
    expect(await site(siteB)).toMatchObject({ facility_id: G1, facility_data_status: 'verified' })
    expect(await point(pointB)).toMatchObject({ verification_status: 'verified' })

    // B's own overwrite to G2 is kept verified by B's own confirmation; A's follow-up stays A's.
    const b = await confirmOverwrite({ facility_id: G2 }, { company: B, customer: custB, contract: contractB, actor: staffB })
    expect(b.verification).toMatchObject({ site: 'kept', metering_point: 'kept' })
    expect(await followups(A)).toHaveLength(1)
    expect(await followups(B)).toEqual([])
  })

  it('the helper is company- and site-bound', async () => {
    await db.exec(`insert into public.grid_owner_information_requests(company_id, customer_site_id, status, facility_id)
      values ('${A}', '${siteA}', 'completed', '${G2}')`)
    const check = async (company: string, siteId: string, field: string, value: string) => (await db.query<{ ok: boolean }>(
      'select public.gridex_contract_facility_value_grid_owner_confirmed_v1($1, $2, $3, $4) as ok', [company, siteId, field, value])).rows[0].ok
    expect(await check(A, siteA, 'facility_id', G2)).toBe(true)
    expect(await check(A, siteA, 'meter_point_id', G2)).toBe(true)
    expect(await check(B, siteA, 'facility_id', G2)).toBe(false)
    expect(await check(A, siteB, 'facility_id', G2)).toBe(false)
    expect(await check(A, siteA, 'unknown_field', G2)).toBe(false)
  })
})
