// ediel-rule: BRP-BORTFALL-FRIST
// ediel-defect: G2-BRP-BORTFALL
// Adminåtgärden för BRP-bortfall prövar behörigheten för det valda bolaget
// innan något registreras, och registrerar med den inloggade aktören.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ access: vi.fn(), register: vi.fn(), redirect: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: io.access }))
vi.mock('@/lib/ediel/brpLoss', () => ({ registerBrpLoss: io.register }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))

import { registerBrpLossAction } from '@/app/admin/ediel/brp-bortfall/actions'

const companyX = '00000000-0000-4000-8000-000000000001'
const companyY = '00000000-0000-4000-8000-000000000002'
const point = '00000000-0000-4000-8000-000000000021'

const form = (companyId: string) => {
  const f = new FormData()
  for (const [k, v] of Object.entries({ companyId, meteringPointId: point, environment: 'test', notifiedAt: '2027-01-11T09:00',
    sourceReference: 'SYNTHETIC-NOTICE', noticeText: 'Balansansvaret upphör.' })) f.set(k, v)
  return f
}

beforeEach(() => {
  vi.clearAllMocks()
  io.access.mockImplementation(async (companyId: string, permissions: string[]) => {
    if (companyId !== companyX || !permissions.includes('communication.write')) throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
    return { userId: 'user-x', companyId: companyX }
  })
  io.register.mockResolvedValue({ status: 'registered', lossId: 'loss-1', dueAt: '2027-01-25T22:59:59.999Z' })
})

describe('registerBrpLossAction', () => {
  it('nekas i ett bolag där användaren saknar ändringsbehörighet och registrerar inget', async () => {
    await expect(registerBrpLossAction(form(companyY))).rejects.toThrow('Du saknar aktiv ändringsbehörighet för valt bolag.')
    expect(io.access).toHaveBeenCalledWith(companyY, ['communication.write'])
    expect(io.register).not.toHaveBeenCalled()
  })

  it('avvisar ogiltigt bolag innan behörighetsprövningen', async () => {
    await expect(registerBrpLossAction(form('inte-ett-bolag'))).rejects.toThrow('Ogiltigt bolag.')
    expect(io.register).not.toHaveBeenCalled()
  })

  it('registrerar i det egna bolaget med inloggad aktör, svensk tid och hash av underrättelsen', async () => {
    await registerBrpLossAction(form(companyX))
    expect(io.register).toHaveBeenCalledWith({
      companyId: companyX, actorUserId: 'user-x', environment: 'test', meteringPointId: point,
      notifiedAt: '2027-01-11T08:00:00.000Z', sourceReference: 'SYNTHETIC-NOTICE',
      sourceSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(io.redirect).toHaveBeenCalledWith('/admin/ediel/brp-bortfall?status=registered')
  })
})

describe('första BRP-underrättelsens svenska tid', () => {
  it.each([
    ['120', '2027-10-31T00:30:00.000Z'],
    ['60', '2027-10-31T01:30:00.000Z'],
  ])('registrerar rätt förekomst med UTC-offset %s minuter', async (offset, expected) => {
    const data = form(companyX)
    data.set('notifiedAt', '2027-10-31T02:30')
    data.set('notifiedOffset', offset)
    await registerBrpLossAction(data)
    expect(io.register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId: companyX, actorUserId: 'user-x', meteringPointId: point, notifiedAt: expected,
    }))
  })

  it.each([
    ['2027-10-31T02:30', ''],
    ['2027-10-31T02:30', '90'],
    ['2027-03-28T02:30', '60'],
    ['2027-02-29T10:00', ''],
    ['2027-07-01T10:00', '60'],
    ['2027-01-01T10:00', '120'],
  ])('avvisar %s med tidsval %s före registrering', async (local, offset) => {
    const data = form(companyX)
    data.set('notifiedAt', local)
    data.set('notifiedOffset', offset)
    await registerBrpLossAction(data)
    expect(io.redirect).toHaveBeenCalledWith('/admin/ediel/brp-bortfall?status=invalid-time')
    expect(io.register).not.toHaveBeenCalled()
  })
})
