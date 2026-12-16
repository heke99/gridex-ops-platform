import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const source = '11111111-1111-4111-8111-111111111111'
const target = '22222222-2222-4222-8222-222222222222'
const fixture = vi.hoisted(() => ({
  auth: vi.fn(), memberships: vi.fn(), companies: vi.fn(), write: vi.fn(), historical: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error('redirect:' + url) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: fixture.auth }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: (actor: unknown) => actor }))
vi.mock('@/lib/tenant/scope', () => ({ listOperationalCompaniesForUser: fixture.memberships }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => ({ select: () => ({ in: fixture.companies }) }) },
}))
vi.mock('@/app/admin/customers/actions.part-3', () => ({
  createCustomerAction: fixture.write, createCustomerFromImportRowAction: fixture.historical,
  rejectCustomerImportRowAction: fixture.historical, linkCustomerImportRowToExistingCustomerAction: fixture.historical,
}))
vi.mock('@/app/admin/customers/actions.part-4', () => ({
  previewCustomerImportAction: fixture.write, commitCustomerImportAction: fixture.write, bulkCreateCustomersAction: fixture.write,
}))
import * as facade from '@/app/admin/customers/actions'
import { intakeDestination, manualIntakeRoute } from '@/lib/customers/manualIntakeDestination'

const route = { source, target }
const primary = { id: source, name: 'Synthetic', legal_company_id: null, status: 'active', is_active: true, is_paused: false }
const secondary = { ...primary, id: target, name: 'Synthetic 2', legal_company_id: source }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_SOURCE_COMPANY_ID', source)
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_WORKSPACE_ID', target)
  fixture.auth.mockResolvedValue({ companyId: source, userId: 'staff' })
  fixture.companies.mockResolvedValue({ data: [primary, secondary], error: null })
  fixture.memberships.mockResolvedValue([{ companyId: target, companyStatus: 'active' }])
})
afterEach(() => { vi.unstubAllEnvs() })

it('keeps ordinary installations and unrelated tenants unchanged', async () => {
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_WORKSPACE_ID', '')
  expect(manualIntakeRoute).toThrow('bolagsinställningen')
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_SOURCE_COMPANY_ID', '')
  const form = new FormData()
  form.set('intake_rendered_company_id', source)
  await facade.bulkCreateCustomersAction(form)
  expect(fixture.write).toHaveBeenCalledOnce()
  expect(fixture.auth).toHaveBeenCalledWith({ allOf: ['customers.write'] })
  expect(await intakeDestination(route, 'unrelated', 'staff')).toEqual({ kind: 'ordinary' })
  expect(fixture.companies).not.toHaveBeenCalled()
})

it('offers the verified workspace only to an active member', async () => {
  expect(await intakeDestination(route, source, 'staff')).toEqual({ kind: 'switch', id: target, name: secondary.name })
  fixture.memberships.mockResolvedValue([])
  expect(await intakeDestination(route, source, 'staff')).toEqual({ kind: 'blocked' })
})

it.each([{ is_paused: true }, { is_active: false }, { status: 'onboarding' }, { legal_company_id: 'other' }])(
  'blocks an unavailable or unrelated workspace %j', async change => {
    fixture.companies.mockResolvedValue({ data: [primary, { ...secondary, ...change }], error: null })
    expect(await intakeDestination(route, target, 'staff')).toEqual({ kind: 'blocked' })
    await expect(facade.bulkCreateCustomersAction(new FormData())).rejects.toThrow('redirect:')
    expect(fixture.write).not.toHaveBeenCalled()
  },
)

it('rejects stale manual and bulk submissions without rewriting tenant IDs', async () => {
  const form = new FormData()
  form.set('company_id', target)
  form.set('intake_rendered_company_id', source)
  await expect(facade.createCustomerAction({} as never, form)).rejects.toThrow('mode=manual')
  await expect(facade.previewCustomerImportAction({} as never, form)).rejects.toThrow('mode=bulk')
  await expect(facade.commitCustomerImportAction({} as never, form)).rejects.toThrow('mode=bulk')
  await expect(facade.bulkCreateCustomersAction(form)).rejects.toThrow('mode=bulk')
  expect(fixture.write).not.toHaveBeenCalled()
  fixture.auth.mockResolvedValue({ companyId: target, userId: 'staff' })
  await expect(facade.createCustomerAction({} as never, form)).rejects.toThrow('redirect:')
  form.set('intake_rendered_company_id', target)
  await facade.createCustomerAction({} as never, form)
  await facade.commitCustomerImportAction({} as never, form)
  expect(fixture.write).toHaveBeenCalledTimes(2)
})

it('leaves earlier import rows with their original handlers', async () => {
  await facade.createCustomerFromImportRowAction(new FormData())
  await facade.rejectCustomerImportRowAction(new FormData())
  expect(fixture.historical).toHaveBeenCalledTimes(2)
  expect(fixture.companies).not.toHaveBeenCalled()
})

it('stops submission after a tab switch in either direction, including after import preview', async () => {
  const form = new FormData()
  form.set('intake_rendered_company_id', target)
  fixture.auth.mockResolvedValue({ companyId: target, userId: 'staff' })
  await facade.previewCustomerImportAction({} as never, form)
  fixture.auth.mockResolvedValue({ companyId: 'other', userId: 'staff' })
  await expect(facade.commitCustomerImportAction({} as never, form)).rejects.toThrow('redirect:')
  await expect(facade.createCustomerAction({} as never, form)).rejects.toThrow('redirect:')
  form.set('intake_rendered_company_id', 'other')
  fixture.auth.mockResolvedValue({ companyId: target, userId: 'staff' })
  await expect(facade.bulkCreateCustomersAction(form)).rejects.toThrow('redirect:')
  await expect(facade.previewCustomerImportAction({} as never, form)).rejects.toThrow('redirect:')
  form.append('intake_rendered_company_id', target)
  await expect(facade.commitCustomerImportAction({} as never, form)).rejects.toThrow('redirect:')
  expect(fixture.write).toHaveBeenCalledOnce()
})

it.each([source, target])('binds registration and import to selected workspace %s without routing', async companyId => {
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_SOURCE_COMPANY_ID', '')
  vi.stubEnv('GRIDEX_MANUAL_INTAKE_WORKSPACE_ID', '')
  fixture.auth.mockResolvedValue({ companyId, userId: 'staff' })
  const form = new FormData()
  await expect(facade.createCustomerAction({} as never, form)).rejects.toThrow('mode=manual')
  form.set('intake_rendered_company_id', companyId)
  await facade.createCustomerAction({} as never, form)
  await facade.bulkCreateCustomersAction(form)
  await facade.commitCustomerImportAction({} as never, form)
  await facade.previewCustomerImportAction({} as never, form)
  expect(fixture.write).toHaveBeenCalledTimes(4)
  const other = companyId === source ? target : source
  fixture.auth.mockResolvedValue({ companyId: other, userId: 'staff' })
  await expect(facade.commitCustomerImportAction({} as never, form)).rejects.toThrow('mode=bulk')
  await expect(facade.previewCustomerImportAction({} as never, form)).rejects.toThrow('mode=bulk')
  await expect(facade.bulkCreateCustomersAction(form)).rejects.toThrow('mode=bulk')
  await expect(facade.createCustomerAction({} as never, form)).rejects.toThrow('mode=manual')
  form.set('intake_rendered_company_id', other)
  form.append('intake_rendered_company_id', other)
  await expect(facade.commitCustomerImportAction({} as never, form)).rejects.toThrow('mode=bulk')
  expect(fixture.write).toHaveBeenCalledTimes(4)
  expect(fixture.companies).not.toHaveBeenCalled()
  expect(fixture.memberships).not.toHaveBeenCalled()
})
