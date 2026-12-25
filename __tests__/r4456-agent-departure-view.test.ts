// r4456: NY.53, NY.58
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { HandoverFollowup } from '@/app/admin/ediel/ombud/HandoverFollowup'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const summary = { pendingBusiness: 1, heldReplies: 2, awaitingAck: 3, replyQueue: 4, activeSupplies: 5, readingRequests: 6 }
const view = async () => renderToStaticMarkup(await HandoverFollowup({ company: 'a', relation: 'mandat', actor: 'admin' }))

it('visar skilda antal och nästa steg utan kunduppgifter eller ändringsknappar', async () => {
  rpc.mockResolvedValueOnce({ data: { ...summary, customer: 'skyddad' }, error: null })
  const html = await view()
  expect(rpc).toHaveBeenCalledWith('gridex_agent_handover_followup_v1', { p_company_id: 'a', p_relation_id: 'mandat', p_actor_user_id: 'admin' })
  for (const [label, count] of [['Affärssvar', 1], ['Obesvarade besked', 2], ['Skickade meddelanden', 3],
    ['Kvittenser', 4], ['Leveranser', 5], ['Förfrågningar om mätvärden', 6]]) {
    expect(html).toMatch(new RegExp(`${label}[^<]*</dt><dd[^>]*>${count}</dd>`))
  }
  expect(html).toContain('nya adress')
  expect(html).not.toMatch(/skyddad|<form|<button|role="alert"/)
})

it.each([null, {}, { ...summary, heldReplies: -1 }, { ...summary, awaitingAck: '0' }])('utelämnar aldrig tyst en oläslig bevakning %j', async data => {
  rpc.mockResolvedValueOnce({ data, error: null })
  expect(await view()).toContain('role="alert"')
})

it('visar aldrig ett läsfel som noll bevakningar', async () => {
  rpc.mockResolvedValueOnce({ data: summary, error: { message: 'skyddad' } })
  expect(await view()).toMatch(/role="alert"/)
  rpc.mockRejectedValueOnce(new Error('skyddad'))
  const html = await view()
  expect(html).toContain('role="alert"')
  expect(html).not.toMatch(/skyddad|<dd/)
})
