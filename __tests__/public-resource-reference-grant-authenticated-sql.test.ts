// Regression: public.gridex_new_public_resource_reference(text) is the column DEFAULT of
// customers.customer_reference, customer_contracts.customer_contract_reference,
// customer_sites.facility_reference, powers_of_attorney.power_of_attorney_reference,
// customer_portal_completions.completion_reference and
// webhook_subscriptions.webhook_subscription_reference. A DEFAULT is evaluated with the
// inserting role's privileges, so a staff INSERT on the user session (authenticated) that
// omits the column failed with 42501 (e.g. createEdielPortalTestCustomerAction ->
// lib/ediel/portalTestCustomer.ts ensureCustomer/ensureSite/ensurePowerOfAttorney).
// The function is the canonical body from schema.sql; the ACL is the origin ACL from
// 20260730153000 plus the forward migration under test. Tenant RLS is a fixture policy
// so the proof shows the grant does not bypass row checks.
import { existsSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

const forwardFile = '20261207810000_public_resource_reference_grant_authenticated.sql'
const originFile = '20260730153000_customer_portal_api_production_completion.sql'
const company = '40000000-0000-4000-8000-000000000001'
const foreign = '40000000-0000-4000-8000-000000000002'
const columns = [
  ['customers', 'customer_reference', 'customer'],
  ['customer_contracts', 'customer_contract_reference', 'contract'],
  ['customer_sites', 'facility_reference', 'facility'],
  ['powers_of_attorney', 'power_of_attorney_reference', 'poa'],
  ['customer_portal_completions', 'completion_reference', 'completion'],
  ['webhook_subscriptions', 'webhook_subscription_reference', 'webhook'],
] as const
let db: PGlite

function originAcl() {
  const source = readMigration(originFile)
  const statements = [...source.matchAll(
    /^(?:revoke|grant) [^;]*on function public\.gridex_new_public_resource_reference\(text\)[^;]*;/gim,
  )].map((match) => match[0])
  if (statements.length !== 2) throw new Error('origin ACL for gridex_new_public_resource_reference not found')
  return statements.join('\n')
}

function canonicalDefault(column: string) {
  const match = canonicalSchema.match(new RegExp(
    `^    ${column} text DEFAULT public\\.gridex_new_public_resource_reference\\('\\w+'::text\\) NOT NULL`, 'm'))
  if (!match) throw new Error(`canonical DEFAULT for ${column} missing`)
  return match[0].trim()
}

async function as<T>(role: 'authenticated' | 'anon', sql: string, params: unknown[] = []) {
  await db.exec(`SET ROLE ${role}; SET fixture.company = '${company}'`)
  try {
    return (await db.query<T>(sql, params)).rows
  } finally {
    await db.exec('RESET ROLE')
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ${functionDdl('public.gridex_new_public_resource_reference')}
    ${originAcl()}`)
  for (const [table, column] of columns) {
    await db.exec(`
      CREATE TABLE public.${table}(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
        ${canonicalDefault(column)}, UNIQUE (company_id, ${column}));
      GRANT ALL ON public.${table} TO authenticated, service_role;
      ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY fixture_tenant ON public.${table} TO authenticated
        USING (company_id = nullif(current_setting('fixture.company', true), '')::uuid)
        WITH CHECK (company_id = nullif(current_setting('fixture.company', true), '')::uuid);`)
  }
  if (existsSync(new URL(`../supabase/migrations/${forwardFile}`, import.meta.url))) await db.exec(readMigration(forwardFile))
})
afterAll(async () => { await db?.close() })

describe('gridex_new_public_resource_reference execute grant for authenticated inserts', () => {
  for (const [table, column, prefix] of columns) {
    it(`${table}: authenticated INSERT relying on the DEFAULT gets a ${prefix} reference`, async () => {
      const rows = await as<Record<string, string>>('authenticated',
        `INSERT INTO public.${table}(company_id) VALUES ($1) RETURNING ${column}`, [company])
      expect(rows[0][column]).toMatch(new RegExp(`^${prefix}_[0-9a-f]{32}$`))
    })

    it(`${table}: the DEFAULT does not bypass tenant RLS`, async () => {
      await expect(as('authenticated', `INSERT INTO public.${table}(company_id) VALUES ($1)`, [foreign]))
        .rejects.toThrow(/row-level security/)
    })
  }

  it('mints distinct references on every call', async () => {
    const rows = await as<{ ref: string }>('authenticated',
      `SELECT public.gridex_new_public_resource_reference('customer') AS ref FROM generate_series(1, 50)`)
    expect(new Set(rows.map((row) => row.ref)).size).toBe(50)
  })

  it('still denies anon execution', async () => {
    await expect(as('anon', `SELECT public.gridex_new_public_resource_reference('customer')`))
      .rejects.toThrow(/permission denied for function gridex_new_public_resource_reference/)
  })

  it('grants exactly authenticated and service_role, not PUBLIC or anon', async () => {
    const rows = await db.query<{ grantee: string }>(
      `SELECT coalesce(r.rolname, 'PUBLIC') AS grantee
         FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE p.oid = 'public.gridex_new_public_resource_reference(text)'::regprocedure AND a.privilege_type = 'EXECUTE'
          AND a.grantee <> p.proowner ORDER BY 1`)
    expect(rows.rows.map((row) => row.grantee)).toEqual(['authenticated', 'service_role'])
  })

  it('stays a volatile invoker function with a pinned search_path', async () => {
    const [row] = (await db.query<{ provolatile: string; prosecdef: boolean; proconfig: string[] }>(
      `SELECT provolatile, prosecdef, proconfig FROM pg_proc
        WHERE oid = 'public.gridex_new_public_resource_reference(text)'::regprocedure`)).rows
    expect(row).toEqual({ provolatile: 'v', prosecdef: false, proconfig: ['search_path=pg_catalog, public, pg_temp'] })
  })
})
