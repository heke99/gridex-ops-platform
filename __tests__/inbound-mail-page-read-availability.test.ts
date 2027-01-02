// OPS-1711-33: failed count and poll-history reads are shown as unknown/unavailable, never as zero or an empty history.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fail: new Set<string>() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ userId: 'synthetic-admin', email: 'synthetic@example.invalid' }),
  requirePlatformAdminActionAccess: async () => ({ userId: 'synthetic-admin' }),
}))
vi.mock('@/lib/inbound-mail/edielInboundProcessor', () => ({ processInboundEmailMessage: vi.fn() }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller', () => ({ processQueuedInboundProcessingJobs: vi.fn(), runInboundEdielMailEngine: vi.fn(), syncActiveInboundProcessingJobForMessage: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let counting = false
  const filters: string[] = []
  const query: Record<string, unknown> = {
    select: (_columns: string, options?: { count?: string }) => { counting = options?.count === 'exact'; return query },
    eq: (key: string, value: string) => { filters.push(`${key}=${value}`); return query },
    or: (value: string) => { filters.push(value); return query },
    order: () => query,
    limit: () => query,
    then: (resolve: (value: unknown) => unknown) => {
      const key = counting ? `count:${table}:${filters.join('&')}` : table
      if (io.fail.has(key) || io.fail.has(counting ? 'count:*' : '-')) return resolve({ data: null, count: null, error: { message: `synthetic ${key} failure` } })
      if (counting) return resolve({ data: null, count: 0, error: null })
      if (table === 'ediel_mailboxes') return resolve({ data: [{ id: 'mailbox-1', mailbox_name: 'Synthetic shared', last_error: 'unexpected_error PRIVATE_DETAIL', company_id: null, environment: 'test', is_active: true, metadata: { scope: 'platform_shared' }, updated_at: '2026-11-01T00:00:00Z' }], error: null })
      return resolve({ data: [], error: null })
    },
  }
  return query
} } }))

import InboundMailPage from '@/app/admin/inbound-mail/page'

const render = async () => renderToStaticMarkup(await InboundMailPage())
// The mailbox settings also say "Inkommande mejl". Read the number
// immediately following the matching heading, never another card's count.
const card = (html: string, label: string) => Array.from(
  html.matchAll(/<p\b[^>]*>\s*([^<]+?)\s*<\/p>\s*<p\b[^>]*text-3xl[^>]*>([^<]*)<\/p>/g),
).find(([, heading]) => heading.trim() === label)?.[2]

beforeEach(() => {
  io.fail = new Set()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('OPS-1711-33 inbound mail read availability', () => {
  it('shows unknown counts and a poll-history error while the working parts still render', async () => {
    io.fail = new Set(['count:*', 'ediel_inbound_poll_runs'])
    const html = await render()
    expect(card(html, 'Inkommande mejl')).toBe('Okänt')
    expect(card(html, 'Manuell granskning')).toBe('Okänt')
    expect(card(html, 'Fel')).toBe('Okänt')
    expect(html).toContain('Antalet kunde inte läsas.')
    expect(html).toContain('Hämtningshistoriken kunde inte läsas.')
    expect(html).toContain('GRIDEX-INBOUND-READ')
    expect(console.error).toHaveBeenCalledWith('GRIDEX-INBOUND-READ', { section: 'history' })
    expect(console.error).toHaveBeenCalledWith('GRIDEX-INBOUND-READ', { section: 'counts' })
    expect(html).not.toContain('Inga hämtningar har registrerats ännu.')
    expect(html).toContain('Synthetic shared')
  })

  it('reports a primary read failure with a support code and no database message', async () => {
    io.fail.add('ediel_mailboxes')
    const html = await render()
    expect(html).toContain('GRIDEX-INBOUND-READ')
    expect(html).toContain('Ladda om sidan en gång')
    expect(html).not.toContain('synthetic ediel_mailboxes failure')
    expect(console.error).toHaveBeenCalledExactlyOnceWith('GRIDEX-INBOUND-READ', { section: 'messages' })
  })

  it('treats one failed source of the error card as unknown, not as a partial sum', async () => {
    io.fail = new Set(['count:inbound_processing_jobs:status.eq.failed,status.eq.retry'])
    const html = await render()
    expect(card(html, 'Fel')).toBe('Okänt')
    expect(card(html, 'Inkommande mejl')).toBe('0')
  })

  it('shows real zero and the empty history only when the reads succeeded', async () => {
    const html = await render()
    expect(card(html, 'Inkommande mejl')).toBe('0')
    expect(card(html, 'Fel')).toBe('0')
    expect(html).not.toContain('kunde inte läsas')
    expect(html).toContain('Inga hämtningar har registrerats ännu.')
  })
})

it('visar hur brevlådan ska kontrolleras utan att lämna ut databastext', async () => {
  const html = await render()
  expect(html).toContain('Kontrollera brevlådans anslutning')
  expect(html).not.toMatch(/unexpected_error|PRIVATE_DETAIL|Manual review/)
})
