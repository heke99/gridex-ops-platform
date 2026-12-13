// two-tenant matrix: ADM-05
// ADM-05: company_memberships under the REAL captured schema (supabase/schema.sql
// in PGlite, RLS on as PostgREST runs it). A tenant B admin, a removed former B
// member and a suspended B member query and try to write tenant A's (and their
// own former company's) membership rows as authenticated JWT callers. Reads are
// filtered by the restrictive tenant_lifecycle_select_guard (gridex_user_company_ids:
// active membership of an active company only); writes are refused by the table
// grant (authenticated holds SELECT only) and the restrictive write guards.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants, selectAs, type NativeResult } from './helpers/twoTenantNativeSql'

const id = (n: number) => `1d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = { companyA: id(0xa), companyB: id(0xb), adminA: id(0xa1), adminB: id(0xb1) }
const removedB = id(0xb2) // former member of B: status removed, is_active false
const suspendedB = id(0xb3) // B membership suspended
const formerA = id(0xa2) // former member of A, now removed
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, ids)
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id, email_confirmed_at) values ($1, now()), ($2, now()), ($3, now())`, [removedB, suspendedB, formerA])
  await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active'), ($2, 'active'), ($3, 'active')`, [removedB, suspendedB, formerA])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
    ($1, $2, 'admin', 'removed', false, now()), ($1, $3, 'admin', 'suspended', true, now()), ($4, $5, 'admin', 'removed', false, now())`,
  [ids.companyB, removedB, suspendedB, ids.companyA, formerA])
  await db.exec('set session_replication_role = origin')
}, 300_000)
afterAll(async () => { await db?.close() })

const as = (userId: string) => ({ role: 'authenticated' as const, userId })
const rows = (result: NativeResult) => (result.data ?? []) as Array<Record<string, unknown>>
const membershipsOf = (userId: string, companyId: string) =>
  selectAs(db, as(userId), 'select company_id, user_id from public.company_memberships where company_id = $1 order by user_id', [companyId])

type Snapshot = Array<Record<string, unknown>>
const snapshot = async (): Promise<Snapshot> => (await db.query<Record<string, unknown>>(
  `select company_id, user_id, membership_role, status, is_active from public.company_memberships order by company_id, user_id`)).rows

/** Runs one write as an authenticated JWT caller (no RETURNING, so only the write
 * grant and write policies decide), then, still inside the same rolled-back
 * transaction, reads the table as its owner to see whether anything changed. */
async function writeAs(userId: string, sql: string, params: unknown[]) {
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: userId, aud: 'authenticated' })])
    await db.exec('set local role authenticated')
    await db.exec('set local row_security = on')
    let code: string | null = null
    await db.exec('savepoint attempt')
    try { await db.query(sql, params) } catch (error) {
      code = (error as { code?: string }).code ?? 'XX000'
      await db.exec('rollback to savepoint attempt')
    }
    await db.exec('reset role')
    return { code, after: await snapshot() }
  } finally {
    await db.exec('rollback')
  }
}

async function expectNoWrite(userId: string, companyId: string) {
  const before = await snapshot()
  const attempts = [
    [`update public.company_memberships set membership_role = 'owner', status = 'active', is_active = true where company_id = $1`, [companyId]],
    [`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at)
      values ($1, $2, 'owner', 'active', true, now())`, [companyId, userId]],
    ['delete from public.company_memberships where company_id = $1', [companyId]],
  ] as const
  // authenticated holds only SELECT on company_memberships (supabase/schema.sql), so every
  // write is refused outright with 42501 (deny_403), and nothing changes.
  for (const [sql, params] of attempts) {
    const { code, after } = await writeAs(userId, sql, [...params])
    expect(code, sql).toBe('42501')
    expect(after).toEqual(before)
  }
}

describe('ADM-05 company_memberships RLS for tenant B members', () => {
  it('positive control: the tenant A admin reads the A membership rows', async () => {
    const result = await membershipsOf(ids.adminA, ids.companyA)
    expect(result.error).toBeNull()
    expect(rows(result).map(row => row.user_id)).toEqual([ids.adminA, formerA].sort())
  })

  it('an active tenant B admin reads its own company but no tenant A membership row', async () => {
    expect(rows(await membershipsOf(ids.adminB, ids.companyB)).map(row => row.user_id)).toContain(ids.adminB)
    const asB = await membershipsOf(ids.adminB, ids.companyA)
    expect(asB.error).toBeNull()
    expect(rows(asB)).toEqual([])
    const all = await selectAs(db, as(ids.adminB), 'select distinct company_id from public.company_memberships')
    expect(rows(all)).toEqual([{ company_id: ids.companyB }])
  })

  it('an active tenant B admin cannot update, insert or delete tenant A membership rows', async () => {
    await expectNoWrite(ids.adminB, ids.companyA)
  })

  it.each([['removed', removedB], ['suspended', suspendedB]])('a %s B member reads neither tenant A nor its former company B rows', async (_label, userId) => {
    for (const companyId of [ids.companyA, ids.companyB]) {
      const result = await membershipsOf(userId, companyId)
      expect(result.error).toBeNull()
      expect(rows(result)).toEqual([])
    }
    expect(rows(await selectAs(db, as(userId), 'select id from public.company_memberships'))).toEqual([])
  })

  it.each([['removed', removedB], ['suspended', suspendedB]])('a %s B member cannot write tenant A or its former company B rows (no self-reinstatement)', async (_label, userId) => {
    await expectNoWrite(userId, ids.companyA)
    await expectNoWrite(userId, ids.companyB)
  })

  it('a removed former tenant A member can no longer read the A membership rows', async () => {
    expect(rows(await membershipsOf(formerA, ids.companyA))).toEqual([])
  })

  it('the rows still exist (service_role sees them), so the empty reads are RLS filtering, not absence', async () => {
    const all = await selectAs(db, { role: 'service_role' }, 'select count(*)::int as n from public.company_memberships where company_id = any($1::uuid[])',
      [[ids.companyA, ids.companyB]])
    expect(rows(all)).toEqual([{ n: 5 }])
  })
})
