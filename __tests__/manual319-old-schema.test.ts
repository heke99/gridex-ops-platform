import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createClient } from '@supabase/supabase-js'
import { afterEach, expect, it, vi } from 'vitest'
import MailReview from '@/app/admin/mail-review/page'
import ManualRequests from '@/app/admin/manual-requests/page'
import AdminError from '@/app/admin/error'
import { getManualMailReviewDetail } from '@/lib/inbound-mail/manualMailReviewQueue'

const state = vi.hoisted(() => ({ calls: [] as string[], server: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ email: 'admin@example.invalid' }) }))
vi.mock('@/app/admin/manual-requests/actions', () => ({ testManualMailAiConnection: vi.fn() }))
vi.mock('@/app/admin/manual-requests/ManualMailAiReading', () => ({ default: () => null }))
vi.mock('@/lib/customers/facilityRequestDiagnostics', () => ({ readFacilityRequestDiagnostics: async () => new Map() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: state.server }))

afterEach(() => {
  vi.unstubAllGlobals()
  state.calls.length = 0
})

it('shows a temporary outage on the previous schema without retrying against raw mail', async () => {
  vi.stubGlobal('React', React)
  const db = createClient('https://fixture.invalid', 'synthetic-only', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const path = new URL(String(input)).pathname.slice('/rest/v1/'.length)
      state.calls.push(path)
      if (path === 'grid_owner_information_requests' || path === 'rpc/gridex_protected_customer_undecided_v1') return Response.json([])
      return Response.json({ code: path.startsWith('rpc/') ? 'PGRST202' : 'PGRST205', message: 'synthetic_private_detail' }, { status: 404 })
    } },
  })
  state.server.mockResolvedValue(db)
  const diagnostics = renderToStaticMarkup(await ManualRequests({ searchParams: Promise.resolve({}) }))
  expect(diagnostics).toContain('Inkommande mejl kunde inte läsas.')
  expect(diagnostics).not.toContain('Inga inkommande manuella mail ännu.')
  const queue = renderToStaticMarkup(await MailReview({ searchParams: Promise.resolve({}) }))
  expect(queue).toContain('Kön kunde inte läsas.')
  expect(queue).not.toContain('Inga mejl matchar sökningen.')
  const failure = await getManualMailReviewDetail(db, '83000000-0000-4000-8000-000000000001').catch(error => error)
  expect(failure).toBeInstanceOf(Error)
  expect(failure.message).toBe('Mejlet kunde inte hämtas.')
  const feedback = renderToStaticMarkup(React.createElement(AdminError, { error: failure, retry: vi.fn() }))
  expect(feedback).toContain('Adminvyn kunde inte laddas')
  expect(feedback).toContain('Försök igen')
  expect(queue + diagnostics + feedback).not.toContain('synthetic_private_detail')
  expect(state.calls).toEqual(expect.arrayContaining([
    'gridex_manual_mail_review_v1', 'gridex_manual_mail_diagnostics_v1', 'rpc/gridex_read_manual_mail_v1',
  ]))
  expect(state.calls).not.toContain('manual_inbound_messages')
})
