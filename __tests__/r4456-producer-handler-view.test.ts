// r4456: B.Q20
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import ProducerMandatesPage from '@/app/admin/ediel/producer-mandates/page'

vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: () => ({ companyId: 'company' }) }))
vi.mock('@/lib/ediel/reviews/ruleReviewAccess', () => ({ RULE_REVIEW_PERMISSION: 'metering.write' }))
vi.mock('@/app/admin/ediel/producer-mandates/actions', () => ({
  registerProducerMandateAction: vi.fn(), setProducerHandlersAction: vi.fn(), revokeProducerMandateAction: vi.fn(),
  applyForProducerAction: vi.fn(), recordProducerProgressAction: vi.fn(),
}))
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({
    rpc, from: () => ({
      select() { return this }, eq() { return this }, order() { return this }, or() { return this },
      not() { return this }, limit: () => ({ data: [] }),
    }),
  }),
}))
it('visar personliga larm även utanför den första sidan av uppdrag och skiljer läsfel från tom lista', async () => {
  const view = async () => renderToStaticMarkup(await ProducerMandatesPage({ searchParams: Promise.resolve({}) }))
  rpc.mockResolvedValueOnce({ data: { users: [], assignments: [], alerts: [
    { reviewId: 'review', mandateId: 'older', subjectType: 'producer_mandate_end', dueOn: null },
  ] } })
  expect(await view()).toContain('/admin/ediel/rule-reviews?id=review')
  expect(rpc).toHaveBeenCalledWith('gridex_producer_handlers_v1', { p_company_id: 'company' })
  rpc.mockResolvedValueOnce({ error: { message: 'denied' } })
  expect(await view()).toContain('kunde inte läsas')
})
