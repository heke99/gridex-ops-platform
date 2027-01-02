import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companyContext, customerStartCatalog, newCompany } from './helpers/customerStartCatalog'
import { createCustomerAction } from '@/app/admin/customers/actions.part-3'
import { initialIntakeActionState } from '@/app/admin/customers/actionState'
import { requireAdminCustomerIntakeContext } from '@/lib/customers/adminIntakeScope'
import { listContractOffers } from '@/lib/customer-contracts/db'
import { canSendSignatureForCompany } from '@/lib/tenant/governance'
import { sendContractSignatureLinkAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import { signatureEmailBlocker } from '@/lib/customer-contracts/signatureEmailReadiness'

const employee = '00000000-0000-4000-8000-000000003802'
const companyId = '00000000-0000-4000-8000-000000003803'
let db: PGlite

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  unstable_rethrow: () => undefined,
  redirect: (url: string) => { throw Error(decodeURIComponent(url)) },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: companyId }) }) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: employee } }, error: null }) },
    rpc: async (name: string, args: { p_selected_company_id: string }) => {
      expect(name).toBe('canonical_authenticated_tenant_context')
      expect(args.p_selected_company_id).toBe(companyId)
      return { data: await companyContext(db, employee, args.p_selected_company_id), error: null }
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => db)
  return { supabaseService: { ...client, from: (table: string) => {
    const query = client.from(table)
    // PostgREST hämtar medlemskapets bolag genom den här främmande nyckeln.
    if (table === 'company_memberships') Object.assign(query, { embeds: { companies: 'company_id' } })
    return Object.assign(query, { overrideTypes: () => query })
  } } }
})

it('provar kundintaget med produktens rollkatalog och enbart den accepterade inbjudan', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await customerStartCatalog(db)
    await newCompany(db, companyId, employee, 1)
    const { actor, companyId: selected } = await requireAdminCustomerIntakeContext()
    expect(selected).toBe(companyId)
    expect(actor).toMatchObject({
      userId: employee, isPlatformAdmin: false, roles: ['company_admin'], companyId,
      permissions: expect.arrayContaining(['customers.write', 'contracts.write', 'communication.write',
        'ediel.source.review', 'billing_underlay.write']),
    })
    expect(actor.permissions).not.toContain('contracts.create')
    expect(await listContractOffers({ companyId, activeOnly: true })).toEqual([])
    const form = new FormData()
    for (const [field, value] of Object.entries({
      customerType: 'private', firstName: 'Syntetisk', lastName: 'Kund', personalNumber: '199001011239',
      email: 'kund@example.invalid', street: 'Provgatan 1', postalCode: '12345', city: 'Provstad', country: 'SE',
      priceAreaCode: 'SE3', gridAreaCode: 'TES', meterPointId: '735999888000000093', facilityId: '735999888000000093',
      intakeFlowType: 'switch', requestedStartMode: 'earliest_possible', contractSigningMethod: 'draft',
      contractTypeOverride: 'fixed', fixedPriceOrePerKwh: '75', overrideReason: 'Syntetiskt provavtal',
    })) form.append(field, value)
    const result = await createCustomerAction(initialIntakeActionState, form)
    expect(result, result.message ?? undefined).toMatchObject({ status: 'success', gridOwnerMissing: true, createdGridOwnerId: null })
    expect(result.createdContractId).toBeTruthy()
    expect((await db.query('select id,status,signed_at from public.customer_contracts where company_id=$1', [companyId])).rows)
      .toEqual([{ id: result.createdContractId, status: 'draft', signed_at: null }])
    const emailBlocker = await signatureEmailBlocker(companyId)
    expect(emailBlocker).toContain('Signeringslänken kan inte skickas')
    expect(await canSendSignatureForCompany(companyId)).toBe(false)
    const sign = new FormData()
    sign.set('customer_id', result.createdCustomerId!)
    sign.set('contract_id', result.createdContractId!)
    sign.set('recipient_email', 'kund@example.invalid')
    sign.set('signature_command_id', '00000000-0000-4000-8000-000000003809')
    await expect(sendContractSignatureLinkAction(sign)).rejects.toThrow('?error=Be bolagets administratör kontrollera din behörighet innan du fortsätter.')
    // Ett redan registrerat bolag får rätten via rollen. Företagets driftspärr står kvar.
    await applyForwardMigration(db, '20270120680651_request_saved_contract_signature.sql')
    const after = await companyContext(db, employee, companyId)
    expect(after.permissions).toContain('contracts.request_signature')
    expect(after.permissions).not.toContain('contracts.create')
    // Ägarbeslut 2027-01-02: bolagsansvarig i ett redan registrerat bolag får skapa egna avtal.
    await applyForwardMigration(db, '20270120680760_company_admin_contract_authoring.sql')
    await applyForwardMigration(db, '20270120680761_contract_permission_per_company.sql')
    await applyForwardMigration(db, '20270120680762_customer_service_registers_customers.sql')
    expect((await companyContext(db, employee, companyId)).permissions).toEqual(expect.arrayContaining([
      'contracts.create', 'contracts.create_version', 'contracts.edit_draft', 'contracts.publish', 'pricing.publish']))
    await expect(sendContractSignatureLinkAction(sign)).rejects.toThrow('Bolaget måste vara aktivt')
    for (const table of ['user_permissions', 'user_permission_overrides', 'tenant_contract_assignments',
      'customer_contract_signature_requests', 'supplier_switch_requests', 'ediel_messages',
      'ediel_outbox', 'customer_supply_periods', 'metering_values', 'billing_underlays', 'customer_invoices']) {
      expect((await db.query(`select 1 from public.${table} where company_id=$1`, [companyId])).rows, table).toEqual([])
    }
  } finally { await db.close() }
}, 300_000)
