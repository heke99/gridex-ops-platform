// API-114 (finding IDs, not masterplan register IDs)
// The Staff reference lookup gridex_staff_customer_id_for_reference_v1 computes the opaque
// customer hash in its filter. The company-bound expression index
// customers_staff_public_reference_idx (migration 20261004084204) must serve that lookup
// instead of hashing every customer of the company.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { publicReference } from '@/lib/integrations/publicReferences'

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
const indexMigration = readFileSync(
  new URL('../supabase/migrations/20261004084204_staff_customer_write_attribution.sql', import.meta.url), 'utf8',
)

function customersTable() {
  const ddl = schema.match(/^CREATE TABLE public\.customers \([\s\S]*?^\);$/m)?.[0]
  if (!ddl) throw new Error('Canonical customers table missing')
  // Generated columns and the reference default call helpers that are not under test.
  return ddl
    .split('\n')
    .filter((line) => !line.includes('GENERATED ALWAYS AS'))
    .join('\n')
    .replace(" DEFAULT public.gridex_new_public_resource_reference('customer'::text)", '')
}

function lookupFunction() {
  const ddl = schema.match(/^CREATE FUNCTION public\.gridex_staff_customer_id_for_reference_v1\([\s\S]*?^\$\$;$/m)?.[0]
  if (!ddl) throw new Error('Canonical reference lookup function missing')
  return ddl
}

function referenceIndex() {
  const ddl = indexMigration.match(/^CREATE INDEX customers_staff_public_reference_idx[\s\S]*?\n\)\);$/m)?.[0]
  if (!ddl) throw new Error('customers_staff_public_reference_idx missing from its migration')
  return ddl
}

const COMPANIES = [
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000004',
]
const ROWS_PER_COMPANY = 6_000

describe('API-114 Staff customer reference lookup uses the company-bound hash index', () => {
  it('resolves the same customer through an index scan instead of hashing the whole company', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const { auto_explain } = await import('@electric-sql/pglite/contrib/auto_explain')
    const db = new PGlite({ extensions: { auto_explain } })
    try {
      // PGlite has no pgcrypto. This IMMUTABLE stand-in returns the same SHA-256 bytes as
      // pgcrypto's digest(text,'sha256'); fidelity is asserted against the TypeScript reference below.
      await db.exec(`
        create schema extensions;
        create function extensions.digest(text, text) returns bytea language sql immutable strict parallel safe
          as $$ select case lower($2) when 'sha256' then sha256(convert_to($1, 'UTF8')) end $$;
      `)
      await db.exec(customersTable())
      await db.exec('alter table public.customers add primary key (id)')
      await db.exec(lookupFunction())
      for (const company of COMPANIES) {
        await db.query(
          `insert into public.customers (company_id, customer_reference, full_name, email, metadata)
           select $1::uuid, 'customer_legacy_' || md5($1::text || g::text), 'Kund ' || g, 'kund' || g || '@example.invalid', jsonb_build_object('n', g)
           from generate_series(1, $2::int) g`,
          [company, ROWS_PER_COMPANY],
        )
      }
      const company = COMPANIES[2]
      const target = (await db.query<{ id: string }>(
        'select id from public.customers where company_id = $1 order by id offset 4321 limit 1', [company],
      )).rows[0].id
      const reference = publicReference('customer', company, target)!
      const foreignReference = publicReference('customer', COMPANIES[0], target)!

      const resolve = async (companyId: string, ref: string) => (await db.query<{ id: string | null }>(
        'select public.gridex_staff_customer_id_for_reference_v1($1, $2) as id', [companyId, ref],
      )).rows[0].id

      // Prepared generic plan = the plan shape the non-inlined SQL function body executes with parameters.
      const lookup = `select c.id from public.customers c where c.company_id = $1
        and 'customer_' || substr(translate(rtrim(encode(extensions.digest(
          'gridex-public-reference:v1:'||c.company_id::text||':customer:'||c.id::text,'sha256'),'base64'),'='),'+/','-_'),1,32) = $2`
      expect(lookupFunction()).toContain("AND 'customer_' || substr(translate(rtrim(encode(extensions.digest(")
      await db.exec(`prepare reference_lookup(uuid, text) as ${lookup}`)
      await db.exec('set plan_cache_mode = force_generic_plan')
      const plan = async () => (await db.query<{ 'QUERY PLAN': string }>(
        `explain (analyze, costs off, timing off, summary off) execute reference_lookup('${company}', '${reference}')`,
      )).rows.map((row) => row['QUERY PLAN']).join('\n')

      // auto_explain reports the plan of the statement inside the SQL function as a NOTICE.
      const functionPlan = async (companyId: string, ref: string) => {
        const notices: string[] = []
        await db.exec(`load 'auto_explain'; set auto_explain.log_min_duration = 0;
          set auto_explain.log_nested_statements = on; set auto_explain.log_level = notice`)
        await db.query('select public.gridex_staff_customer_id_for_reference_v1($1, $2)', [companyId, ref], {
          onNotice: (notice) => { notices.push(notice.message ?? '') },
        })
        await db.exec('set auto_explain.log_min_duration = -1')
        return notices.filter((message) => message.includes('FROM public.customers c')).join('\n')
      }

      await db.exec('analyze public.customers')
      expect(await resolve(company, reference)).toBe(target)
      expect(await functionPlan(company, reference)).toMatch(/Seq Scan on customers/)
      const before = await plan()
      expect(before).toMatch(/Seq Scan on customers/)
      expect(before).toMatch(new RegExp(`Rows Removed by Filter: ${ROWS_PER_COMPANY * COMPANIES.length - 1}`))

      await db.exec(referenceIndex())
      await db.exec('analyze public.customers')
      const after = await plan()
      expect(after).toMatch(/Index (Only )?Scan using customers_staff_public_reference_idx on customers/)
      expect(after).not.toMatch(/Seq Scan/)
      expect(after).not.toMatch(/Rows Removed by Filter/)
      expect(after).toMatch(/actual rows=1 /)

      // The function body itself (not only the prepared equivalent) scans the index.
      const afterFunction = await functionPlan(company, reference)
      expect(afterFunction).toMatch(/Index (Only )?Scan using customers_staff_public_reference_idx on customers/)
      expect(afterFunction).not.toMatch(/Seq Scan on customers/)

      // Same customer, and the company bound still applies.
      expect(await resolve(company, reference)).toBe(target)
      expect(await resolve(COMPANIES[0], reference)).toBeNull()
      expect(await resolve(company, foreignReference)).toBeNull()
    } finally {
      await db.close()
    }
  }, 120_000)

  it('keeps the index in the canonical schema with the exact lookup expression', () => {
    const indexDdl = schema.match(/^CREATE INDEX customers_staff_public_reference_idx ON public\.customers .*$/m)?.[0]
    expect(indexDdl).toBeDefined()
    expect(indexDdl).toContain('USING btree (company_id, ')
    expect(indexDdl).toContain("'gridex-public-reference:v1:'::text || (company_id)::text) || ':customer:'::text) || (id)::text), 'sha256'::text)")
  })
})
