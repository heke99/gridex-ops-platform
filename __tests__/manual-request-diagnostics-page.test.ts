import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import ManualRequestDiagnosticsPage from '@/app/admin/manual-requests/page'

const state = vi.hoisted(() => ({
  calls: [] as string[],
  failedTable: null as string | null,
  empty: false,
  undecided: [] as { id: string; received_at: string }[],
  guard: vi.fn(async () => ({ email: 'admin@example.test' })),
  testAiConnection: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: state.guard }))
vi.mock('@/app/admin/manual-requests/actions', () => ({ testManualMailAiConnection: state.testAiConnection }))
vi.mock('@/app/admin/manual-requests/ManualMailAiReading', () => ({ default: () => null }))
vi.mock('@/lib/customers/facilityRequestDiagnostics', () => ({ readFacilityRequestDiagnostics: async () => new Map() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    // R19: messages hidden from a reader without the permission. Time and reference only.
    rpc: async () => ({ data: state.undecided, error: null }),
    from(table: string) {
      state.calls.push(table)
      const rows: Record<string, unknown[]> = {
        grid_owner_information_requests: [{ id: 'request-a', case_reference: 'SYN-REQUEST',
          request_type: 'facility_lookup', status: 'blocked_missing_poa', dispatch_status: 'blocked',
          last_error_code: 'blocked_missing_poa', last_error_message: 'permission denied PRIVATE_DETAIL' }],
        gridex_manual_mail_diagnostics_v1: [{ id: 'inbound-a', request_id: 'request-a', resolution_status: 'unmatched', subject: 'SYN-INBOUND' }],
        manual_email_outbox: [{ id: 'outbox-a', request_id: 'request-a', status: 'sent', provider_message_id: 'SYN-OUTBOX', last_error: 'unknown_failure PRIVATE_DETAIL' }],
      }
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        limit: () => query,
        then(resolve: (value: unknown) => unknown) {
          const result = state.failedTable === table
            ? { data: null, error: { code: '57014', message: 'Synthetic database detail' } }
            : { data: state.empty ? [] : rows[table], error: null }
          return Promise.resolve(result).then(resolve)
        },
      }
      return query
    },
  }),
}))

beforeEach(() => {
  state.calls = []
  state.failedTable = null
  state.empty = false
  state.undecided = []
  state.guard.mockClear()
  state.testAiConnection.mockClear()
  vi.stubGlobal('React', React)
})

async function renderPage() {
  return renderToStaticMarkup(await ManualRequestDiagnosticsPage({ searchParams: Promise.resolve({}) }))
}

it('renders successful requests, outbound mail and one unmatched inbound message', async () => {
  const html = await renderPage()
  expect(html).toContain('SYN-REQUEST')
  expect(html).toContain('SYN-INBOUND')
  expect(html).toContain('SYN-OUTBOX')
  expect(html).toMatch(/Behöver korrelationskontroll<\/div><div[^>]+>1<\/div>/)
  expect(html).not.toContain('role="alert"')
  expect(state.guard).toHaveBeenCalledOnce()
  expect(state.testAiConnection).not.toHaveBeenCalled()
})

it('renders zero and the normal empty states for successful empty reads', async () => {
  state.empty = true
  const html = await renderPage()
  expect(html).toContain('Inga manuella begäranden ännu.')
  expect(html).toContain('Inga inkommande manuella mail ännu.')
  expect(html).toMatch(/Behöver korrelationskontroll<\/div><div[^>]+>0<\/div>/)
  expect(html).not.toContain('role="alert"')
  expect(state.calls).not.toContain('manual_email_outbox')
})

it('shows inbound data and counts as unavailable while preserving the requests and outbox', async () => {
  state.failedTable = 'gridex_manual_mail_diagnostics_v1'
  const html = await renderPage()
  expect(html).toContain('SYN-REQUEST')
  expect(html).toContain('SYN-OUTBOX')
  expect(html).toContain('Inkommande mejl kunde inte läsas.')
  expect(html).toContain('role="alert"')
  expect(html).toMatch(/Behöver korrelationskontroll<\/div><div[^>]+>—<\/div>/)
  expect(html).not.toContain('Inga inkommande manuella mail ännu.')
  expect(html).not.toContain('Synthetic database detail')
})

it('shows requests as unavailable while preserving inbound and its count', async () => {
  state.failedTable = 'grid_owner_information_requests'
  const html = await renderPage()
  expect(html).toContain('SYN-INBOUND')
  expect(html).toContain('Manuella begäranden kunde inte läsas.')
  expect(html).toContain('role="alert"')
  expect(html).toMatch(/Manuella ärenden<\/div><div[^>]+>—<\/div>/)
  expect(html).toMatch(/Behöver korrelationskontroll<\/div><div[^>]+>1<\/div>/)
  expect(html).not.toContain('Inga manuella begäranden ännu.')
  expect(html).not.toContain('Synthetic database detail')
  expect(state.calls).not.toContain('manual_email_outbox')
})

it('reports unavailable outbox evidence without hiding the request or inbound mail', async () => {
  state.failedTable = 'manual_email_outbox'
  const html = await renderPage()
  expect(html).toContain('SYN-REQUEST')
  expect(html).toContain('SYN-INBOUND')
  expect(html).toContain('Utgående mejl kunde inte läsas.')
  expect(html).toContain('role="alert"')
  expect(html).not.toContain('Synthetic database detail')
})

it('visar ett meddelande som väntar på en behörig handläggare med bara tid och referens', async () => {
  state.undecided = [{ id: 'abcdef01-0000-4000-8000-000000000001', received_at: '2026-12-22T08:00:00Z' }]
  const html = await renderPage()
  expect(html).toContain('Väntar på behörig handläggare')
  expect(html).toContain('2026-12-22 09:00 · referens abcdef01')
})

it('ger ett nästa steg vid saknad fullmakt utan att visa databasfel', async () => {
  const html = await renderPage()
  expect(html).toContain('Fullmakt saknas')
  expect(html).toContain('Kontrollera fullmakten')
  expect(html).toContain('Sökning efter anläggning')
  expect(html).not.toMatch(/PRIVATE_DETAIL|unknown_failure|blocked_missing_poa|facility_lookup|dispatch:|>unknown</)
})

it.each([
  ['poa_attachment_mismatch', 'Kontrollera att mejlet gäller rätt fullmakt'],
  ['grid_owner_verification_required', 'Verifiera nätägaren'],
  ['post_send_projection_failed', 'Kontrollera leveransen'],
  ['manual_follow_up_no_longer_waiting', 'Läs det senaste svaret'],
])('ger en åtgärd för manuell e-postkod %s', async (code, expected) => {
  const { mailFailure } = await import('@/lib/ui/mailLabels')
  expect(mailFailure(code)).toContain(expected)
  expect(mailFailure('PRIVATE_DETAIL')).not.toContain('PRIVATE_DETAIL')
})
