// Plan §11 phase 2: gridex_register_contract_facility_values_v1 (the real migration
// file) writes the facility values of a sent contract back to its own site and
// metering point. Two companies, synthetic ids; the permission helper is stubbed
// on one grants table. Checked: fill, idempotency, conflict -> confirmation,
// stale confirmation, refusals (grid-owner verified, signed, verified metering
// point, facility id of another site, invalid value), tenant binding, permission,
// audit rows, and that meter_point_id is never written. Also
// gridex_keep_contract_facility_values_v1: keeping the stored values closes the
// conflict row as ignored, company-bound and audited.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261224810000_contract_send_facility_write_back.sql'
const A = 'a3000000-0000-4000-8000-00000000000a'
const B = 'b3000000-0000-4000-8000-00000000000b'
const staffA = 'a3000000-0000-4000-8000-000000000001'
const staffB = 'b3000000-0000-4000-8000-000000000002'
const custA = 'a3000000-0000-4000-8000-0000000000c1'
const custB = 'b3000000-0000-4000-8000-0000000000c2'
const siteA = 'a3000000-0000-4000-8000-0000000000s1'.replace('s', '5')
const siteA2 = 'a3000000-0000-4000-8000-0000000000s2'.replace('s', '5')
const siteB = 'b3000000-0000-4000-8000-0000000000s3'.replace('s', '5')
const pointA = 'a3000000-0000-4000-8000-0000000000e1'
const contractA = 'a3000000-0000-4000-8000-0000000000d1'
const contractB = 'b3000000-0000-4000-8000-0000000000d2'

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
    grid_area_code text, price_area_code text, facility_data_status text not null default 'unverified',
    facility_data_verified_at timestamptz, metadata jsonb not null default '{}', updated_at timestamptz, updated_by uuid);
  create table public.metering_points(id uuid primary key, company_id uuid, site_id uuid, customer_site_id uuid,
    meter_point_id text, site_facility_id text, grid_area_code text, price_area_code text,
    verification_status text not null default 'pending', facility_data_verified_at timestamptz,
    updated_at timestamptz, updated_by uuid);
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
`

let db: PGlite

async function reset() {
  await db.exec(`
    truncate public.grants, public.customer_contracts, public.customer_sites, public.metering_points,
      public.facility_data_quality_issues, public.audit_logs;
    insert into public.grants values ('${staffA}', '${A}', 'contracts.write'), ('${staffB}', '${B}', 'contracts.write');
    insert into public.customer_sites(id, company_id, customer_id) values
      ('${siteA}', '${A}', '${custA}'), ('${siteA2}', '${A}', '${custA}'), ('${siteB}', '${B}', '${custB}');
    insert into public.metering_points(id, company_id, site_id, customer_site_id) values ('${pointA}', '${A}', '${siteA}', '${siteA}');
    insert into public.customer_contracts values
      ('${contractA}', '${A}', '${custA}', 'pending_signature', null, '${siteA}', '${siteA}', '${pointA}'),
      ('${contractB}', '${B}', '${custB}', 'draft', null, '${siteB}', null, null);
  `)
}

type Result = { ok: boolean; code?: string; changed: Array<Record<string, unknown>>; conflicts: Array<Record<string, unknown>>; refused: Array<Record<string, unknown>>; issue_id: string | null }

async function register(values: Record<string, string | null>, opts: { company?: string; customer?: string; contract?: string; actor?: string; confirm?: string | null } = {}): Promise<Result> {
  const { rows } = await db.query<{ r: Result }>(
    'select public.gridex_register_contract_facility_values_v1($1, $2, $3, $4, $5::jsonb, $6) as r',
    [opts.company ?? A, opts.customer ?? custA, opts.contract ?? contractA, opts.actor ?? staffA, JSON.stringify(values), opts.confirm ?? null],
  )
  return rows[0].r
}

const site = async (id = siteA) => (await db.query<Record<string, unknown>>('select * from public.customer_sites where id = $1', [id])).rows[0]
const point = async () => (await db.query<Record<string, unknown>>('select * from public.metering_points where id = $1', [pointA])).rows[0]
const audits = async () => (await db.query<Record<string, unknown>>('select company_id, action, entity_id, metadata from public.audit_logs order by action')).rows
const issues = async () => (await db.query<Record<string, unknown>>('select * from public.facility_data_quality_issues order by created_at')).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  await db.exec(readFileSync(MIGRATION, 'utf8'))
})
afterAll(async () => { await db.close() })
beforeEach(reset)

describe('gridex_register_contract_facility_values_v1', () => {
  it('fills empty site and metering point values, audits once and is idempotent; never writes meter_point_id', async () => {
    const first = await register({ facility_id: '735999000000000001', grid_area_code: 'sth', price_area_code: 'se3' })
    expect(first.ok).toBe(true)
    expect(first.conflicts).toEqual([])
    expect(first.changed.map((c) => `${c.target}:${c.field}`)).toEqual([
      'site:facility_id', 'metering_point:facility_id', 'site:grid_area_code', 'metering_point:grid_area_code',
      'site:price_area_code', 'metering_point:price_area_code',
    ])
    expect(await site()).toMatchObject({ facility_id: '735999000000000001', grid_area_code: 'STH', price_area_code: 'SE3', updated_by: staffA })
    expect(await point()).toMatchObject({ site_facility_id: '735999000000000001', grid_area_code: 'STH', price_area_code: 'SE3', meter_point_id: null })
    expect(await audits()).toMatchObject([{ company_id: A, action: 'contract_facility_values.registered', entity_id: siteA }])

    const again = await register({ facility_id: '735 999 000 000 000 001', grid_area_code: 'STH', price_area_code: 'SE3' })
    expect(again).toMatchObject({ ok: true, changed: [], conflicts: [], refused: [] })
    expect(await audits()).toHaveLength(1)
  })

  it('records a conflict instead of overwriting, and overwrites only with the matching confirmation', async () => {
    await db.exec(`update public.customer_sites set facility_id = 'OLD-111111', grid_area_code = 'STH' where id = '${siteA}'`)
    const sent = await register({ facility_id: 'NEW-222222', grid_area_code: 'STH' })
    expect(sent.changed.filter((c) => c.target === 'site')).toEqual([])
    expect(sent.conflicts).toEqual([{ field: 'facility_id', stored: 'OLD-111111', entered: 'NEW-222222' }])
    expect(sent.issue_id).toBeTruthy()
    expect((await site()).facility_id).toBe('OLD-111111')
    const [issue] = await issues()
    expect(issue).toMatchObject({ company_id: A, customer_id: custA, customer_site_id: siteA, issue_type: 'contract_send_value_conflict', status: 'open', severity: 'warning' })
    expect((issue.metadata as Record<string, unknown>).contract_id).toBe(contractA)

    // Sending the same again reuses the row and writes no second audit.
    const repeat = await register({ facility_id: 'NEW-222222', grid_area_code: 'STH' })
    expect(repeat.issue_id).toBe(sent.issue_id)
    expect(await issues()).toHaveLength(1)
    const auditCount = (await audits()).length

    // A confirmation that names other values does not overwrite.
    const wrong = await register({ facility_id: 'OTHER-333333' }, { confirm: sent.issue_id })
    expect(wrong.conflicts).toEqual([{ field: 'facility_id', stored: 'OLD-111111', entered: 'OTHER-333333' }])
    expect((await site()).facility_id).toBe('OLD-111111')

    await register({ facility_id: 'NEW-222222' })
    const confirmed = await register({ facility_id: 'NEW-222222' }, { confirm: sent.issue_id })
    expect(confirmed.conflicts).toEqual([])
    expect(confirmed.changed).toContainEqual(expect.objectContaining({ field: 'facility_id', target: 'site', from: 'OLD-111111', to: 'NEW-222222', confirmed: true }))
    expect((await site()).facility_id).toBe('NEW-222222')
    expect((await point()).site_facility_id).toBe('NEW-222222')
    expect((await issues())[0]).toMatchObject({ status: 'resolved', resolved_by: staffA })
    expect((await audits()).length).toBeGreaterThan(auditCount)
  })

  it('a confirmation whose stored value changed meanwhile is a new conflict', async () => {
    await db.exec(`update public.customer_sites set facility_id = 'OLD-111111' where id = '${siteA}'`)
    const sent = await register({ facility_id: 'NEW-222222' })
    await db.exec(`update public.customer_sites set facility_id = 'MID-444444' where id = '${siteA}'`)
    const confirmed = await register({ facility_id: 'NEW-222222' }, { confirm: sent.issue_id })
    expect(confirmed.conflicts).toEqual([{ field: 'facility_id', stored: 'MID-444444', entered: 'NEW-222222' }])
    expect((await site()).facility_id).toBe('MID-444444')
  })

  it('never overwrites a grid-owner verified value or after signing, even when confirmed', async () => {
    await db.exec(`update public.customer_sites set facility_id = 'OLD-111111', price_area_code = 'SE3' where id = '${siteA}'`)
    const sent = await register({ facility_id: 'NEW-222222' })
    await db.exec(`update public.customer_sites set facility_data_status = 'verified' where id = '${siteA}'`)
    const verified = await register({ facility_id: 'NEW-222222', price_area_code: 'SE4' }, { confirm: sent.issue_id })
    expect(verified.refused).toEqual([
      { field: 'facility_id', stored: 'OLD-111111', entered: 'NEW-222222', reason: 'grid_owner_verified' },
      { field: 'price_area_code', stored: 'SE3', entered: 'SE4', reason: 'grid_owner_verified' },
    ])
    expect((await site()).facility_id).toBe('OLD-111111')
    expect((await issues())[0]).toMatchObject({ status: 'resolved' })
    expect(((await issues())[0].metadata as Record<string, unknown>).resolution).toBe('refused')

    await reset()
    await db.exec(`update public.customer_sites set grid_area_code = 'STH' where id = '${siteA}';
      update public.customer_contracts set status = 'signed', signed_at = now() where id = '${contractA}'`)
    const signed = await register({ grid_area_code: 'MMO', price_area_code: 'SE4' })
    expect(signed.refused).toEqual([{ field: 'grid_area_code', stored: 'STH', entered: 'MMO', reason: 'contract_signed' }])
    // An empty value may still be filled after signing (nothing is overwritten).
    expect(signed.changed).toContainEqual(expect.objectContaining({ field: 'price_area_code', target: 'site', from: null, to: 'SE4' }))
  })

  it('refuses a verified metering point, a facility id of another site and invalid values', async () => {
    await db.exec(`update public.metering_points set site_facility_id = 'GRID-999999', verification_status = 'verified' where id = '${pointA}'`)
    const verifiedPoint = await register({ facility_id: 'NEW-222222' })
    expect(verifiedPoint.refused).toEqual([{ field: 'facility_id', stored: 'GRID-999999', entered: 'NEW-222222', reason: 'metering_point_verified' }])
    expect((await site()).facility_id).toBeNull()

    await reset()
    await db.exec(`update public.customer_sites set facility_id = 'TAKEN-555555' where id = '${siteA2}'`)
    const taken = await register({ facility_id: 'taken 555555' })
    expect(taken.refused).toEqual([{ field: 'facility_id', stored: null, entered: 'taken 555555', reason: 'facility_id_used_by_other_site' }])

    const invalid = await register({ price_area_code: 'SE9', grid_area_code: 'x' })
    expect(invalid.refused.map((r) => [r.field, r.reason])).toEqual([['grid_area_code', 'invalid_value'], ['price_area_code', 'invalid_value']])
    expect(await audits()).toEqual([])
  })

  it('is company-bound: other company, other customer and missing permission are refused (two companies)', async () => {
    await expect(register({ facility_id: 'X-123456' }, { company: B })).rejects.toThrow(/contract_facility_permission_denied/)
    await expect(register({ facility_id: 'X-123456' }, { company: B, actor: staffB })).rejects.toThrow(/contract_facility_contract_not_found/)
    await expect(register({ facility_id: 'X-123456' }, { customer: custB })).rejects.toThrow(/contract_facility_contract_not_found/)
    await expect(register({ facility_id: 'X-123456' }, { actor: staffB })).rejects.toThrow(/contract_facility_permission_denied/)
    // A confirmation row of another contract or company is not accepted.
    await db.exec(`insert into public.facility_data_quality_issues(id, company_id, customer_id, customer_site_id, issue_type, recommended_action, metadata)
      values ('b3000000-0000-4000-8000-0000000000f1', '${B}', '${custB}', '${siteB}', 'contract_send_value_conflict', 'x', '{"contract_id":"${contractB}"}')`)
    expect(await register({ facility_id: 'X-123456' }, { confirm: 'b3000000-0000-4000-8000-0000000000f1' })).toEqual({ ok: false, code: 'confirmation_not_found' })

    const own = await register({ facility_id: 'B-654321' }, { company: B, customer: custB, contract: contractB, actor: staffB })
    expect(own.changed).toEqual([expect.objectContaining({ field: 'facility_id', target: 'site', to: 'B-654321' })])
    expect((await site(siteB)).facility_id).toBe('B-654321')
    expect((await site()).facility_id).toBeNull()
    expect((await audits()).map((a) => a.company_id)).toEqual([B])
  })

  it('a contract without a site is reported, not written', async () => {
    await db.exec(`update public.customer_contracts set site_id = null, customer_site_id = null where id = '${contractA}'`)
    expect(await register({ facility_id: 'X-123456' })).toEqual({ ok: false, code: 'contract_site_required' })
  })
})

describe('gridex_keep_contract_facility_values_v1', () => {
  const keep = async (issue: string | null, opts: { company?: string; customer?: string; contract?: string; actor?: string } = {}) =>
    (await db.query<{ r: Record<string, unknown> }>(
      'select public.gridex_keep_contract_facility_values_v1($1, $2, $3, $4, $5) as r',
      [opts.company ?? A, opts.customer ?? custA, opts.contract ?? contractA, opts.actor ?? staffA, issue],
    )).rows[0].r

  it('closes the open conflict as ignored, changes no value, audits, and cannot be repeated', async () => {
    await db.exec(`update public.customer_sites set facility_id = 'OLD-111111' where id = '${siteA}'`)
    const sent = await register({ facility_id: 'NEW-222222' })
    const kept = await keep(sent.issue_id)
    expect(kept).toEqual({ ok: true, issue_id: sent.issue_id, site_id: siteA })
    expect((await issues())[0]).toMatchObject({ status: 'ignored', resolved_by: staffA })
    expect((await site()).facility_id).toBe('OLD-111111')
    expect((await audits()).map((a) => a.action)).toContain('contract_facility_values.kept_stored')
    expect(await keep(sent.issue_id)).toEqual({ ok: false, code: 'confirmation_not_found' })
    // The kept row is closed: the same confirmation can no longer overwrite.
    expect(await register({ facility_id: 'NEW-222222' }, { confirm: sent.issue_id })).toEqual({ ok: false, code: 'confirmation_not_found' })
  })

  it('is company-bound and needs contracts.write in the company', async () => {
    await db.exec(`update public.customer_sites set facility_id = 'OLD-111111' where id = '${siteA}'`)
    const sent = await register({ facility_id: 'NEW-222222' })
    await expect(keep(sent.issue_id, { actor: staffB })).rejects.toThrow(/contract_facility_permission_denied/)
    await expect(keep(sent.issue_id, { company: B, customer: custB, contract: contractB, actor: staffB })).resolves.toEqual({ ok: false, code: 'confirmation_not_found' })
    await expect(keep(sent.issue_id, { customer: custB })).rejects.toThrow(/contract_facility_contract_not_found/)
    expect((await issues())[0]).toMatchObject({ status: 'open' })
  })
})
