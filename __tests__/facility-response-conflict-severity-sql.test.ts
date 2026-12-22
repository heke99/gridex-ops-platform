// Migration 20261224841000: a grid owner's answer that conflicts with the stored data gives a
// conflict result and an open blocking row, not a 23514 that rolls the answer back. The real
// function (20261012190000) runs on the real table definitions of supabase/schema.sql.
// Two companies, synthetic ids and GSRNs.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const MIGRATION = 'supabase/migrations/20261224841000_facility_response_conflict_issue_severity.sql'
const SIGNATURE = 'public.gridex_complete_facility_response(uuid,uuid,uuid,text,uuid,text,text,text,text,uuid,jsonb,text)'
const schema = readFileSync('supabase/schema.sql', 'utf8')
const source = readFileSync('supabase/migrations/20261012190000_ediel_z02_generated_facility_id_write.sql', 'utf8')

function cut(text: string, from: string, to: string): string {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start)
  if (start < 0 || end < 0) throw new Error(`missing in source: ${from}`)
  return text.slice(start, end + to.length)
}
const TABLES = ['customer_sites', 'metering_points', 'grid_owner_information_requests', 'customer_site_resolution',
  'customer_info_requests', 'platform_grid_areas', 'platform_grid_owners', 'facility_data_quality_issues']
const functionSql = cut(source, 'CREATE OR REPLACE FUNCTION public.gridex_complete_facility_response(', '\n$$;')

const id = (company: 'a' | 'b', n: number) => `${company}6000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const G1 = '735999000000000013'
const G2 = '735999000000000020'
const G3 = '735999000000000037'
const OWNER = id('a', 90)
const OTHER_OWNER = id('a', 91)

let db: PGlite

async function insert(table: string, row: Row) {
  const keys = Object.keys(row)
  await db.query(`insert into public.${table}(${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
}
const all = async (table: string, company: string) => (await db.query<{ r: Row }>(
  `select to_jsonb(t) as r from public.${table} t where company_id = $1 order by id`, [company])).rows.map((entry) => entry.r)
const metadata = async () => (await db.query<{ r: Row }>(`select (to_jsonb(p) - 'prosrc') || jsonb_build_object(
  'comment', obj_description(p.oid, 'pg_proc'), 'service', has_function_privilege('service_role', p.oid, 'execute'),
  'authenticated', has_function_privilege('authenticated', p.oid, 'execute'), 'anon', has_function_privilege('anon', p.oid, 'execute')) as r
  from pg_proc p where p.oid = to_regprocedure($1)`, [SIGNATURE])).rows[0].r

async function respond(company: 'a' | 'b', values: { facility?: string; meter?: string; area?: string; price?: string; sender?: string } = {}): Promise<Row> {
  const { rows } = await db.query<{ r: Row }>(
    `select public.gridex_complete_facility_response(p_company_id => $1, p_request_id => $2, p_source => 'manual', p_facility_id => $3,
       p_metering_point_external_id => $4, p_grid_area_code => $5, p_price_area_code => $6, p_source_party_grid_owner_id => $7) as r`,
    [id(company, 1), id(company, 30), values.facility ?? G1, values.meter ?? null, values.area ?? 'STH', values.price ?? 'SE3', values.sender ?? null])
  return rows[0].r
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create function public.gridex_normalize_facility_id(p_value text) returns text language sql immutable
      as $$ select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;
    create function public.gridex_normalize_metering_point_id(p_value text) returns text language sql immutable
      as $$ select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;
    create function public.gridex_new_public_resource_reference(p_kind text) returns text language sql volatile
      as $$ select p_kind || '_' || gen_random_uuid()::text $$;`)
  for (const table of TABLES) await db.exec(cut(schema, `CREATE TABLE public.${table} (`, '\n);'))
  await db.exec(`${functionSql}
    revoke all on function ${SIGNATURE} from public;
    grant execute on function ${SIGNATURE} to service_role;
    comment on function ${SIGNATURE} is 'kept comment';`)
  const before = await metadata()
  await db.exec(readFileSync(MIGRATION, 'utf8'))
  expect(await metadata()).toEqual(before)
  expect(before).toMatchObject({ comment: 'kept comment', service: true, authenticated: false, anon: false, prosecdef: false, proconfig: ['search_path=public'] })
}, 60_000)
afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec(`truncate ${TABLES.map((table) => `public.${table}`).join(', ')}`)
  await insert('platform_grid_owners', { id: id('a', 95), name: 'Nät Ett', ops_grid_owner_id: OWNER })
  await insert('platform_grid_owners', { id: id('a', 96), name: 'Nät Två', ops_grid_owner_id: OTHER_OWNER })
  await insert('platform_grid_areas', { grid_area_code: 'STH', grid_area_name: 'Ett', grid_owner_id: id('a', 95), price_area: 'SE3', is_active: true })
  await insert('platform_grid_areas', { grid_area_code: 'GBG', grid_area_name: 'Två', grid_owner_id: id('a', 96), price_area: 'SE3', is_active: true })
  for (const company of ['a', 'b'] as const) {
    await insert('customer_sites', { id: id(company, 20), company_id: id(company, 1), customer_id: id(company, 10), site_name: 'Hem',
      status: 'active', facility_id: G1, grid_owner_id: OWNER, grid_area_code: 'STH' })
    await insert('grid_owner_information_requests', { id: id(company, 30), company_id: id(company, 1), customer_id: id(company, 10),
      customer_site_id: id(company, 20), grid_owner_id: OWNER, request_type: 'facility_lookup', status: 'waiting_response' })
  }
})

describe('a conflicting grid owner answer', () => {
  const cases: Array<[string, Parameters<typeof respond>[1], string, () => Promise<void>]> = [
    ['another facility id than the stored one', { facility: G2 }, 'facility_identifier_conflict', async () => {}],
    ['another sender than the asked grid owner', { sender: OTHER_OWNER }, 'grid_owner_conflict', async () => {}],
    ['a grid area of another grid owner', { area: 'GBG' }, 'grid_owner_conflict', async () => {}],
    ['another price area than the grid area has', { price: 'SE4' }, 'price_area_conflict', async () => {}],
    ['a facility id used by another site', {}, 'cross_site_identifier_conflict', () => insert('customer_sites', {
      id: id('a', 21), company_id: id('a', 1), customer_id: id('a', 11), site_name: 'Annan', status: 'active', facility_id: G1 })],
    ['a metering point used by another site', { meter: G3 }, 'duplicate_metering_point', () => insert('metering_points', {
      id: id('a', 41), company_id: id('a', 1), customer_id: id('a', 11), site_id: id('a', 21), meter_point_id: G3, metering_point_id: G3, status: 'active' })],
  ]
  it.each(cases)('%s returns the conflict and leaves one open blocking row', async (_name, values, code, arrange) => {
    await arrange()
    const kept = ['customer_sites', 'metering_points', 'grid_owner_information_requests', 'customer_site_resolution']
    const before = await Promise.all(kept.map((table) => all(table, id('a', 1))))

    expect(await respond('a', values)).toEqual({ ok: false, code, requestId: id('a', 30), customerId: id('a', 10), customerSiteId: id('a', 20) })

    const issues = await all('facility_data_quality_issues', id('a', 1))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ issue_type: code, status: 'open', severity: 'blocking', customer_id: id('a', 10),
      customer_site_id: id('a', 20), source: 'manual', retry_allowed: false, metadata: { request_id: id('a', 30) } })
    // Nothing of the refused answer is stored.
    expect(await Promise.all(kept.map((table) => all(table, id('a', 1))))).toEqual(before)
  })

  it('leaves the other company untouched, also when both have the same facility id', async () => {
    const before = await Promise.all(TABLES.slice(0, 5).map((table) => all(table, id('b', 1))))
    expect(await respond('a', { facility: G2 })).toMatchObject({ ok: false })
    expect(await Promise.all(TABLES.slice(0, 5).map((table) => all(table, id('b', 1))))).toEqual(before)
    expect(await all('facility_data_quality_issues', id('b', 1))).toEqual([])
    expect(await respond('b')).toMatchObject({ ok: true, facilityId: G1, customerSiteId: id('b', 20) })
  })

  it('refuses a request of another company', async () => {
    await expect(db.query(`select public.gridex_complete_facility_response(p_company_id => $1, p_request_id => $2, p_facility_id => $3)`,
      [id('b', 1), id('a', 30), G2])).rejects.toThrow('facility_request_not_found')
  })
})

it('stores an answer without conflict as before', async () => {
  expect(await respond('a', { meter: G3 })).toMatchObject({ ok: true, alreadyCompleted: false, facilityId: G1, meteringPointExternalId: G3, gridAreaCode: 'STH', priceAreaCode: 'SE3' })
  expect((await all('grid_owner_information_requests', id('a', 1)))[0]).toMatchObject({ status: 'completed', facility_id: G1, metering_point_id: G3 })
  expect((await all('customer_sites', id('a', 1)))[0]).toMatchObject({ facility_data_status: 'verified', facility_id: G1 })
  expect(await all('metering_points', id('a', 1))).toHaveLength(1)
  expect(await all('facility_data_quality_issues', id('a', 1))).toEqual([])
  expect(await respond('a')).toMatchObject({ ok: true, alreadyCompleted: true })
})

describe('the migration', () => {
  const body = async () => (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid = to_regprocedure($1)', [SIGNATURE])).rows[0].prosrc
  it('can run again without changing anything', async () => {
    const before = [await body(), await metadata()]
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect([await body(), await metadata()]).toEqual(before)
  })
  it('stops on a body nobody has reviewed', async () => {
    const reviewed = await body()
    await db.exec(functionSql.replace("message = 'facility_request_not_open'", "message = 'changed_elsewhere'"))
    const changed = await body()
    await expect(db.exec(readFileSync(MIGRATION, 'utf8'))).rejects.toThrow('facility_response_severity_unreviewed_body')
    await db.exec('rollback')
    expect(await body()).toBe(changed)
    await db.exec(functionSql)
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await body()).toBe(reviewed)
  })
})
