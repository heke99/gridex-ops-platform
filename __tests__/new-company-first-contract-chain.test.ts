import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { currentStaffRoleProfile } from './helpers/currentStaffRoleProfile'
import { applyForwardMigration } from './helpers/forwardMigration'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { getRoleProfilePermissions, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { hasDelegatableContractRole } from '@/lib/contracts/permissions'
import { listContractOffers } from '@/lib/customer-contracts/db'

import { signatureEmailBlocker } from '@/lib/customer-contracts/signatureEmailReadiness'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { buildCreateCustomerParams } from '@/app/admin/customers/actions.part-1'
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => db) }))

const registrar = '00000000-0000-4000-8000-000000003101'
const employee = '00000000-0000-4000-8000-000000003102'
const companyId = '00000000-0000-4000-8000-000000003103'

// PGlite innehåller tabeller och funktioner men inga referensrader.
// Samma rollnamn och tillåtna medlemskap som vid vanlig inbjudan.
// Ingen tilldelning av behörigheter, egna undantag eller beslut för bolaget.
async function prepareRegistration() {
  await prepareServiceRole(db)
  // Bara profilbeskrivningen. Den tomma katalogen ska fortfarande neka alla åtgärder.
  await db.exec(currentStaffRoleProfile)
  await loadRetentionCatalogs(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs'], name => name.startsWith('20260924073337'))
  const price = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await db.exec(price.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await applyForwardMigration(db, '20270120680646_company_start_defaults.sql')
  const mapping = readFileSync('supabase/migrations/20260802203000_canonical_runtime_consistency_hardening.sql', 'utf8')
    .match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)
  if (!mapping) throw Error('Rollernas koppling till medlemskap saknas')
  await db.exec(mapping[0])
  await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
  // Bara den utomstående registreraren får skapa bolaget. Lokala inloggningar ersätter Supabase Auth.
  await db.exec(`insert into auth.users(id,email,email_confirmed_at) values
    ('${registrar}','registrering@example.invalid',now()),('${employee}','bolag@example.invalid',now());
    insert into public.user_profiles(id,email,full_name,user_status) values
    ('${registrar}','registrering@example.invalid','Registrering','active'),('${employee}','bolag@example.invalid','Handlare','active');
    insert into public.admin_users(user_id,role,is_active) values ('${registrar}','super_admin',true);`)
}

it('följer första kundens kedja från ett nytt bolag utan tillagda rättigheter eller godkännanden', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await prepareRegistration()
    await db.exec(`set role service_role; set request.jwt.claims = '{"role":"service_role"}'`)
    const registration = await db.query<{ result: { company_id: string; initial_admin_invitation_id: string } }>(
      'select public.canonical_provision_company($1) as result', [JSON.stringify({
        actor_user_id: registrar, company_id: companyId, name: 'Syntetisk el', slug: 'syntetisk-el',
        organization_number: '999990-1235', industry: 'electricity_supplier', idempotency_key: 'registrera-31',
        primary_contact_email: 'bolag@example.invalid', initial_admin_email: 'bolag@example.invalid',
      })])
    const created = registration.rows[0].result
    expect(created.company_id).toBe(companyId)
    expect(created.initial_admin_invitation_id).toBeTruthy()
    // Endast i minnet. Ingen köarbetare startas. Den lokala mottagaren accepterar själv.
    const accepted = await db.query<{ result: { role_key: string } }>(
      'select public.canonical_accept_tenant_invitation($1) as result', [JSON.stringify({
        actor_user_id: employee, user_id: employee, invitation_id: created.initial_admin_invitation_id,
        idempotency_key: 'acceptera-31',
      })])
    const role = accepted.rows[0].result.role_key
    expect(role).toBe('company_admin')
    expect((await db.query('select user_id,role_key,status from public.company_memberships where company_id=$1', [companyId])).rows)
      .toEqual([{ user_id: employee, role_key: role, status: 'active' }])
    const profile = (await db.query<{ rights: string[] }>('select public.gridex_staff_role_profile_v1($1) as rights', [role])).rows[0].rights
    expect([...profile].sort()).toEqual([...getRoleProfilePermissions(role)].sort())
    expect(profile).toContain('contracts.write')
    expect(profile).not.toContain('contracts.create')
    expect(hasDelegatableContractRole([role])).toBe(false)
    // Den bekräftade användarens verkliga kontext, samma uppslag som i admin/guards.
    await db.exec(`reset role; set role authenticated; set request.jwt.claims = '{"role":"authenticated","sub":"${employee}"}'`)
    const context = (await db.query<{ ctx: { permissions: string[] } }>(
      'select public.canonical_authenticated_tenant_context($1) as ctx', [companyId])).rows[0].ctx
    expect(context).toMatchObject({
      authorized: true, is_platform_admin: false, user_id: employee, selected_company_id: companyId,
      roles: [role], permissions: [],
    })
    expect(hasPermissionRequirement(context.permissions, { allOf: ['customers.write'] })).toBe(false)
    expect(hasPermissionRequirement(context.permissions, { allOf: ['contracts.write'] })).toBe(false)
    await db.exec(`reset role; set request.jwt.claims = '{"role":"service_role"}'`)
    for (const table of ['permissions', 'role_permissions', 'customer_contracts']) {
      expect((await db.query(`select 1 from public.${table} limit 1`)).rows, table).toEqual([])
    }
    // Här slutar användarens kedja. Nedan provas tjänsterna fristående i samma tomma bolag.
    // Samma läsning som Kundregister → Ny kund. Ingen publicerad produkt får antas finnas.
    expect(await listContractOffers({ companyId, activeOnly: true })).toEqual([])
    await db.exec('set role service_role')
    // Separat behörighetsprov i databasen. Inget fiktivt erbjudande eller förhandsgodkännande.
    await expect(db.query(`select public.gridex_create_internal_customer_contract_v1(
      $1,null,null,null,null,'{}'::jsonb,'{}'::jsonb,$2)`, [companyId, employee]))
      .rejects.toMatchObject({ code: '42501', message: 'contract_permission_denied:contracts.create' })
    await db.exec('reset role')
    // Profilen beskriver avsedda rättigheter. Den används inte för att bevilja användaren åtkomst.
    expect(hasPermissionRequirement(profile, { allOf: ['customers.write', 'contracts.write'] })).toBe(true)
    const form = new FormData()
    for (const [field, value] of Object.entries({
      customerType: 'private', firstName: 'Syntetisk', lastName: 'Kund', personalNumber: '199001011239',
      email: 'kund@example.invalid', street: 'Provgatan 1', postalCode: '12345', city: 'Provstad', country: 'SE',
      priceAreaCode: 'SE3', gridAreaCode: 'TES', meterPointId: '735999888000000093', facilityId: '735999888000000093',
      intakeFlowType: 'switch', requestedStartMode: 'earliest_possible', contractSigningMethod: 'draft',
      contractTypeOverride: 'fixed', fixedPriceOrePerKwh: '75', overrideReason: 'Syntetiskt provavtal',
    })) form.append(field, value)
    const input = buildCreateCustomerParams(form, employee, companyId)
    const manual = await createCustomerGraph(input)
    expect(manual.__createdContractId).toBeTruthy()
    expect(manual.__createdGridOwnerId).toBeNull()
    expect(manual.__signingLink).toBeNull()
    expect((await db.query('select id,status,signed_at from public.customer_contracts where company_id=$1', [companyId])).rows)
      .toEqual([{ id: manual.__createdContractId, status: 'draft', signed_at: null }])
    expect(await signatureEmailBlocker(companyId)).toContain('Signeringslänken kan inte skickas')
    for (const table of ['user_permissions', 'user_permission_overrides', 'tenant_contract_assignments',
      'customer_contract_signature_requests', 'supplier_switch_requests', 'ediel_messages',
      'ediel_outbox', 'customer_supply_periods', 'metering_values', 'billing_underlays', 'customer_invoices']) {
      expect((await db.query(`select 1 from public.${table} where company_id=$1`, [companyId])).rows, table).toEqual([])
    }
  } finally { await db.close() }
}, 300_000)
