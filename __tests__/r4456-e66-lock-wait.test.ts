// r4456: 6.3, SV.04
// En väntan på databasens lås är inte ett fel på filen och räknas inte. Andra fel räknas som förut.
import { beforeEach, expect, it, vi } from 'vitest'
const ports = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
import { withE66FailureRecord } from '@/lib/inbound-mail/recordE66Failure'

const scope = { companyId: 'c', environment: 'test' as const, mailboxId: 'm', actorUserId: 'a' }
const fail = (error: unknown) => withE66FailureRecord(scope, async onClaim => { onClaim('fil', 'lån'); throw error })
beforeEach(() => { ports.rpc.mockReset().mockResolvedValue({ data: false, error: null }) })

it('lås upptaget: felet når körningen men räknas inte på filen', async () => {
  for (const error of [new Error('e66_point_delivery_failed:canceling statement due to lock timeout'), { code: '55P03', message: 'could not obtain lock' }]) {
    await expect(fail(error)).rejects.toBe(error)
  }
  expect(ports.rpc).not.toHaveBeenCalled()
})

it('för lång tid och övriga fel räknas, så att filen får ett ärende', async () => {
  for (const text of ['e66_point_delivery_failed:canceling statement due to statement timeout', 'e66_point_delivery_failed:utilts_consumption_contract_conflict']) {
    await expect(fail(new Error(text))).rejects.toThrow(text)
  }
  expect(ports.rpc).toHaveBeenCalledTimes(2)
})
