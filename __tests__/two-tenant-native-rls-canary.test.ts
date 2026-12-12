// RLS canary for the two-tenant native SQL harness: the captured schema sets
// row_security = off, so the harness must switch it on for authenticated calls.
// A plain SELECT as tenant A's admin must be filtered by RLS to A's rows only;
// if the harness stopped enforcing RLS this either errors or leaks B's row.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, selectAs } from './helpers/twoTenantNativeSql'

const id = (n: number) => `17000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = { companyA: id(0xa), companyB: id(0xb), adminA: id(0xa1), adminB: id(0xb1) }
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, ids)
}, 300_000)
afterAll(async () => { await db?.close() })

describe('two-tenant native harness RLS canary', () => {
  it('filters public.companies to the caller company for an authenticated admin', async () => {
    const asA = await selectAs(db, { role: 'authenticated', userId: ids.adminA }, 'select id from public.companies order by id')
    expect(asA.error).toBeNull()
    expect(asA.data).toEqual([{ id: ids.companyA }])
    const asB = await selectAs(db, { role: 'authenticated', userId: ids.adminB }, 'select id from public.companies order by id')
    expect(asB.data).toEqual([{ id: ids.companyB }])
  })

  it('still lets service_role (BYPASSRLS) see both companies', async () => {
    const all = await selectAs(db, { role: 'service_role' }, 'select id from public.companies where id = any($1::uuid[]) order by id',
      [[ids.companyA, ids.companyB]])
    expect(all.data).toEqual([{ id: ids.companyA }, { id: ids.companyB }])
  })
})
