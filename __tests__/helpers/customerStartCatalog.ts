import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { seedDefaultCompanyEmailConfiguration } from '@/lib/email/bootstrap'
import { seedCompanyOnboardingTasks } from '@/lib/onboarding/companyReadiness'
import { prepareServiceRole } from './pgliteServiceClient'

export const registrar = '00000000-0000-4000-8000-000000003801'
const path = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')

// Schemaexporten har inga rader. Ladda produktens egna kataloger före första inbjudan.
// Ingen personlig behörighet, rollkoppling till användare eller färdigt beslut i provbolaget.
export async function customerStartCatalog(db: PGlite) {
  await prepareServiceRole(db)
  await loadRetentionCatalogs(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs'], name => name.startsWith('20260924073337'))
  const price = path('20260819070622_pr164_review_remediation_v2')
  await db.exec(price.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  const mapping = path('20260802203000_canonical_runtime_consistency_hardening')
    .match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)
  if (!mapping) throw Error('Rollernas koppling till medlemskap saknas')
  await db.exec(mapping[0])
  await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
  await db.exec(path('20260522_customer_flow_access_repair'))
  await applyForwardMigration(db, '20270120680634_first_switch_role_permissions.sql')
  await applyForwardMigration(db, '20270120680646_company_start_defaults.sql')
  // Registreraren företräder plattformen, aldrig ett provbolag. Inget externt konto.
  await localIdentity(db, registrar, 'registrering@example.invalid')
  await db.query("insert into public.admin_users(user_id,role,is_active) values ($1,'super_admin',true)", [registrar])
}

async function localIdentity(db: PGlite, user: string, email: string) {
  await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [user, email])
  await db.query(`insert into public.user_profiles(id,email,full_name,user_status,must_change_password)
    values ($1,$2,'Provanvändare','active',false)`, [user, email])
}

export async function newCompany(db: PGlite, companyId: string, employee: string, number: 1 | 2) {
  const email = 'bolag' + number + '@example.invalid'
  await localIdentity(db, employee, email)
  await db.exec(`set role service_role; set request.jwt.claims = '{"role":"service_role"}'`)
  try {
    const registration = await db.query<{ result: { company_id: string; initial_admin_invitation_id: string } }>(
      'select public.canonical_provision_company($1) as result', [JSON.stringify({
        actor_user_id: registrar, company_id: companyId, name: 'Gridex El ' + number + ' (prov)', slug: 'syntetisk-el-' + number,
        organization_number: number === 1 ? '999990-1235' : '999990-1243', industry: 'electricity_supplier',
        idempotency_key: 'registrera-' + number, primary_contact_email: email, initial_admin_email: email,
      })])
    const created = registration.rows[0].result
    expect(created.company_id).toBe(companyId)
    expect(created.initial_admin_invitation_id).toBeTruthy()
    await seedDefaultCompanyEmailConfiguration(companyId)
    await seedCompanyOnboardingTasks(companyId)
    const accepted = await db.query<{ result: { role_key: string } }>(
      'select public.canonical_accept_tenant_invitation($1) as result', [JSON.stringify({
        actor_user_id: employee, user_id: employee, invitation_id: created.initial_admin_invitation_id,
        idempotency_key: 'acceptera-' + number,
      })])
    expect(accepted.rows[0].result.role_key).toBe('company_admin')
  } finally { await db.exec('reset role') }
}

export async function companyContext(db: PGlite, employee: string, company: string) {
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated', sub: employee })])
    return (await tx.query<{ ctx: { permissions: string[] } }>(
      'select public.canonical_authenticated_tenant_context($1) as ctx', [company])).rows[0].ctx
  })
}
