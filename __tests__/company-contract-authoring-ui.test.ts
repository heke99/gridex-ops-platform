// Bolagets ägare och bolagsansvariga får formuläret för egna avtal. Kundtjänst får veta vem som gör klart ett avtal med eget pris.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b1'
const io = vi.hoisted(() => ({
  context: { roles: [] as string[], permissions: [] as string[], companyId: '', isPlatformAdmin: false, userId: 'u' },
  ready: {} as Record<string, boolean>, scopes: [] as unknown[], offers: [] as Record<string, unknown>[],
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push() {}, refresh() {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }))
vi.mock('@/app/admin/contracts/actions', () => ({ publishContractVersionAction: '/publicera' }))
vi.mock('@/app/admin/customers/actions', () => ({ createCustomerAction: async () => ({}) }))
vi.mock('@/components/admin/contracts/ContractOfferAdminForm', () => ({
  default: ({ companyId, offer }: { companyId: string; offer: { id: string } | null }) => createElement('form', { 'data-bolag': companyId, 'data-avtal': offer?.id ?? 'nytt' }),
}))
vi.mock('@/lib/contracts/adminRepository', () => ({
  listTenantContractProducts: async (input: { companyId: string }) => {
    io.scopes.push(input.companyId)
    return { rows: io.offers.filter(row => row.company_id === input.companyId), hasNext: false }
  },
}))
vi.mock('@/lib/customer-contracts/db', () => ({
  getContractOfferById: async (offer: string, company: string) => {
    io.scopes.push(company)
    return io.offers.find(row => row.id === offer && row.company_id === company) ?? null
  },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string) => {
    io.scopes.push(company)
    const query = { eq: () => query, order: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: io.ready, error: null }) }
    return query
  },
}))
vi.mock('@/lib/admin/guards', async original => ({
  ...await original<typeof import('@/lib/admin/guards')>(), requireAdminActionAccess: async () => io.context,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))

import CompanyContractAuthoring from '@/app/admin/contracts/CompanyContractAuthoring'
import CustomerIntakeForm from '@/components/admin/customers/CustomerIntakeForm'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { requireContractPermissionAction } from '@/lib/contracts/permissions'

const view = async (editOfferId?: string) => renderToStaticMarkup(await CompanyContractAuthoring({
  companyId: A, editOfferId, zeroInvoiceFee: false, view: 'draft', page: 1, canEdit: true, canActivate: true,
}))
beforeEach(() => {
  io.scopes = []
  io.ready = { has_actor_setting: true, has_brp: true, has_prodat_route: true, has_utilts_route: true, has_sender_identity: true }
  io.offers = [
    { id: 'eget', company_id: A, name: 'Eget avtal', lifecycle_status: 'draft', version_number: 1 },
    { id: 'i-bruk', company_id: A, name: 'I bruk-avtal', lifecycle_status: 'published', internally_sellable_now: true, version_number: 2 },
    { id: 'annat', company_id: B, name: 'Annat bolags avtal', lifecycle_status: 'draft' },
    { id: 'mall', company_id: null, name: 'Plattformens mall', lifecycle_status: 'draft' },
  ]
})

describe('Bolagets avtal', () => {
  it('visar och ändrar bara det egna bolagets avtal', async () => {
    const html = await view('eget')
    expect(html).toContain('data-avtal="eget"')
    expect(html).toContain('Kontrollera och ta i bruk')
    expect(html).toContain('Skapa ny version')
    expect(html).not.toMatch(/Annat bolags avtal|Plattformens mall/)
    expect(new Set(io.scopes)).toEqual(new Set([A]))
  })
  it('visar vad bolaget saknar före knappen och släcker den', async () => {
    expect(await view()).not.toMatch(/disabled=""|Avtal kan inte tas i bruk/)
    io.ready.has_prodat_route = false; io.ready.has_utilts_route = false
    const html = await view()
    expect(html.indexOf('Bolaget behöver godkännas för produktion först')).toBeGreaterThan(-1)
    expect(html.indexOf('Bolaget behöver godkännas för produktion först')).toBeLessThan(html.indexOf('Kontrollera och ta i bruk'))
    expect(html).toMatch(/<button disabled="" aria-describedby="bolaget-innan-avtal"/)
    expect(html).toContain('data-avtal="nytt"')
  })
  it.each(['annat', 'mall'])('öppnar inte %s via adressen', async offer => {
    const html = await view(offer)
    expect(html).toContain('Avtalet hittades inte i det valda bolaget.')
    expect(html).toContain('data-avtal="nytt"')
  })
})

describe('Rätten att ändra avtal', () => {
  const rights = ['contracts.create', 'contracts.create_version', 'contracts.edit_draft', 'contracts.publish', 'pricing.write', 'pricing.publish']
  const as = (role: string, company = A) => { io.context = { roles: [role], permissions: [...getRoleProfilePermissions(role === 'owner' ? 'company_admin' : role),
    // Rätten att publicera pris ligger på rollens rader i databasen.
    ...(['owner', 'company_admin'].includes(role) ? ['pricing.publish'] : [])], companyId: company, isPlatformAdmin: false, userId: 'u' } }
  it.each(['owner', 'company_admin'])('%s får skapa i sitt bolag men inte i ett annat, och når inte hemsidan eller andra beslut', async role => {
    as(role)
    for (const right of rights) {
      await expect(requireContractPermissionAction(right, A), right).resolves.toBeTruthy()
      for (const other of [B, '', null, undefined]) await expect(requireContractPermissionAction(right, other), right).rejects.toThrow('valt bolag')
    }
    for (const right of ['contracts.publish.website', 'contracts.publish.api', 'contracts.permissions.manage', 'contracts.delete_unused', 'contracts.archive', 'contracts.close', 'contracts.pause']) {
      await expect(requireContractPermissionAction(right, A), right).rejects.toThrow('saknar behörigheten')
    }
  })
  it.each(['customer_service_agent', 'customer_service_manager', 'operations_manager', 'finance_readonly'])('%s får inte', async role => {
    as(role)
    for (const right of rights) await expect(requireContractPermissionAction(right, A), right).rejects.toThrow('saknar behörigheten')
  })
})

describe('Eget pris i registreringen', () => {
  const offer = { id: 'o', name: 'Prislista', contract_type: 'fixed', ...Object.fromEntries(['campaign_name', 'fixed_price_ore_per_kwh', 'spot_markup_ore_per_kwh', 'variable_fee_ore_per_kwh', 'monthly_fee_sek', 'invoice_fee_sek', 'start_fee_sek', 'admin_fee_sek', 'break_fee_sek', 'green_fee_mode', 'green_fee_value', 'default_binding_months', 'default_notice_months', 'default_notice_days', 'optional_fee_lines', 'areaPrices'].map(key => [key, null])) }
  const html = (canAuthorContract: boolean, values: Record<string, string>, canChangeCustomers = true) => {
    intake.values = values
    return renderToStaticMarkup(createElement(CustomerIntakeForm, {
      nextStepAccess: { canReadCustomer: true, canReadContracts: true, canReadInfoRequests: true, canRequestData: true, canAuthorContract, canChangeCustomers },
      gridOwners: [], electricitySuppliers: [], priceAreas: [], contractOffers: [offer],
    } as never))
  }
  const status = (text: string) => [...text.matchAll(/<p role="status"[^>]*>([\s\S]*?)<\/p>/g)].map(match => match[1]).join(' ')
  const who = 'Avtal med eget pris behöver göras klart av bolagets ägare eller en bolagsansvarig'
  it('säger direkt vem som gör klart avtalet och vad kundtjänst kan göra i stället', () => {
    for (const values of [{ contractTypeOverride: 'fixed' }, { contractOfferId: 'o', overrideReason: 'Kampanj' }]) {
      const text = html(false, values)
      expect(status(text)).toContain(who)
      expect(status(text)).toContain('Välj ett pris från prislistan')
    }
    // Beskedet finns också där priset skrivs in.
    expect(html(false, {})).toContain(who)
  })
  it('visar kundtjänst prislistan men inga fält för egna priser eller för att ändra en befintlig kund', () => {
    const fields = ['contractTypeOverride', 'overrideReason', 'fixedPriceOrePerKwh', 'monthlyFeeSek', 'bindingMonths', 'optionalFeeLines', 'duplicateResolution', 'existingCustomerId']
    const agent = html(false, { contractOfferId: 'o' }, false)
    for (const field of ['contractOfferId', 'contractSigningMethod', 'facilityId', 'meterPointId']) expect(agent).toContain(`name="${field}"`)
    for (const field of fields) { expect(agent).not.toContain(`name="${field}"`); expect(html(false, {})).toContain(`name="${field}"`) }
    expect(agent).not.toContain('value="update_existing"')
    expect(agent).not.toContain('value="uploaded_signed"')
  })
  it('stör inte prislisteavtal eller den som får göra klart avtalet', () => {
    expect(status(html(false, { contractOfferId: 'o' }))).not.toContain(who)
    for (const values of [{ contractTypeOverride: 'fixed' }, { contractOfferId: 'o' }]) expect(html(true, values)).not.toContain(who)
    expect(status(html(true, { contractTypeOverride: 'fixed', contractSigningMethod: 'send_for_signing' }))).toContain('skicka det därifrån')
  })
})
const intake = vi.hoisted(() => ({ values: {} as Record<string, string> }))
vi.mock('@/app/admin/customers/actionState', async original => {
  const real = await original<typeof import('@/app/admin/customers/actionState')>()
  return { ...real, initialIntakeActionState: { ...real.initialIntakeActionState, get values() { return intake.values } } }
})
