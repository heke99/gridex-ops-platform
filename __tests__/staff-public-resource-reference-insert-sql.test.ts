import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Component SQL/RLS proof only: the real gridex_new_public_resource_reference body
// and ACL from supabase/schema.sql, with the same column DEFAULTs. Native catalogue
// qualification stays with the existing database producer. The forward grant
// 20261207810000 is applied until GEN captures it into schema.sql.
const schema = readFileSync('supabase/schema.sql', 'utf8')
function extract(pattern: RegExp): string {
  const match = schema.match(pattern)
  if (!match) throw new Error(`schema.sql fragment missing: ${pattern}`)
  return match[0]
}
const fnSql = extract(/CREATE FUNCTION public\.gridex_new_public_resource_reference\(p_prefix text\)[\s\S]*?\n\$\$;/)
const aclSql = extract(/REVOKE ALL ON FUNCTION public\.gridex_new_public_resource_reference\(p_prefix text\) FROM PUBLIC;\n(?:GRANT ALL ON FUNCTION public\.gridex_new_public_resource_reference\(p_prefix text\) TO \w+;\n)+/)
const siteDefault = extract(/facility_reference text DEFAULT public\.gridex_new_public_resource_reference\('facility'::text\) NOT NULL/)
const poaDefault = extract(/power_of_attorney_reference text DEFAULT public\.gridex_new_public_resource_reference\('poa'::text\) NOT NULL/)

const company = '00000000-0000-4000-8000-000000000001'
const foreign = '00000000-0000-4000-8000-000000000002'
let db: PGlite

async function asRole<T>(role: 'authenticated' | 'service_role', sql: string, params: unknown[] = []) {
  await db.exec(`set role ${role}; set fixture.company = '${company}';`)
  try { return await db.query<T>(sql, params) } finally { await db.exec('reset role;') }
}
async function mint(prefix: string) {
  return (await asRole<{ ref: string }>('service_role', 'select public.gridex_new_public_resource_reference($1) as ref', [prefix])).rows[0].ref
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role authenticated; create role anon; create role service_role;
    grant usage on schema public to authenticated, anon, service_role;`)
  await db.exec(fnSql)
  await db.exec(aclSql)
  const forward = 'supabase/migrations/20261207810000_public_resource_reference_grant_authenticated.sql'
  if (existsSync(forward)) await db.exec(readFileSync(forward, 'utf8'))
  await db.exec(`
    create table public.customer_sites(id uuid primary key default gen_random_uuid(), company_id uuid not null, ${siteDefault});
    create table public.powers_of_attorney(id uuid primary key default gen_random_uuid(), company_id uuid not null, ${poaDefault});
    grant all on public.customer_sites, public.powers_of_attorney to authenticated, service_role;
    alter table public.customer_sites enable row level security;
    alter table public.powers_of_attorney enable row level security;
    create policy fixture_site_tenant on public.customer_sites to authenticated
      using (company_id = nullif(current_setting('fixture.company', true), '')::uuid)
      with check (company_id = nullif(current_setting('fixture.company', true), '')::uuid);
    create policy fixture_poa_tenant on public.powers_of_attorney to authenticated
      using (company_id = nullif(current_setting('fixture.company', true), '')::uuid)
      with check (company_id = nullif(current_setting('fixture.company', true), '')::uuid);
    create policy fixture_site_service on public.customer_sites to service_role using (true) with check (true);
    create policy fixture_poa_service on public.powers_of_attorney to service_role using (true) with check (true);`)
})
afterAll(async () => { await db?.close() })

describe('public resource reference on authenticated staff inserts', () => {
  it('opens the generator to authenticated only, anon stays closed', async () => {
    const { rows } = await db.query<{ auth: boolean; anon: boolean; svc: boolean }>(`select
      has_function_privilege('authenticated','public.gridex_new_public_resource_reference(text)','EXECUTE') as auth,
      has_function_privilege('anon','public.gridex_new_public_resource_reference(text)','EXECUTE') as anon,
      has_function_privilege('service_role','public.gridex_new_public_resource_reference(text)','EXECUTE') as svc`)
    expect(rows[0]).toEqual({ auth: true, anon: false, svc: true })
  })

  for (const [table, column, prefix] of [
    ['customer_sites', 'facility_reference', 'facility'],
    ['powers_of_attorney', 'power_of_attorney_reference', 'poa'],
  ] as const) {
    it(`${table}: authenticated INSERT relying on the DEFAULT gets a reference`, async () => {
      const { rows } = await asRole<Record<string, string>>('authenticated',
        `insert into public.${table}(company_id) values ($1) returning ${column}`, [company])
      expect(rows[0][column]).toMatch(new RegExp(`^${prefix}_[0-9a-f]{32}$`))
    })

    it(`${table}: authenticated INSERT with a service-minted reference succeeds`, async () => {
      const ref = await mint(prefix)
      expect(ref).toMatch(new RegExp(`^${prefix}_[0-9a-f]{32}$`))
      const { rows } = await asRole<Record<string, string>>('authenticated',
        `insert into public.${table}(company_id, ${column}) values ($1, $2) returning ${column}`, [company, ref])
      expect(rows[0][column]).toBe(ref)
    })

    it(`${table}: an explicit reference does not bypass tenant RLS`, async () => {
      const ref = await mint(prefix)
      await expect(asRole('authenticated', `insert into public.${table}(company_id, ${column}) values ($1, $2)`, [foreign, ref]))
        .rejects.toThrow(/row-level security/)
    })

    it(`${table}: service_role still gets the DEFAULT`, async () => {
      const { rows } = await asRole<Record<string, string>>('service_role',
        `insert into public.${table}(company_id) values ($1) returning ${column}`, [company])
      expect(rows[0][column]).toMatch(new RegExp(`^${prefix}_[0-9a-f]{32}$`))
    })
  }
})
