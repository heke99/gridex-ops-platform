import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/link', async () => { const React = await import('react'); return { default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) } })
vi.mock('@/components/admin/customers/lazyCustomerForms', () => ({ CustomerSwitchCreatePanel: () => null }))
vi.mock('@/components/admin/customers/SwitchWithdrawalWarning', () => ({ default: () => null }))
import CustomerSwitchOperationsCard from '@/components/admin/customers/CustomerSwitchOperationsCard'
vi.mock('@/app/admin/operations/tasks/answerActions', () => ({}))
import { RefusalSummary } from '@/app/admin/operations/tasks/AnswerForm'
import { visibleTechnicalWords, visibleText } from './helpers/visibleText'

it('SIM-74 visar nekandet med vanliga ord och reserverar kvittensens koder för plattformsadministratören', () => {
  const confirmation = (isPlatformAdmin: boolean) => renderToStaticMarkup(createElement(RefusalSummary, { reason: 'point_unknown', isPlatformAdmin }))
  const staff = confirmation(false)
  expect(visibleText(staff).trim()).toBe('Nej. Anläggningen kan inte identifieras.')
  expect(visibleTechnicalWords(staff)).toEqual([])
  expect(staff).not.toMatch(/<details|ERC|FTX|40|105/)
  const admin = confirmation(true)
  expect(admin).toContain('<summary>Koder</summary>')
  expect(visibleText(admin)).toMatch(/APERAK .*ERC 40 .*FTX 105/)
})

// Det här provet ritar upp kundkortets del om bytet med påhittad data, som i drift kan komma från databasen.
const card = (message: string, status = 'submitted') => renderToStaticMarkup(createElement(CustomerSwitchOperationsCard, {
  customerId: 'kund', sites: [], outboundRequests: [], edielMessages: [], edielRecommendationRoutes: [], activationByRequestId: {},
  switchRequests: [{ id: 'arende', customer_id: 'kund', site_id: 'plats', status, request_type: 'switch', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', requested_start_date: '2027-02-01' }],
  switchEvents: [{ id: 'h', switch_request_id: 'arende', event_type: 'z03_sent', event_status: 'sent', message, created_at: '2026-12-02T10:00:00Z' }],
} as never))

it.each(['PRODAT Z09 APERAK route', 'Kontrollera UTILTS-meddelandet', 'Fel i tenant mailbox E66', 'route_missing'])('kundkortet visar inte koderna i: %s', message => {
  expect(visibleTechnicalWords(card(message))).toEqual([])
})
it.each(['draft', 'queued', 'submitted', 'accepted', 'failed', 'cancelled_before_start', 'cancellation_sent'])('kundkortet har vanliga ord i läget %s', status => {
  expect(visibleTechnicalWords(card('Anmälan är skickad.', status))).toEqual([])
})
it('ett avslutat byte får rätt besked på kundkortet', () => {
  expect(card('', 'cancelled_before_start')).toContain('Avbrutet')
  expect(card('', 'rejected')).toContain('Nätägaren nekade')
})
it('provet hittar koder i text och etiketter men inte i adresser och fält', () => {
  expect(visibleTechnicalWords('<p>PRODAT Z09 APERAK route</p>')).toEqual(['PRODAT', 'Z09', 'APERAK', 'route'])
  expect(visibleTechnicalWords('<button aria-label="Skicka UTILTS">Skicka</button>')).toEqual(['UTILTS'])
  expect(visibleTechnicalWords('<a class="route" href="/route/Z03"><input type="hidden" value="Z03"/>Öppna</a>')).toEqual([])
})
if (process.env.GRIDEX_UI_FIXTURE_DIR) it('sparar kundkortet för skärmbild', () => { writeFileSync(`${process.env.GRIDEX_UI_FIXTURE_DIR}/kundkort.html`, card('Kontrollera UTILTS-meddelandet')) })
