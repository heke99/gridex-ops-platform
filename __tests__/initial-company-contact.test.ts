import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { customerStartCatalog, registrar } from './helpers/customerStartCatalog'
import { seedDefaultCompanyEmailConfiguration } from '@/lib/email/bootstrap'
import { signatureEmailBlocker } from '@/lib/customer-contracts/signatureEmailReadiness'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => db) }))

const id = (n: number) => '00000000-0000-4000-8000-00000000460' + n
async function signup(n: number, source: string) {
  const company = id(n)
  const user = id(4 + n)
  const email = 'admin' + n + '@example.invalid'
  await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [user, email])
  await db.query(`insert into public.user_profiles(id,email,full_name,user_status,must_change_password)
    values ($1,$2,'Provanvändare','active',true)`, [user, email])
  await db.exec(`set role service_role; set request.jwt.claims = '{"role":"service_role"}'`)
  try {
    await db.query('select public.canonical_provision_company($1)', [JSON.stringify({
      actor_user_id: registrar, company_id: company, name: 'Provbolag ' + n, slug: 'syntetiskt-bolag-' + n,
      organization_number: n === 1 ? '999990-1235' : '999990-1243', industry: 'electricity_supplier',
      idempotency_key: 'skapa-' + n, primary_contact_email: n === 1 ? 'kontakt@example.invalid' : null,
    })])
    await seedDefaultCompanyEmailConfiguration(company)
    const key = 'tenant-invitation:' + company + ':' + createHash('sha256').update(email + ':company_admin').digest('hex')
    const invite = await db.query<{ invitation: string }>("select public.canonical_create_tenant_invitation($1)->>'invitation_id' invitation", [JSON.stringify({
      company_id: company, actor_user_id: registrar, email, membership_role: 'company_admin',
      role_key: 'company_admin', source, idempotency_key: key,
    })])
    // Den lokala inbjudan har samma uppdaterade uppgifter som efter leveransjobbet.
    await db.query(`update public.company_invitations set invited_user_id=$2,
      metadata='{"invite_source":"tenant_provisioning_worker","access_source":"verified_auth_invitation_link"}'
      where id=$1 and company_id=$3`, [invite.rows[0].invitation, user, company])
    await db.query('select public.canonical_accept_tenant_invitation($1)', [JSON.stringify({
      actor_user_id: user, user_id: user, invitation_id: invite.rows[0].invitation, idempotency_key: 'svar-' + n,
    })])
  } finally { await db.exec('reset role') }
}
const state = async (n: number) => (await db.query(`select
  (select actor_id from gridex_first_z03.assigned_owner_v1($1)) approver,
  public.gridex_company_operations_contact_user_v1($1,'production') contact,
  (select sender_email from public.company_email_settings where company_id=$1) sender,
  (select count(*)::int from gridex_first_z03.decisions where company_id=$1) decisions`, [id(n)])).rows[0]

it('följer formulärets separata inbjudan och väntar på kontot utan att ge andra användare samma uppdrag', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await customerStartCatalog(db)
    await applyForwardMigration(db, '20270120680652_initial_company_contact.sql')
    await signup(1, 'create_company_initial_admin')
    await signup(2, 'regular_invitation')
    const empty = { approver: null, contact: null, sender: null, decisions: 0 }
    expect(await state(1)).toEqual({ ...empty, sender: 'kontakt@example.invalid' })
    expect(await state(2)).toEqual(empty)
    await db.query('update public.user_profiles set must_change_password=false where id in ($1,$2)', [id(5),id(6)])
    const ready = { approver: id(5), contact: id(5), sender: 'kontakt@example.invalid', decisions: 0 }
    expect(await state(1)).toEqual(ready)
    expect(await state(2)).toEqual(empty)
    await db.query('update public.user_profiles set must_change_password=false where id=$1', [id(5)])
    expect((await db.query('select id from gridex_first_z03.owner_bindings')).rows).toHaveLength(1)
    expect((await db.query("select id from public.company_memberships where membership_role='owner'")).rows).toEqual([])
    expect(await signatureEmailBlocker(id(1))).toContain('en verifierad domän')
    await db.query("update public.company_email_settings set sender_email='valt@example.invalid' where company_id=$1", [id(1)])
    await seedDefaultCompanyEmailConfiguration(id(1))
    expect(await state(1)).toEqual({ ...ready, sender: 'valt@example.invalid' })
    await db.exec('begin')
    try {
      await db.query(`insert into public.user_permission_overrides(company_id,user_id,permission_key,effect)
        values ($1,$2,'switching.write','deny')`, [id(1),id(5)])
      expect(await state(1)).toMatchObject({ approver: null, decisions: 0 })
    } finally { await db.exec('rollback') }
    // Det går inte att stänga av bolagets enda fungerande administratör.
    await expect(db.query('update public.company_memberships set is_active=false where user_id=$1', [id(5)]))
      .rejects.toThrow('last_functioning_admin_cannot_be_removed_or_downgraded')
    expect(await state(1)).toEqual({ ...ready, sender: 'valt@example.invalid' })
    expect((await db.query('select id from gridex_first_z03.owner_bindings where revoked_at is null')).rows).toHaveLength(1)
  } finally { await db.close() }
}, 300_000)
