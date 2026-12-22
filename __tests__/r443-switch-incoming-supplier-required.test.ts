// r443: NOT NULL-konvergens
// Ägarbeslut (strikt): varje leverantörsbyte har en ny leverantör. Prod håller
// supplier_switch_requests.incoming_supplier_name NOT NULL, och 20261223900000 tar bort prods
// vilseledande default 'Gridex'. Admin-åtgärden kräver därför ny leverantör i alla riktningar,
// även manual, och stoppar innan något skrivs (anläggningen uppdateras inte). Med angiven
// leverantör fortsätter åtgärden förbi kontrollen till livscykelvakten (sentinel).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  siteUpdates: [] as Array<Record<string, unknown>>,
  ownSupplier: null as null | { id: string; name: string; org_number: string | null },
}))

const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'
const SITE = 'a4430000-0000-4000-8000-000000000040'
const USER = 'a4430000-0000-4000-8000-000000000099'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: vi.fn(async () => ({ companyIds: [COMPANY] })) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: vi.fn(async (companyId: string) => companyId) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from: (table: string) => {
      if (table !== 'customer_sites') throw new Error(`unexpected_table_${table}`)
      return {
        update: (payload: Record<string, unknown>) => {
          state.siteUpdates.push(payload)
          const chain = { eq: () => chain, then: (resolve: (v: unknown) => void) => resolve({ error: null }) }
          return chain
        },
      }
    },
  }),
}))
vi.mock('@/lib/masterdata/db', () => ({
  findElectricitySupplierMatch: vi.fn(async () => null),
  saveElectricitySupplier: vi.fn(async () => { throw new Error('unexpected_supplier_save') }),
}))
vi.mock('@/lib/masterdata/selfSupplier', () => ({
  resolveOwnElectricitySupplier: vi.fn(async () => ({ supplier: state.ownSupplier })),
  setOwnElectricitySupplier: vi.fn(async () => { throw new Error('unexpected_own_supplier_write') }),
}))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: vi.fn() }))
vi.mock('@/lib/operations/db', () => ({
  createSupplierSwitchEvent: vi.fn(),
  findCustomerSiteById: vi.fn(async () => ({ id: SITE, company_id: COMPANY, customer_id: CUSTOMER,
    current_supplier_name: null, current_supplier_org_number: null })),
  findOpenSupplierSwitchRequestForSite: vi.fn(),
  listMeteringPointsForSite: vi.fn(),
  listPowersOfAttorneyByCustomerId: vi.fn(),
  syncOperationTasksFromReadiness: vi.fn(),
}))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({
  assertNoActiveSwitchLifecycleBlock: vi.fn(async () => { throw new Error('r443_sentinel_past_supplier_checks') }),
}))
// Ångerfristens spärr har egna tester; här finns inget konsumentavtal inom fristen.
vi.mock('@/lib/customer-operations/supplyStartWithdrawalHold', async original => ({
  ...await original<typeof import('@/lib/customer-operations/supplyStartWithdrawalHold')>(),
  resolveSupplyStartWithdrawalFloor: vi.fn(async () => ({ unavailable: false, earliestStartDay: null })),
}))
vi.mock('@/lib/grid-owners/verification', () => ({ assertGridOwnerVerifiedForSwitch: vi.fn() }))

import { createDynamicSupplierSwitchRequestAction } from '@/app/admin/customers/[id]/switch-create-actions'

const T = 30_000
const OWN = { id: 'a4430000-0000-4000-8000-0000000000a1', name: 'Egen Elhandel AB', org_number: '556000-0001' }

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ customer_id: CUSTOMER, site_id: SITE, ...fields })) data.set(key, value)
  return data
}

beforeEach(() => {
  state.siteUpdates.length = 0
  state.ownSupplier = OWN
})

describe('r443 leverantörsbyte kräver ny leverantör i alla riktningar', () => {
  it('manual utan ny leverantör stoppas innan något skrivs, även med egen och nuvarande leverantör', async () => {
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'manual',
      current_supplier_name: 'Nuvarande Elhandel AB' })))
      .rejects.toThrow('Ny/incoming leverantör måste anges för leverantörsbytet.')
    // Blanktecken räknas inte som en leverantör.
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'manual',
      current_supplier_name: 'Nuvarande Elhandel AB', incoming_supplier_name: '   ' })))
      .rejects.toThrow('Ny/incoming leverantör måste anges för leverantörsbytet.')
    expect(state.siteUpdates).toHaveLength(0)
  }, T)

  it('from_us utan ny leverantör behåller sitt meddelande', async () => {
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'from_us' })))
      .rejects.toThrow('Vid byte från oss måste ny/incoming leverantör anges.')
    expect(state.siteUpdates).toHaveLength(0)
  }, T)

  it('to_us utan egen leverantör och utan ny leverantör behåller sitt meddelande', async () => {
    state.ownSupplier = null
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'to_us' })))
      .rejects.toThrow('Ingen egen leverantör kunde identifieras automatiskt. Välj eller skriv inkommande leverantör manuellt.')
    expect(state.siteUpdates).toHaveLength(0)
  }, T)

  it('manual med ny leverantör och to_us med egen leverantör passerar kontrollen', async () => {
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'manual',
      current_supplier_name: 'Nuvarande Elhandel AB', incoming_supplier_name: 'Annan Elhandel AB' })))
      .rejects.toThrow('r443_sentinel_past_supplier_checks')
    await expect(createDynamicSupplierSwitchRequestAction(form({ switch_direction: 'to_us',
      current_supplier_name: 'Nuvarande Elhandel AB' })))
      .rejects.toThrow('r443_sentinel_past_supplier_checks')
    expect(state.siteUpdates).toEqual([
      expect.objectContaining({ current_supplier_name: 'Nuvarande Elhandel AB', updated_by: USER }),
      expect.objectContaining({ current_supplier_name: 'Nuvarande Elhandel AB', updated_by: USER }),
    ])
  }, T)
})
