import { beforeEach, expect, it, vi } from 'vitest'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { registerCustomerMove } from '@/app/admin/customers/[id]/customerMoveAction'

const io = vi.hoisted(() => ({
  permission: vi.fn(), access: vi.fn(), lookup: vi.fn(), existing: vi.fn(), site: vi.fn(), close: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.permission, isPlatformAdminContext: () => false }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: io.access }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: io.lookup, limit: io.existing }) },
}))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ saveCustomerSiteAction: io.site }))
vi.mock('@/app/admin/customers/[id]/profile-actions', () => ({ closeCustomerLifecycleAction: io.close }))

function form(mode: string, date = '2024-02-29') {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    mode, date, customer_id: 'deb12030-abcd-4555-8000-000000000001', company_id: 'a', actor: 'writer',
    street: 'Provvägen 2', postal_code: '12345', city: 'Örebro', confirm_close: 'AVSLUTA',
    confirmed_switch_reason: 'Ska inte föras vidare', id: 'foreign', status: 'active',
  })) data.set(key, value)
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  io.permission.mockResolvedValue({ companyId: 'a', userId: 'writer', permissions: getRoleProfilePermissions('operations_agent') })
  io.lookup.mockResolvedValue({ data: { status: 'active' }, error: null })
  io.existing.mockResolvedValue({ data: [], error: null })
  io.access.mockResolvedValue('none')
  io.close.mockResolvedValue({ status: 'success' })
})

const run = (data: FormData) => registerCustomerMove({ status: 'idle' }, data)

it.each(['', '2025-02-29', '2027-04-31', 'igår'])('fel datum %s stoppas för båda flödena', async date => {
  for (const mode of ['in', 'out']) expect(await run(form(mode, date))).toMatchObject({ status: 'error' })
  expect(io.site).not.toHaveBeenCalled()
  expect(io.close).not.toHaveBeenCalled()
})

it('sparar bara ny anläggning, inte ett övertagande eller en befintlig anläggning', async () => {
  expect(await run(form('in'))).toMatchObject({ status: 'success' })
  expect(io.permission).toHaveBeenCalledWith({ anyOf: ['sites.write', 'customers.write'] })
  const data = io.site.mock.calls[0][0] as FormData
  expect(data.get('id')).toBeNull()
  expect(data.get('status')).toBe('pending_move')
  expect(data.get('site_flow_type')).toBe('move_in')
  expect(data.get('move_in_date')).toBe('2024-02-29')
  expect(io.close).not.toHaveBeenCalled()
})

it('kräver båda behörigheterna och lämnar uppföljningen på utan att kringgå ett bekräftat byte', async () => {
  expect(await run(form('out'))).toMatchObject({ status: 'success' })
  expect(io.permission).toHaveBeenCalledWith({ allOf: ['masterdata.write', 'customers.move_out.register'] })
  const data = io.close.mock.calls[0][1] as FormData
  expect(data.get('confirmed_switch_reason')).toBeNull()
  expect(data.get('create_follow_up_task')).toBe('on')
  expect(data.get('lifecycle_mode')).toBe('move_out')
  expect(data.get('move_out_date')).toBe('2024-02-29')
})

it('stänger aldrig direkt vid dödsbo, återtag, framtida datum eller utebliven bekräftelse', async () => {
  const empty = form('out')
  empty.delete('confirm_close')
  for (const data of [empty, form('estate'), form('undo'), form('out', '2999-01-01')]) {
    expect(await run(data)).toMatchObject({ status: 'error' })
  }
  expect(io.close).not.toHaveBeenCalled()
  expect(io.site).not.toHaveBeenCalled()
})

it('stoppar bolagsbyte, skyddad kund och redan avslutad kund', async () => {
  const changed = form('in')
  changed.set('company_id', 'b')
  expect(await run(changed)).toMatchObject({ status: 'error' })
  expect(io.lookup).not.toHaveBeenCalled()
  io.access.mockResolvedValueOnce('denied')
  expect(await run(form('out'))).toMatchObject({ status: 'error' })
  io.lookup.mockResolvedValueOnce({ data: { status: 'moved' }, error: null })
  expect(await run(form('in'))).toMatchObject({ status: 'error' })
  expect(io.close).not.toHaveBeenCalled()
  expect(io.site).not.toHaveBeenCalled()
})

it('stoppar omförsök efter sparning och vid okänt utfall i kontrollen', async () => {
  io.existing.mockResolvedValueOnce({ data: [{ id: 'existing' }] })
  expect(await run(form('in'))).toMatchObject({ status: 'error', message: expect.stringContaining('redan') })
  io.existing.mockResolvedValueOnce({ data: null, error: new Error('offline') })
  expect(await run(form('in'))).toMatchObject({ status: 'error', code: 'verify' })
  expect(io.site).not.toHaveBeenCalled()
})
