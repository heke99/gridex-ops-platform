// Ägarbeslut 2026-12-31: bolagets val och personalens kontroll av den som skrivit under för ett företag.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const COMPANY = '00000000-0000-4000-8000-000000000001', POA = '00000000-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ rows: [] as object[], mode: 'accept_statement', rpc: vi.fn(), verify: vi.fn(), scope: null as string | null, write: true, access: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.access }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/operations/db', () => ({ canWriteOperationTaskCompany: async () => io.write }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.verify }) }))
vi.mock('@/lib/customer-contracts/terminationGridNotice', () => ({}))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({}))
vi.mock('@/lib/customer-notifications/assignedSupplyInformation', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'order', 'limit']) q[name] = () => q
    q.maybeSingle = async () => ({ data: { signer_authority_mode: io.mode }, error: null })
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === 'powers_of_attorney' ? io.rows : [], error: null }).then(resolve)
    return q
  }
  return { supabaseService: { from, rpc: io.rpc } }
})
import { companySignerPanel } from '@/app/admin/operations/lagkrav/companySignerPanel'
import { confirmCompanySignerAction, refuseCompanySignerAction, setSignerAuthorityModeAction } from '@/app/admin/operations/lagkrav/actions'
import { readFeedback } from '@/app/admin/operations/lagkrav/feedback'

const panel = async (extra = {}) => renderToStaticMarkup(await companySignerPanel({ companyId: COMPANY, canOpenCustomer: true, canChange: true, canReview: true, ...extra }))
async function run(action: (form: FormData) => Promise<void>, fields: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ company_id: COMPANY, ...fields })) form.set(key, value)
  const url = new URL(await action(form).then(() => '', (error: Error) => error.message), 'https://example.invalid')
  return readFeedback(url.searchParams.get('status'), url.searchParams.get('message'))
}
beforeEach(() => {
  vi.stubGlobal('React', React); vi.clearAllMocks()
  io.rows = [{ id: POA, customer_id: 'k', signed_at: '2026-12-31T10:00:00Z', signer_name: 'Provkunden AB', fullmakt_snapshot: { company_signer: { name: 'Prov Tecknare', role: 'Vd' } } }]
  io.mode = 'accept_statement'; io.scope = COMPANY; io.write = true
  io.access.mockResolvedValue({ userId: 'u' }); io.rpc.mockResolvedValue({ data: true, error: null }); io.verify.mockResolvedValue({ data: { status: 'signed' }, error: null })
})

it('visar båda valen, vem som ansvarar och vem som väntar på kontroll', async () => {
  const html = await panel()
  expect(html).toContain('Godta undertecknarens intyg')
  expect(html).toContain('Vi kontrollerar behörigheten själva först')
  expect(html).toContain('Det är ert bolag som ansvarar')
  expect(html).toContain('Prov Tecknare, Vd')
  expect(html).toMatch(/checked=""[^>]*value="accept_statement"|value="accept_statement"[^>]*checked/)
  const readOnly = await panel({ canChange: false, canReview: false })
  expect(readOnly).not.toContain('<button')
})
it('sparar bara ett känt val i det egna bolaget', async () => {
  expect(await run(setSignerAuthorityModeAction, { mode: 'company_checks_first' })).toContain('Valet är sparat')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_set_signer_authority_mode_v1', { p_company_id: COMPANY, p_actor_user_id: 'u', p_mode: 'company_checks_first' })
  expect(io.access).toHaveBeenCalledWith(['contracts.write'])
  io.rpc.mockClear()
  expect(await run(setSignerAuthorityModeAction, { mode: 'annat' })).toContain('kunde inte sparas')
  io.scope = '00000000-0000-4000-8000-000000000009'
  expect(await run(setSignerAuthorityModeAction, { mode: 'accept_statement' })).toContain('det här bolaget')
  io.scope = COMPANY; io.write = false
  expect(await run(setSignerAuthorityModeAction, { mode: 'accept_statement' })).toContain('det här bolaget')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('godkänner eller nekar bara en fullmakt som väntar i bolaget', async () => {
  expect(await run(confirmCompanySignerAction, { power_of_attorney_id: POA })).toContain('Kontrollen är klar')
  expect(io.verify).toHaveBeenCalledExactlyOnceWith('gridex_verify_power_of_attorney_v1', { p_power_of_attorney_id: POA, p_decision_reason: null })
  expect(await run(refuseCompanySignerAction, { power_of_attorney_id: POA })).toContain('återkallad')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_refuse_company_signer_v1', { p_company_id: COMPANY, p_actor_user_id: 'u', p_power_of_attorney_id: POA })
  io.rows = []; io.verify.mockClear(); io.rpc.mockClear()
  expect(await run(confirmCompanySignerAction, { power_of_attorney_id: POA })).toContain('väntar inte längre')
  expect(await run(refuseCompanySignerAction, { power_of_attorney_id: POA })).toContain('väntar inte längre')
  expect(io.verify).not.toHaveBeenCalled(); expect(io.rpc).not.toHaveBeenCalled()
})

it('döljer undertecknarens namn när kunden är skyddad, men inte för andra kunder', async () => {
  const { maskProtectedCustomers } = await import('@/lib/customers/protectedCustomerMask')
  const row = (customer: string) => ({ id: POA, customer_id: customer, signed_at: '2026-12-31T10:00:00Z', signer_name: 'Provkunden AB', fullmakt_snapshot: { company_signer: { name: 'Prov Tecknare', role: 'Vd Provroll' } } })
  const hidden = '00000000-0000-4000-8000-000000000003', open = '00000000-0000-4000-8000-000000000004'
  const mask = (customer: string) => maskProtectedCustomers([row(customer)], new Set([hidden]), { table: 'powers_of_attorney', page: true })
  io.rows = mask(hidden)
  const html = await panel()
  expect(html).not.toContain('Prov Tecknare')
  expect(html).not.toContain('Provroll')
  expect(html).not.toContain('Provkunden AB')
  expect(html).toContain('Begränsade uppgifter')
  io.rows = mask(open)
  expect(await panel()).toContain('Prov Tecknare')
  expect(await panel()).toContain('Provroll')
})

it('ett nytt försök med samma länk kräver ett nytt intyg', async () => {
  const { confirmCurrentCompanySigner } = await import('@/lib/customer-contracts/companySigner')
  const claim = { name: 'Prov Person', role: 'Vd', confirmed: true }
  await confirmCurrentCompanySigner('prov', true, claim)
  await expect(confirmCurrentCompanySigner('prov', true, null)).rejects.toThrow('poa_authorized_business_signer_required')
  await expect(confirmCurrentCompanySigner('prov', true, { ...claim, confirmed: false })).rejects.toThrow('poa_authorized_business_signer_required')
  await confirmCurrentCompanySigner('privat', false, null)
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
