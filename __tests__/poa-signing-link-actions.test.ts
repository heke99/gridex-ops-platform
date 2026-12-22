// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
// Staff actions on the customer card: poa.write + customers.read, tenant bound.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireAdminActionAccess: vi.fn(),
  requireCompanyOperationalActionAccess: vi.fn(),
  resolveAdminTenantReadScope: vi.fn(),
  tenantSelect: vi.fn(),
  createAndSendPoaSigningLink: vi.fn(),
  revokePoaSigningLink: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock('server-only', () => ({}))
const guarded = vi.hoisted(() => ({ access: vi.fn(async (_input: unknown) => 'none') }))
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: guarded.access }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: mocks.requireAdminActionAccess,
  requireCompanyOperationalActionAccess: mocks.requireCompanyOperationalActionAccess,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: mocks.resolveAdminTenantReadScope }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: mocks.tenantSelect }))
vi.mock('@/lib/customers/poaSigningLink', () => ({
  createAndSendPoaSigningLink: mocks.createAndSendPoaSigningLink,
  revokePoaSigningLink: mocks.revokePoaSigningLink,
}))

import { revokePoaSigningLinkAction, startPoaSigningLinkAction } from '@/app/admin/customers/[id]/poa-signing-link-actions'
import { RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { PoaSigningLinkInputError } from '@/lib/customers/poaSigningLinkModel'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const LINK = '00000000-0000-4000-8000-000000000201'
const USER = '00000000-0000-4000-8000-0000000000e1'
const idle = { status: 'idle' as const, message: '' }

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
function customerFound(found: boolean) {
  const query = { eq: vi.fn(() => query), maybeSingle: vi.fn(async () => ({ data: found ? { id: CUSTOMER } : null, error: null })) }
  mocks.tenantSelect.mockReturnValue(query)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireAdminActionAccess.mockResolvedValue({ userId: USER, companyId: COMPANY, permissions: ['poa.write', 'customers.read'] })
  mocks.resolveAdminTenantReadScope.mockResolvedValue({ isPlatformAdmin: false, companyId: COMPANY })
  mocks.requireCompanyOperationalActionAccess.mockResolvedValue({ userId: USER, companyId: COMPANY })
  customerFound(true)
})

describe('starting a link from the customer card', () => {
  it('requires both poa.write and customers.read in the customer company and sends the link', async () => {
    mocks.createAndSendPoaSigningLink.mockResolvedValue({ delivery: 'sent', recipientEmail: 'rita@b.example.invalid' })
    const state = await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT,
      representative_name: 'Rita R', representative_role: 'firmatecknare', representative_email: 'rita@b.example.invalid',
      representative_personal_number: '' }))
    expect(state).toEqual({ status: 'success', message: 'Fullmaktslänken är skickad till rita@b.example.invalid.' })
    const permissions = { allOf: ['poa.write', 'customers.read'] }
    expect(mocks.requireAdminActionAccess).toHaveBeenCalledWith(permissions)
    expect(mocks.requireCompanyOperationalActionAccess).toHaveBeenCalledWith(COMPANY, permissions)
    expect(mocks.tenantSelect).toHaveBeenCalledWith(COMPANY, 'customers', 'id')
    expect(mocks.createAndSendPoaSigningLink).toHaveBeenCalledWith({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT,
      actorUserId: USER, recipientEmail: null,
      representative: { name: 'Rita R', role: 'firmatecknare', email: 'rita@b.example.invalid', personalNumber: null },
      validity: { starts: null, start_date: null, ends: null, months: null, end_date: null } })
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/admin/customers/${CUSTOMER}`)
  })

  it('a protected customer without the permission gets no link and no mail', async () => {
    guarded.access.mockResolvedValueOnce('denied')
    const state = await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT }))
    expect(state).toEqual({ status: 'error', message: RESTRICTED_CUSTOMER_MESSAGE })
    expect(guarded.access).toHaveBeenCalledWith({ companyId: COMPANY, actorUserId: USER, customerId: CUSTOMER, subject: 'power_of_attorney' })
    expect(mocks.createAndSendPoaSigningLink).not.toHaveBeenCalled()
  })

  it('passes the staff validity choice from the form to be validated and frozen with the link', async () => {
    mocks.createAndSendPoaSigningLink.mockResolvedValue({ delivery: 'sent', recipientEmail: 'kund@example.invalid' })
    await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT, poa_validity_starts: 'fixed_date',
      poa_validity_start_date: '2027-01-15', poa_validity_ends: 'end_date', poa_validity_months: '12', poa_validity_end_date: '2027-12-31' }))
    expect(mocks.createAndSendPoaSigningLink).toHaveBeenCalledWith(expect.objectContaining({
      validity: { starts: 'fixed_date', start_date: '2027-01-15', ends: 'end_date', months: '12', end_date: '2027-12-31' } }))
  })

  it('refuses another company’s customer and a missing permission without creating a link', async () => {
    customerFound(false)
    expect(await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT })))
      .toEqual({ status: 'error', message: 'Kunden hittades inte.' })
    customerFound(true)
    mocks.requireCompanyOperationalActionAccess.mockRejectedValueOnce(new Error('Du saknar aktiv ändringsbehörighet för valt bolag.'))
    expect(await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT })))
      .toEqual({ status: 'error', message: 'Du saknar behörighet att skicka fullmaktslänkar.' })
    mocks.requireAdminActionAccess.mockRejectedValueOnce(new Error('Forbidden'))
    expect((await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT }))).status).toBe('error')
    expect(mocks.createAndSendPoaSigningLink).not.toHaveBeenCalled()
  })

  it('shows refusals as safe messages and never raw errors', async () => {
    mocks.createAndSendPoaSigningLink.mockRejectedValueOnce(new PoaSigningLinkInputError('Kunden har redan en giltig fullmakt för anläggningen.'))
    expect(await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT })))
      .toEqual({ status: 'error', message: 'Kunden har redan en giltig fullmakt för anläggningen.' })
    mocks.createAndSendPoaSigningLink.mockRejectedValueOnce(new Error('relation "x" does not exist'))
    expect((await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT }))).message)
      .toBe('Fullmaktslänken kunde inte skapas. Läs om kundkortet och försök igen.')
    expect((await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: 'x' }))).message)
      .toBe('Välj avtalet fullmakten gäller.')
  })

  it('reports a link whose e-mail could not be queued', async () => {
    mocks.createAndSendPoaSigningLink.mockResolvedValue({ delivery: 'send_failed', recipientEmail: 'k@example.invalid' })
    expect(await startPoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, contract_id: CONTRACT })))
      .toMatchObject({ status: 'error', message: expect.stringMatching(/kunde inte köas/) })
  })
})

describe('revoking a link', () => {
  it('revokes within the actor company only', async () => {
    mocks.revokePoaSigningLink.mockResolvedValue({ status: 'revoked' })
    expect(await revokePoaSigningLinkAction(idle, form({ customer_id: CUSTOMER, link_id: LINK, reason: 'Fel mottagare' })))
      .toMatchObject({ status: 'success' })
    expect(mocks.revokePoaSigningLink).toHaveBeenCalledWith({ companyId: COMPANY, linkId: LINK, actorUserId: USER, reason: 'Fel mottagare' })
  })
})
