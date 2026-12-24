// r4456: NY.12, Z03L-SANDFONSTER
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ request: vi.fn(), revise: vi.fn(), ensure: vi.fn(), enqueue: vi.fn(), access: vi.fn(), company: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'handler' }) }))
vi.mock('@/lib/customer-operations/automation', () => ({ enqueueSupplierSwitchAutomation: m.enqueue }))
vi.mock('@/lib/customer-operations/supplierSwitchOrchestration', () => ({ ensureSupplierSwitchRequestForReadySite: m.ensure }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: m.access }))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: m.request }))
vi.mock('@/lib/operations/retrySwitchStart', () => ({ reviseExpiredSwitchStart: m.revise }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: m.company }))

import { confirmSwitchStart } from '@/app/admin/operations/switches/[id]/start-actions'

const id = '31000000-0000-4000-8000-000000000061'
const submit = () => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ id, date: '2027-04-10', previous: '2027-03-15', confirmed: 'on' })) form.set(key, value)
  return confirmSwitchStart('', form)
}
const ready = { ok: true, request: { id }, blockers: [], meteringPoint: { id: 'point' }, requestedStartDate: '2027-04-10' }

beforeEach(() => {
  vi.resetAllMocks()
  m.request.mockResolvedValue({ id, company_id: 'a', customer_id: 'customer', site_id: 'site', metering_point_id: 'point', contract_id: 'contract' })
  m.company.mockResolvedValue('a')
  m.access.mockResolvedValue('allowed')
  m.revise.mockResolvedValue(true)
  m.ensure.mockResolvedValue(ready)
  m.enqueue.mockResolvedValue({ id: 'job', redirectedToManualFacilityRequest: false })
})

it('queues exactly one job for the switch, with the new date and its own company', async () => {
  expect(await submit()).toBe('Datumet har sparats och bytet ligger i kön.')
  expect(m.enqueue).toHaveBeenCalledTimes(1)
  expect(m.enqueue.mock.calls[0][0]).toMatchObject({ companyId: 'a', customerId: 'customer', siteId: 'site', meteringPointId: 'point',
    payloadContext: { supplier_switch_request_id: id, contract_id: 'contract', requested_start_date: '2027-04-10' } })
})

it('queues nothing while another check still stops the switch', async () => {
  m.ensure.mockResolvedValue({ ...ready, blockers: ['power_of_attorney_missing'] })
  expect(await submit()).toBe('Datumet har sparats. Bytet kräver fler kontroller.')
  expect(m.enqueue).not.toHaveBeenCalled()
})

it('never says that the switch is queued when the job was not created', async () => {
  m.enqueue.mockResolvedValue({ id: 'other', redirectedToManualFacilityRequest: true })
  expect(await submit()).toBe('Datumet har sparats. Bytet kräver fler kontroller.')
  m.enqueue.mockRejectedValue(new Error('offline'))
  expect(await submit()).toBe('Datumet har sparats. Kör kontrollen av bytet igen.')
})

it('saves and queues nothing for a denied customer or a date that was not saved', async () => {
  m.access.mockResolvedValue('denied')
  await submit()
  expect(m.revise).not.toHaveBeenCalled()
  m.access.mockResolvedValue('allowed')
  m.revise.mockResolvedValue(false)
  await submit()
  expect(m.ensure).not.toHaveBeenCalled()
  expect(m.enqueue).not.toHaveBeenCalled()
})
