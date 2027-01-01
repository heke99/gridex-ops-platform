import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import EdielMailboxesPage from '@/app/admin/ediel/mailboxes/page'

const state = vi.hoisted(() => ({
  result: 'ready' as 'ready' | 'empty' | 'unavailable',
  lastError: null as string | null,
  guard: vi.fn(async () => ({ email: 'admin@example.test' })),
  read: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: state.guard }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-1', () => ({
  isMailboxPollPartialNotice: (value: unknown) => value === 'partial-notice',
  MAILBOX_POLL_PARTIAL: 'Delvis pollad',
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      state.read(table)
      return {
        select: () => ({
          order: () => ({
            limit: async () => {
              if (state.result === 'unavailable') return { data: null, error: { code: '57014', message: 'Synthetic database detail' } }
              const mailbox = { id: 'mailbox-a', email_address: 'synthetic@example.test', is_active: true, tls_required: true, security_status: 'private_certificate_configured', last_error: state.lastError }
              return { data: state.result === 'ready' ? [mailbox] : [], error: null }
            },
          }),
        }),
      }
    },
  },
}))

beforeEach(() => {
  vi.stubGlobal('React', React)
  state.result = 'ready'
  state.lastError = null
  state.guard.mockClear()
  state.read.mockClear()
})

it('renders verified configuration and counts after a successful mailbox read', async () => {
  const html = renderToStaticMarkup(await EdielMailboxesPage())
  expect(html).toContain('synthetic@example.test')
  expect(html).toContain('Certifikat konfigurerat')
  expect(html).toMatch(/Aktiva<\/p><p[^>]+>1<\/p>/)
  expect(html).not.toContain('role="alert"')
  expect(state.guard).toHaveBeenCalledOnce()
  expect(state.read).toHaveBeenCalledExactlyOnceWith('ediel_mailboxes')
})

it('shows zero active mailboxes only after a successful empty read', async () => {
  state.result = 'empty'
  const html = renderToStaticMarkup(await EdielMailboxesPage())
  expect(html).toMatch(/Aktiva<\/p><p[^>]+>0<\/p>/)
  expect(html).toContain('Inga brevlådor hittades.')
  expect(html).not.toContain('role="alert"')
})

it('reports the mailbox inventory unavailable without rendering zero counts', async () => {
  state.result = 'unavailable'
  const html = renderToStaticMarkup(await EdielMailboxesPage())
  expect(html).toContain('Ediel-brevlådorna kunde inte läsas.')
  expect(html).toContain('role="alert"')
  for (const label of ['Brevlådor', 'Aktiva', 'S/MIME', 'Säker anslutning krävs']) {
    expect(html).toMatch(new RegExp(label + '</p><p[^>]+>—</p>'))
  }
  expect(html).not.toContain('Inga brevlådor hittades.')
  expect(html).not.toContain('Synthetic database detail')
  expect(html).toContain('/admin/inbound-mail/diagnostics')
})

it('keeps the partial poll notice instead of reporting a failed poll', async () => {
  state.lastError = 'partial-notice'
  const html = renderToStaticMarkup(await EdielMailboxesPage())
  expect(html).toContain('Mejlen hämtades men minst ett brev kunde inte sparas.')
  expect(html).not.toContain('Det gick inte att hämta mejl')
})
