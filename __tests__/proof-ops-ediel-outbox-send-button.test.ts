// finding: OPS-1811-17
// The single-item send button is offered only for statuses the queue owner can
// claim (prepared/queued); failed and blocked rows render without it.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const rows = [
  { id: 'row-failed', company_id: 'c', environment: 'production', status: 'failed', last_error: 'smtp_550', ack_outcome: 'negative', created_at: '2026-11-01T00:00:00Z' },
  { id: 'row-blocked', company_id: 'c', environment: 'test', status: 'blocked', last_error: 'relation PRIVATE_DETAIL does not exist', created_at: '2026-11-01T00:00:00Z' },
  { id: 'row-queued', company_id: 'c', environment: 'production', status: 'queued', created_at: '2026-11-02T00:00:00Z' },
]
const work = (list: typeof rows) => ({ rows: list, warning: null, count: list.length })
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: 'u', email: 'u@example.invalid' }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'c', companyName: 'C' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/app/admin/ediel/outbox/actions', () => ({ sendSingleEdielOutboxItemAction: async () => undefined }))
vi.mock('@/app/admin/ediel/outbox/requeueAction', () => ({ requeueOutboxRowAction: async () => null }))
vi.mock('@/app/admin/ediel/outbox/queue-form', () => ({ default: () => null }))
vi.mock('@/lib/ediel/outbox/batchJournal', () => ({ listEdielOutboxBatches: async () => [] }))
vi.mock('@/lib/ediel/outbox/readDeliveryUncertain', () => ({
  DELIVERY_UNCERTAIN_OUTBOX_SECTION: 'avstamningsbehov', isEdielOutboxArchiveHeld: () => false,
  readEdielOutboxReconciliation: async () => ({ rows: [], truncated: false, count: 0 }),
}))
vi.mock('@/lib/ediel/operations/automationDashboard', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/ediel/operations/automationDashboard')>()),
  getEdielAutomationDashboard: async () => ({ outboxItems: rows, warnings: [], metrics: {} }),
  getEdielOutboxWorkload: async () => ({
    production: { ready: work([rows[2]]), problems: work([rows[0]]) },
    test: { ready: work([]), problems: work([rows[1]]) },
  }),
}))

// r4456: NY.03
const possiblyDelivered = vi.hoisted(() => vi.fn<(input: unknown) => Promise<Set<string> | null>>(async () => new Set()))
vi.mock('@/lib/ediel/sla/withdrawalWatch', () => ({ readPossiblyDelivered: possiblyDelivered }))

import EdielOutboxPage from '@/app/admin/ediel/outbox/page'

it('renders the send form only for the claimable queued row, not for failed or blocked rows', async () => {
  const html = renderToStaticMarkup(await EdielOutboxPage())
  const forms = [...html.matchAll(/name="outboxItemId" value="([^"]+)"/g)].map(match => match[1])
  expect(forms).toEqual(['row-queued'])
  expect(html).toContain('Mejlservern avvisade meddelandet')
  expect(html).toContain('Kontrollera mottagaradressen')
  expect(html).toContain('Negativ kvittens')
  expect(html).toContain('I kö')
  expect(html).not.toMatch(/smtp_550|PRIVATE_DETAIL|Outbox processor|Outcome:|>failed<|>queued<|>blocked</)
  expect(rows[0].last_error).toBe('smtp_550')
  expect(rows[1].last_error).toBe('relation PRIVATE_DETAIL does not exist')
})

it('links a failed or blocked row to its attempt only when the database says that the file may have left us', async () => {
  const attempts = { 'row-failed': 'attempt-1', 'row-blocked': 'attempt-2' } as Record<string, string>
  for (const row of rows) Object.assign(row, { current_send_attempt_id: attempts[row.id] ?? 'attempt-3' })
  possiblyDelivered.mockResolvedValueOnce(new Set(['row-failed']))
  const html = renderToStaticMarkup(await EdielOutboxPage())
  expect(possiblyDelivered).toHaveBeenLastCalledWith({ companyId: 'c', outboxIds: ['row-failed', 'row-blocked'] })
  expect([...html.matchAll(/\/attempt\/([a-z0-9-]+)/g)].map(match => match[1])).toEqual(['attempt-1'])
  possiblyDelivered.mockResolvedValueOnce(null)
  expect(renderToStaticMarkup(await EdielOutboxPage())).toContain('Det kunde inte läsas vilka sändningar som kan ha lämnat oss.')
})

it('visar "Köa om" bara på en misslyckad rad som säkert är osänd och kan sändas med samma innehåll', async () => {
  const buttons = async () => [...renderToStaticMarkup(await EdielOutboxPage()).matchAll(/name="outboxId" value="([^"]+)"/g)].map(match => match[1])
  expect(await buttons()).toEqual(['row-failed'])
  possiblyDelivered.mockResolvedValueOnce(new Set(['row-failed']))
  expect(await buttons()).toEqual([])
  possiblyDelivered.mockResolvedValueOnce(null)
  expect(await buttons()).toEqual([])
  const previous = rows[0].last_error
  rows[0].last_error = 'ediel_own_send_deadline_passed: Sändfristen gick ut.'
  try { expect(await buttons()).toEqual([]) } finally { rows[0].last_error = previous }
})

it.each([
  ['ediel_new_business_stopped: Bolagets aktörstest är inte godkänt. Nya affärer får inte sändas.', 'Bolagets aktörstest är inte godkänt. Nya affärer får inte sändas.'],
  ['ediel_new_business_handler_required: Aktörstestet har gått ut. En handläggare måste ta ärendet, eftersom det har en frist.', 'Aktörstestet har gått ut. En handläggare måste ta ärendet'],
  ['Ersatt av en senare Z08H för samma avtal. Den här sänds aldrig.', 'Den här sänds aldrig.'],
  ['Sändning pausad i väntan på nytt certifikat.', 'Sändning pausad i väntan på nytt certifikat.'],
  ['receiver_certificate_directory_unavailable', 'provas igen automatiskt'],
  ['outbound_dispatch_prodat_edition_expired: Meddelandet är skrivet med en PRODAT-utgåva som inte gäller i dag. Gör ett nytt underlag.', 'Meddelandet är skrivet med en PRODAT-utgåva som inte gäller i dag. Gör ett nytt underlag.'],
  ['outbound_dispatch_prodat_edition_expired: PRODAT-utgåvan byttes innan meddelandet lämnades ut. Gör ett nytt underlag med den utgåva som gäller.', 'PRODAT-utgåvan byttes innan meddelandet lämnades ut.'],
  ['ediel_transport_prodat_cancelled', 'PRODAT-meddelandet har annullerats'],
  ['ediel_transport_aperak_cancelled', 'APERAK-kvittensen har annullerats'],
  ['canonical_production_not_live:paused', 'pausad'],
  ['first_live_send_approval_required', 'första produktionsutskicket'],
  ['receiver_ediel_id_missing', 'Mottagarens Ediel-ID saknas'],
  ['prodat_receiver_not_ready:missing_or_invalid_certificate,missing_prodat_route,PRIVATE_DETAIL', 'Kontrollera mottagarens certifikat. Kontrollera sändningsvägen för PRODAT.'],
  ['utilts_receiver_not_ready:route_not_verified', 'Verifiera sändningsvägen'],
])('visar orsaken i utkorgen för %s', async (lastError, expected) => {
  const previous = rows[1].last_error
  rows[1].last_error = lastError
  try {
    const html = renderToStaticMarkup(await EdielOutboxPage())
    expect(html).toContain(expected)
    expect(html).not.toMatch(/PRIVATE_DETAIL|outbound_dispatch_|ediel_transport_|ediel_new_business_|receiver_not_ready|canonical_production_/)
  } finally {
    rows[1].last_error = previous
  }
})
