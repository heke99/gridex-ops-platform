import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// Den riktiga kundregistreringen från formulär till kommandot som sparar. Bara inloggningen, kundmatchningen och databasen är utbytta.
const io = vi.hoisted(() => ({ rights: [] as string[], match: [] as unknown[], save: vi.fn(), ui: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('react', async importOriginal => ({ ...await importOriginal<typeof import('react')>(), useActionState: () => [io.ui, vi.fn(), false] }))
vi.mock('@/app/admin/customers/actions', () => ({ createCustomerAction: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ createCustomerDataRequestPackageAction: vi.fn() }))
vi.mock('@/components/admin/customers/CustomerIntakeEnhancer', () => ({ default: () => null }))
vi.mock('@/components/admin/customers/CustomerActionsMenu', () => ({ default: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({ requireAdminCustomerIntakeContext: async () => ({ actor: { userId: 'person', permissions: io.rights }, companyId: 'bolag' }) }))
vi.mock('@/lib/admin/guards', () => ({ isPlatformAdminContext: () => false }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: io.match }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/customers/canonicalOnboarding')>(), onboardCustomerGraph: io.save }))
vi.mock('@/lib/intakes/customerApplicationIntakes', () => ({
  getOrCreateCustomerApplicationIntake: async () => ({ created: true, intake: { id: 'rad', status: 'received', result: {}, updated_at: new Date().toISOString() } }),
  completeCustomerApplicationIntake: async () => undefined, failCustomerApplicationIntake: async () => undefined }))
vi.mock('@/lib/supabase/service', () => {
  const query: unknown = new Proxy(() => undefined, { get: (_target, key) => key === 'then' ? (done: (value: unknown) => void) => done({ data: [], error: null }) : () => query })
  return { supabaseService: { from: () => query, rpc: () => query } }
})
import { initialIntakeActionState } from '@/app/admin/customers/actionState'
import { createCustomerAction } from '@/app/admin/customers/actions.part-3'
import CustomerIntakeForm from '@/components/admin/customers/CustomerIntakeForm'

const EXISTS = 'Kunden finns redan. Be en ansvarig lägga till avtalet.'
const CUSTOMER = '11111111-1111-4111-8111-111111111111'
const register = async (extra: Record<string, string> = {}) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ customerType: 'private', firstName: 'Testa', lastName: 'Exempel', email: 'testa@person.test', country: 'SE', ...extra })) form.set(key, value)
  return createCustomerAction(initialIntakeActionState, form)
}
const shown = (state: Awaited<ReturnType<typeof register>>) => JSON.stringify([state.message, state.fieldErrors])
beforeEach(() => {
  io.rights = ['customers.register', 'customers.read', 'contracts.read']; io.match = []; io.ui = { ...initialIntakeActionState }
  // Databasen hittar en kund som redan finns.
  io.save.mockReset().mockResolvedValue({ ok: false, code: 'ambiguous_customer_match', correlation_id: 'spår' })
})

describe('den som bara får registrera nya kunder', () => {
  it.each([
    ['valt kundnummer', { existingCustomerId: CUSTOMER }],
    ['lägg till avtal', { duplicateResolution: 'add_contract_to_existing' }],
    ['lägg till anläggning', { duplicateResolution: 'add_site_to_existing' }],
    ['ändra kunden', { duplicateResolution: 'update_existing' }],
  ])('%s på en befintlig kund stoppas innan något sparas', async (_name, extra) => {
    const state = await register(extra)
    expect(state.status).toBe('error')
    expect(shown(state)).toContain(EXISTS)
    expect(io.save).not.toHaveBeenCalled()
  })
  it('en kund som känns igen kopplas inte automatiskt, och databasen prövar samma sak', async () => {
    const state = await register()
    expect(io.save).toHaveBeenCalledOnce()
    expect(io.save.mock.calls[0][0]).toMatchObject({ company_id: 'bolag', matching_policy: 'create_only', existing_customer_id: null, update_existing: false })
    expect(state).toMatchObject({ status: 'error', message: EXISTS, createdCustomerId: null })
  })
  it('samma personnummer stoppas redan innan databasen anropas', async () => {
    io.match = [{ matchedBy: 'personal_number', customer: { id: CUSTOMER, customer_number: 'K1' } }]
    expect(await register()).toMatchObject({ status: 'error', message: EXISTS })
    expect(io.save).not.toHaveBeenCalled()
  })
  it('inte heller "skapa separat" ger en andra kund', async () => {
    await register({ duplicateResolution: 'create_separate_confirmed' })
    expect(io.save.mock.calls[0][0]).toMatchObject({ matching_policy: 'create_only' })
  })
})
it.each([
  [{}, 'create_separate'], [{ duplicateResolution: 'add_contract_to_existing' }, 'link_unique'],
  [{ duplicateResolution: 'add_contract_to_existing', existingCustomerId: CUSTOMER }, 'link_selected'],
])('den som får ändra kunder har kvar alla val: %o', async (extra, policy) => {
  io.rights = ['customers.write']
  await register(extra)
  expect(io.save.mock.calls[0][0]).toMatchObject({ matching_policy: policy })
})
it('valen visas bara för den som får ändra kunder', () => {
  const page = (canChangeCustomers: boolean) => renderToStaticMarkup(createElement(CustomerIntakeForm, { gridOwners: [], electricitySuppliers: [], priceAreas: [], contractOffers: [],
    nextStepAccess: { canReadCustomer: true, canReadContracts: true, canReadInfoRequests: false, canRequestData: false, canChangeCustomers } } as never))
  for (const field of ['duplicateResolution', 'existingCustomerId', 'duplicateOverrideReason']) {
    expect(page(false)).not.toContain(`name="${field}"`)
    expect(page(true)).toContain(`name="${field}"`)
  }
})
