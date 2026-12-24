// r4456: TR.12, TR.14
import { beforeEach, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
import { rememberRecipientRevocations } from '@/lib/ediel/security/recipientRevocations'

const call = ['gridex_ediel_recipient_revocations_record_v1', { p_company_id: 'company-a', p_fingerprints: ['a'.repeat(64)] }]
const save = () => rememberRecipientRevocations('company-a', ['a'.repeat(64)])
beforeEach(() => { rpc.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

it('saves once when the first attempt works', async () => {
  rpc.mockResolvedValue({ error: null }); await save()
  expect(rpc.mock.calls).toEqual([call])
})
it.each([['an error', () => rpc.mockResolvedValueOnce({ error: { code: 'XX000' } })], ['a lost connection', () => rpc.mockRejectedValueOnce(new Error('synthetic'))]])(
  'saves for the same company in a second attempt after %s', async (_name, fail) => {
    fail(); rpc.mockResolvedValue({ error: null }); await save()
    expect(rpc.mock.calls).toEqual([call, call]); expect(console.error).not.toHaveBeenCalled()
  })
it('says so when both attempts fail', async () => {
  rpc.mockResolvedValue({ error: { code: 'XX000' } }); await save()
  expect(rpc).toHaveBeenCalledTimes(2); expect(console.error).toHaveBeenCalledOnce()
})
