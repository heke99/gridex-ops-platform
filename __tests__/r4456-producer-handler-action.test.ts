// r4456: B.Q20
import { expect, it, vi } from 'vitest'
import { setProducerHandlersAction } from '@/app/admin/ediel/producer-mandates/actions'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect(path: string) { throw new Error(path) } }))
vi.mock('@/lib/ediel/operations/producerMandates', () => ({}))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({ reviewRpc: vi.fn() }))
vi.mock('@/lib/ediel/reviews/ruleReviewAccess', () => ({
  requireRuleReviewActor: () => ({ companyId: 'own', actorUserId: 'actor' }),
  formText: (form: FormData, key: string) => form.get(key),
  ruleReviewErrorCode: (error: Error) => error.message,
}))

it('sparar alla val i det bolag som behörighetskontrollen gav', async () => {
  const form = new FormData()
  form.set('company_id', 'other')
  form.set('mandate_id', 'mandate')
  form.append('handlers', 'one')
  form.append('handlers', 'two')
  vi.mocked(reviewRpc).mockResolvedValueOnce({ data: [], error: null })
  await expect(setProducerHandlersAction(form)).rejects.toThrow('?ok=1')
  expect(reviewRpc).toHaveBeenCalledWith('gridex_set_producer_handlers_v1', {
    p_company_id: 'own', p_actor_user_id: 'actor', p_mandate_id: 'mandate', p_handlers: ['one', 'two'],
  })
})
it('visar stopp för tomt val', async () => {
  await expect(setProducerHandlersAction(new FormData())).rejects.toThrow('?error=producer_mandate_handlers_required')
})
