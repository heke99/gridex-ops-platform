import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
import { readSendReview } from '@/lib/ediel/registrySendApproval'

const actor = '00000000-0000-4000-8000-000000000001'
const ready = { receiver: '12345', family: 'UTILTS', name: 'Prov Elnät', state: 'ready', reason: null }
const review = (items: unknown[]) => ({
  planId: '00000000-0000-4000-8000-000000000002', fileTime: '2026-12-27T15:52:55+00:00',
  listSha256: 'a'.repeat(64), items, last: null,
})

describe('felaktigt Ediel-id i registerfilen', () => {
  beforeEach(() => rpc.mockReset())

  it('visar den stoppade raden och låter övriga nätägare godkännas', async () => {
    const wrong = { receiver: '123456', family: 'UTILTS', name: null, state: 'held', reason: 'register_entry_unclear' }
    rpc.mockResolvedValue({ data: review([ready, wrong]), error: null })
    expect((await readSendReview(actor))?.items).toEqual([ready, wrong])
  })

  it.each(['ready', 'approved'])('godtar aldrig ett felaktigt Ediel-id som %s', async (state) => {
    rpc.mockResolvedValue({ data: review([{ ...ready, receiver: '123456', state }]), error: null })
    await expect(readSendReview(actor)).rejects.toThrow()
  })
})
