// Two-tenant matrix COM-02 / AUD-03: with the complete captured schema
// (supabase/schema.sql, real RLS policies and helper functions) loaded in
// PGlite, an authenticated active member of company B reads public
// communication_logs and public.audit_logs and sees no row of company A.
// A member of company A sees A's communication rows (positive control), and a
// platform admin sees A's audit rows, so the empty B result is the policy.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

// Loading the shared database can pass the default limits on a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const companyA = '02000000-0000-4000-8000-00000000000a'
const companyB = '02000000-0000-4000-8000-00000000000b'
const memberA = '02000000-0000-4000-8000-0000000000a1'
const memberB = '02000000-0000-4000-8000-0000000000b1'
const platformAdmin = '02000000-0000-4000-8000-0000000000f1'
const logA = '02000000-0000-4000-8000-0000000000a2'
const logB = '02000000-0000-4000-8000-0000000000b2'
const auditA = '02000000-0000-4000-8000-0000000000a3'
const auditB = '02000000-0000-4000-8000-0000000000b3'

let db: PGlite

async function asUser<T>(userId: string, read: () => Promise<T>, before = ''): Promise<T> {
  await db.exec('begin')
  try {
    await db.exec(before)
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })])
    await db.exec('set local row_security = on; set local role authenticated')
    return await read()
  } finally {
    await db.exec('rollback')
  }
}

const ids = async (table: string) =>
  (await db.query<{ id: string }>(`select id::text from public.${table} order by id`)).rows.map(row => row.id)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id, email_confirmed_at) values ($1, now()), ($2, now()), ($3, now())`,
    [memberA, memberB, platformAdmin])
  await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active'), ($2, 'active'), ($3, 'active')`,
    [memberA, memberB, platformAdmin])
  await db.query(`insert into public.companies(id, name, status) values ($1, 'Synthetic A', 'active'), ($2, 'Synthetic B', 'active')`,
    [companyA, companyB])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active)
    values ($1, $2, 'admin', 'active', true), ($3, $4, 'admin', 'active', true)`, [companyA, memberA, companyB, memberB])
  await db.query(`insert into public.admin_users(user_id, role, is_active) values ($1, 'platform_admin', true)`, [platformAdmin])
  await db.query(`insert into public.communication_logs(id, company_id, recipient_email) values
    ($1, $2, 'a@example.test'), ($3, $4, 'b@example.test')`, [logA, companyA, logB, companyB])
  await db.query(`insert into public.audit_logs(id, company_id, actor_user_id, actor_type, entity_type, entity_id, action,
      request_id, correlation_id, resource_type, resource_id)
    values ($1, $2, $3, 'user', 'customer', 'a', 'synthetic', 'r-a', 'c-a', 'customer', 'a'),
           ($4, $5, $6, 'user', 'customer', 'b', 'synthetic', 'r-b', 'c-b', 'customer', 'b')`,
  [auditA, companyA, memberA, auditB, companyB, memberB])
  await db.exec('set session_replication_role = origin')
}, 300_000)

afterAll(async () => { await db?.close() })

describe('COM-02 communication_logs RLS', () => {
  it('shows an authenticated member of company B only B rows, never the row of company A', async () => {
    expect(await asUser(memberB, () => ids('communication_logs'))).toEqual([logB])
  })

  it('shows a member of company A the A row (positive control)', async () => {
    expect(await asUser(memberA, () => ids('communication_logs'))).toEqual([logA])
  })
})

// PR #1607 withdraws direct SELECT on audit_logs from signed-in users (protected customers). The policies stay as a
// second layer, so they are proven with the privilege granted back inside the rolled-back transaction only.
const grantAuditRead = 'grant select on public.audit_logs to authenticated'

describe('AUD-03 audit_logs RLS', () => {
  it.each([['a member', memberB], ['a platform admin', platformAdmin]])('refuses %s a direct read of audit_logs', async (_who, user) => {
    await expect(asUser(user, () => ids('audit_logs'))).rejects.toMatchObject({ code: '42501' })
  })

  it('shows an authenticated member of company B no audit row of company A', async () => {
    const visible = await asUser(memberB, () => ids('audit_logs'), grantAuditRead)
    expect(visible).not.toContain(auditA)
    expect(visible).toEqual([])
  })

  it('shows a platform admin the audit rows of both companies (positive control)', async () => {
    expect(await asUser(platformAdmin, () => ids('audit_logs'), grantAuditRead)).toEqual([auditA, auditB])
  })
})
