// No Ediel masterplan ID: owner decision 2026-12-02: tenant billing configuration in OPS
// Proved through the real server action saveBillingSettingsAction and lib/billing/billingSettings:
// - an actor without billing.settings.manage gets a refusal and nothing is written (no RPC);
// - the company always comes from the server context: a form rendered for another company is refused, and a
//   company id posted in the form is never used;
// - invalid input returns field errors from the server and writes nothing;
// - a paused company writes nothing;
// - a valid save calls the single native writer once with the server company, actor and expected revision, and
//   native refusals (permission, revision conflict, validation) become clear Swedish messages.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const actor = '00000000-0000-4000-8000-0000000000a1'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  selectedCompanyId: '' as string | null,
  companyOperational: true,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: { data: null as unknown, error: null as null | { code: string; message: string } },
  revalidated: [] as string[],
}))

vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: vi.fn(async (requirement: string[] | PermissionRequirement) => {
    const normalized = Array.isArray(requirement) ? { allOf: requirement } : requirement
    if (!hasPermissionRequirement(io.permissions, normalized)) throw new Error('Forbidden')
    return { userId: actor, email: null, roles: [], isAdmin: true, isPlatformAdmin: false, companyId: io.selectedCompanyId, permissions: io.permissions }
  }),
}))
vi.mock('@/lib/tenant/governance', () => ({
  requireCompanyOperationalForWrites: vi.fn(async (companyId: string) => {
    if (!io.companyOperational) throw new Error('Pausat: ny drift är blockerad för bolaget. Historik kan fortfarande läsas.')
    return { id: companyId, status: 'active' }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => { io.rpcCalls.push({ name, args }); return io.rpcResult }),
    from: () => { throw new Error('Unexpected table access from the save action') },
  },
}))

import { saveBillingSettingsAction } from '@/app/admin/billing/settings/actions'
import { IDLE_BILLING_SETTINGS_STATE } from '@/lib/billing/billingSettingsModel'

function form(values: Record<string, string> = {}) {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    expected_company_id: companyA,
    expected_revision: '0',
    payment_terms_due_days: '30',
    distribution_method: 'customer_choice',
    ocr_policy: 'invoice_number',
    payment_reference_policy: 'ocr',
    ...values,
  })) data.set(key, value)
  return data
}

beforeEach(() => {
  io.permissions = ['billing_underlay.read', 'billing.settings.manage']
  io.selectedCompanyId = companyA
  io.companyOperational = true
  io.rpcCalls = []
  io.rpcResult = { data: { revision: 1, changed: true, profileId: `ops:${companyA}:r1` }, error: null }
  io.revalidated = []
})

describe('saveBillingSettingsAction', () => {
  it.each([
    [['billing_underlay.read']],
    [['billing_underlay.read', 'billing_underlay.export', 'pricing.write', 'users.write']],
  ])('refuses an actor without billing.settings.manage (%j) without writing', async (permissions) => {
    io.permissions = permissions
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form())).resolves.toEqual({
      status: 'error', message: 'Du saknar behörighet att ändra faktureringsinställningar för bolaget.',
    })
    expect(io.rpcCalls).toEqual([])
  })

  it('refuses a form rendered for another company and never uses a posted company id', async () => {
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form({ expected_company_id: companyB }))).resolves.toEqual({
      status: 'error', message: 'Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och kontrollera inställningarna igen.',
    })
    expect(io.rpcCalls).toEqual([])
    io.selectedCompanyId = null
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form())).resolves.toMatchObject({ status: 'error', message: 'Välj ett bolag innan du ändrar faktureringsinställningar.' })
    expect(io.rpcCalls).toEqual([])
    io.selectedCompanyId = companyA
    await saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form({ company_id: companyB, p_company_id: companyB }))
    expect(io.rpcCalls.map(call => call.args.p_company_id)).toEqual([companyA])
  })

  it('returns server field errors and writes nothing', async () => {
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form({ payment_terms_due_days: '120', distribution_method: 'fax' }))).resolves.toEqual({
      status: 'error',
      message: 'Kontrollera de markerade fälten.',
      fieldErrors: { paymentTermsDueDays: 'Ange betalvillkor som hela dagar, minst 20 och högst 90.', distributionMethod: 'Välj hur fakturor skickas.' },
    })
    expect(io.rpcCalls).toEqual([])
  })

  it('writes nothing for a company that is not operational', async () => {
    io.companyOperational = false
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form())).resolves.toEqual({
      status: 'error', message: 'Pausat: ny drift är blockerad för bolaget. Historik kan fortfarande läsas.',
    })
    expect(io.rpcCalls).toEqual([])
  })

  it('saves through the single native writer with the server company, actor and expected revision', async () => {
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form({ payment_terms_due_days: '20', distribution_method: 'email' }))).resolves.toEqual({
      status: 'saved', revision: 1,
      message: 'Faktureringsinställningarna sparades (version 1). De gäller fakturor som bereds från och med nu; redan beredda fakturor behåller sina värden.',
    })
    expect(io.rpcCalls).toEqual([{
      name: 'gridex_save_company_billing_settings_v1',
      args: {
        p_company_id: companyA, p_actor_user_id: actor, p_expected_revision: 0,
        p_settings: { payment_terms_due_days: 20, distribution_method: 'email', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' },
      },
    }])
    expect(io.revalidated).toEqual(['/admin/billing/settings', '/admin/billing'])
  })

  it('reports an identical save as unchanged', async () => {
    io.rpcResult = { data: { revision: 3, changed: false, profileId: `ops:${companyA}:r3` }, error: null }
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form({ expected_revision: '3' }))).resolves.toEqual({
      status: 'unchanged', revision: 3, message: 'Inga ändringar att spara.',
    })
  })

  it.each([
    [{ code: '42501', message: 'billing_settings_permission_denied' }, 'Du saknar behörighet att ändra faktureringsinställningar för bolaget.'],
    [{ code: '40001', message: 'billing_settings_revision_conflict' }, 'Inställningarna har ändrats av någon annan sedan sidan visades. Ladda om sidan och gör ändringen igen.'],
    [{ code: '22023', message: 'billing_settings_invalid' }, 'Inställningarna kunde inte valideras. Kontrollera fälten och försök igen.'],
    [{ code: '55000', message: 'billing_settings_company_not_operational' }, 'Bolaget är inte i drift. Inställningarna kan inte ändras just nu.'],
    [{ code: 'XX000', message: 'connection reset' }, 'Faktureringsinställningarna kunde inte sparas. Försök igen.'],
  ])('maps the native refusal %j to a clear message', async (error, message) => {
    io.rpcResult = { data: null, error }
    await expect(saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form())).resolves.toEqual({ status: 'error', message })
    expect(io.revalidated).toEqual([])
  })
})
