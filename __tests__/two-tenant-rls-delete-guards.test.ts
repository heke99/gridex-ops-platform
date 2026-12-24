// Two-tenant matrix CUS-07 / INV-07 / AUD-04: with the complete captured schema
// (supabase/schema.sql, real RLS policies and helper functions) loaded in
// PGlite, an authenticated active admin of company B runs an unfiltered
// DELETE on customers, customer_invoices and audit_logs as PostgREST's role
// (authenticated, row_security on). An unfiltered DELETE without RETURNING
// reads no column, so only DELETE policies apply (SELECT policies are not a
// second fence here). The schema has no permissive DELETE policy on these
// tables, so the restrictive tenant_lifecycle_delete_guard is the tenant fence
// that keeps holding if one is ever added: each case runs as captured and with
// a synthetic permissive "using (true)" DELETE policy created inside the
// rolled-back transaction. B never deletes A's row; with the permissive policy
// B deletes its own row and A's admin deletes A's row (positive controls).
// Row triggers (hard-delete and audit19 owner guards) are suspended in the
// transaction (session_replication_role = replica, which does not affect RLS)
// so that only the policies decide the outcome.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `18000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const rows = {
  customers: { a: id(0xa2), b: id(0xb2) },
  customer_invoices: { a: id(0xa3), b: id(0xb3) },
  audit_logs: { a: id(0xa4), b: id(0xb4) },
} as const
type Table = keyof typeof rows

let db: PGlite

/** Runs an unfiltered DELETE as an authenticated user in a rolled-back transaction; returns the deleted fixture ids. */
async function deleteAllAs(userId: string, table: Table, permissive: boolean) {
  const fixtureIds = async () => (await db.query<{ id: string }>(`select id::text from public.${table} order by id`)).rows.map(row => row.id)
  await db.exec('begin')
  try {
    if (permissive) await db.exec(`create policy synthetic_permissive_delete on public.${table} for delete to authenticated using (true)`)
    await db.exec('set local session_replication_role = replica')
    const before = await fixtureIds()
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated', aud: 'authenticated' })])
    // Inloggade har inte längre skrivrätt i fakturatabellen. Rätten ges här, så att radskyddet prövas för sig.
    await db.exec(`grant delete on public.${table} to authenticated`)
    await db.exec('set local row_security = on; set local role authenticated')
    await db.exec(`delete from public.${table}`)
    await db.exec('reset role')
    const after = new Set(await fixtureIds())
    return before.filter(rowId => !after.has(rowId))
  } finally {
    await db.exec('rollback')
  }
}

it('customer_invoices cannot be deleted at all by a signed-in user as captured', async () => {
  expect((await db.query(`select has_table_privilege('authenticated','public.customer_invoices','DELETE') d, has_table_privilege('authenticated','public.customer_invoices','UPDATE') u, has_table_privilege('authenticated','public.customer_invoices','INSERT') i`)).rows)
    .toEqual([{ d: false, u: false, i: false }])
})

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, { companyA, companyB, adminA, adminB }, [])
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.customers(id, company_id, full_name, status) values ($1, $2, 'Synthetic A', 'active'), ($3, $4, 'Synthetic B', 'active')`,
    [rows.customers.a, companyA, rows.customers.b, companyB])
  await db.query(`insert into public.customer_invoices(id, company_id, customer_id, invoice_reference, partner_invoice_reference) values ($1, $2, $3, 'SYN-A', 'SYN-A'), ($4, $5, $6, 'SYN-B', 'SYN-B')`,
    [rows.customer_invoices.a, companyA, rows.customers.a, rows.customer_invoices.b, companyB, rows.customers.b])
  await db.query(`insert into public.audit_logs(id, company_id, actor_user_id, actor_type, entity_type, entity_id, action,
      request_id, correlation_id, resource_type, resource_id)
    values ($1, $2, $3, 'user', 'customer', 'a', 'synthetic', 'r-a', 'c-a', 'customer', 'a'),
           ($4, $5, $6, 'user', 'customer', 'b', 'synthetic', 'r-b', 'c-b', 'customer', 'b')`,
  [rows.audit_logs.a, companyA, adminA, rows.audit_logs.b, companyB, adminB])
  await db.exec('set session_replication_role = origin')
}, 300_000)

afterAll(async () => { await db?.close() })

describe.each([
  ['CUS-07', 'customers'],
  ['INV-07', 'customer_invoices'],
  ['AUD-04', 'audit_logs'],
] as const)('%s %s DELETE as another tenant', (_row, table) => {
  it('deletes nothing for an admin of company B as captured (no permissive DELETE policy)', async () => {
    expect(await deleteAllAs(adminB, table, false)).toEqual([])
  })

  it('deletes only B\'s own row, never company A\'s, once a permissive DELETE policy exists', async () => {
    expect(await deleteAllAs(adminB, table, true)).toEqual([rows[table].b])
  })

  it('lets the admin of company A delete only A\'s row (positive control)', async () => {
    expect(await deleteAllAs(adminA, table, true)).toEqual([rows[table].a])
  })
})
