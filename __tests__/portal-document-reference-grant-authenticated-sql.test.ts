// Regression: portal_document_reference_value_v1 is evaluated by expression indexes on
// customer_documents, customer_authorization_documents and powers_of_attorney. Index
// maintenance runs with the privileges of the writing role, so staff (authenticated)
// writes that archive documents or revoke powers of attorney must be able to execute it.
// anon/PUBLIC stay revoked. RLS is not under test here; table grants are the canonical ones.
import { existsSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const forwardFile = '20261207800000_portal_document_reference_grant_authenticated.sql'
const originFile = '20261123220600_stabilize_portal_document_poa_pagination.sql'
const tables = ['public.customer_documents', 'public.customer_authorization_documents', 'public.powers_of_attorney']
const company = '30000000-0000-4000-8000-000000000001'
const customer = '30000000-0000-4000-8000-000000000002'
const poa = '30000000-0000-4000-8000-000000000003'
const authDoc = '30000000-0000-4000-8000-000000000004'
const custDoc = '30000000-0000-4000-8000-000000000005'
let db: PGlite

function originAcl() {
  const statements = readMigration(originFile).split('\n')
    .filter((line) => /^(revoke|grant) .* on function public\.portal_document_reference_value_v1\(uuid,text\)/i.test(line))
  if (statements.length !== 2) throw new Error('origin ACL for portal_document_reference_value_v1 not found')
  return statements.join('\n')
}

// file_path är NOT NULL; den riktiga BEFORE INSERT-triggern fyller den när skrivaren inte anger någon.
function filePathTrigger() {
  const trigger = canonicalSchema.match(/^CREATE TRIGGER gridex_customer_authorization_documents_file_path_biut .*;$/m)?.[0]
  if (!trigger) throw new Error('file_path trigger for customer_authorization_documents not found')
  return `${functionDdl('public.gridex_fill_customer_authorization_document_file_path')}\n${trigger}`
}

function tableGrants() {
  return [...canonicalSchema.matchAll(/^GRANT .* ON TABLE (public\.\w+) TO \w+;$/gm)]
    .filter((match) => tables.includes(match[1])).map((match) => match[0]).join('\n')
}

async function as<T>(role: 'authenticated' | 'anon', sql: string, params: unknown[] = []) {
  await db.exec(`SET ROLE ${role}`)
  try {
    return (await db.query<T>(sql, params)).rows
  } finally {
    await db.exec('RESET ROLE')
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    ${functionDdl('public.gridex_new_public_resource_reference')}
    REVOKE ALL ON FUNCTION public.gridex_new_public_resource_reference(text) FROM PUBLIC;
    ${functionDdl('public.portal_document_reference_value_v1')}
    ${originAcl()}
    ${tables.map((table) => tableDdl(table)).join('\n')}
    ${tables.flatMap((table) => tableIndexes(table)).join('\n')}
    ${filePathTrigger()}
    ${tableGrants()}
    INSERT INTO public.powers_of_attorney(id, company_id, customer_id, status) VALUES ('${poa}', '${company}', '${customer}', 'active');
    INSERT INTO public.customer_authorization_documents(id, company_id, customer_id, power_of_attorney_id, status)
      VALUES ('${authDoc}', '${company}', '${customer}', '${poa}', 'active');
    INSERT INTO public.customer_documents(id, company_id, customer_id) VALUES ('${custDoc}', '${company}', '${customer}');`)
  if (existsSync(new URL(`../supabase/migrations/${forwardFile}`, import.meta.url))) await db.exec(readMigration(forwardFile))
})
afterAll(async () => { await db?.close() })

describe('portal_document_reference_value_v1 execute grant for staff writes', () => {
  it('lets authenticated archive an authorization document and revoke its power of attorney', async () => {
    const archived = await as<{ status: string }>('authenticated',
      `UPDATE public.customer_authorization_documents SET status = 'archived', archived_reason = 'test', updated_at = now()
       WHERE id = $1 RETURNING status`, [authDoc])
    expect(archived).toEqual([{ status: 'archived' }])
    const revoked = await as<{ status: string }>('authenticated',
      `UPDATE public.powers_of_attorney SET status = 'revoked', revoked_at = now(), updated_at = now() WHERE id = $1 RETURNING status`, [poa])
    expect(revoked).toEqual([{ status: 'revoked' }])
  })

  it('lets authenticated insert indexed document rows on all three tables', async () => {
    await expect(as('authenticated',
      `INSERT INTO public.customer_authorization_documents(company_id, customer_id, status) VALUES ($1, $2, 'uploaded')`,
      [company, customer])).resolves.toEqual([])
    await expect(as('authenticated',
      `INSERT INTO public.customer_documents(company_id, customer_id) VALUES ($1, $2)`, [company, customer])).resolves.toEqual([])
    await expect(as('authenticated',
      // power_of_attorney_reference is explicit: its default helper is service_role-only (separate variant).
      `INSERT INTO public.powers_of_attorney(company_id, customer_id, power_of_attorney_reference) VALUES ($1, $2, 'poa_test')`,
      [company, customer])).resolves.toEqual([])
  })

  it('keeps the indexed value identical to the canonical reference', async () => {
    const [row] = await as<{ ref: string }>('authenticated',
      `SELECT public.portal_document_reference_value_v1($1, $2) AS ref`, [company, custDoc])
    expect(row.ref).toMatch(/^document_[A-Za-z0-9_-]{32}$/)
  })

  it('still denies anon execution', async () => {
    await expect(as('anon', `SELECT public.portal_document_reference_value_v1($1, $2)`, [company, custDoc]))
      .rejects.toThrow(/permission denied for function portal_document_reference_value_v1/)
  })

  it('grants exactly authenticated and service_role, not PUBLIC or anon', async () => {
    const rows = await db.query<{ grantee: string }>(
      `SELECT coalesce(r.rolname, 'PUBLIC') AS grantee
         FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE p.oid = 'public.portal_document_reference_value_v1(uuid,text)'::regprocedure AND a.privilege_type = 'EXECUTE'
          AND a.grantee <> p.proowner ORDER BY 1`)
    expect(rows.rows.map((row) => row.grantee)).toEqual(['authenticated', 'service_role'])
  })

  it('stays an immutable invoker function', async () => {
    const [row] = (await db.query<{ provolatile: string; prosecdef: boolean }>(
      `SELECT provolatile, prosecdef FROM pg_proc WHERE oid = 'public.portal_document_reference_value_v1(uuid,text)'::regprocedure`)).rows
    expect(row).toEqual({ provolatile: 'i', prosecdef: false })
  })
})
