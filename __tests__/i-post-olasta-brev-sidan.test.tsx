// OPS-048: sidan för brevlådor visar i klartext vilka brev som saknas och när de prövas igen.
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], protected: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/CompanySelect', () => ({ default: () => null }))
vi.mock('@/app/admin/manual-mailboxes/actions', () => ({ saveManualMailboxAction: async () => undefined, toggleManualMailboxAction: async () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ email: 'granskare@example.test' }) }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerIds: io.protected }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { const q = { select: () => q, order: () => q, limit: async () => ({ data: io.rows }) }; return q } } }))
import Page from '@/app/admin/manual-mailboxes/page'

const scan = { version: 1, uid_validity: '7', mailbox_fingerprint: 'nu', last_scanned_uid: 12 }
const attempt = (uid: number, patch = {}) => ({ attempts: 1, uid, uid_validity: '7', mailbox_fingerprint: 'nu', last_attempt_at: '2026-12-31T10:00:00Z',
  received_at: '2026-12-31T09:30:00Z', sender: 'svar@natbolag.example', ...patch })
const row = (attempts: object[], patch = {}) => ({ id: 'l1', company_id: 'bolag-a', mailbox_name: 'Post', mailbox_type: 'escalation', environment: 'production', is_active: true, is_verified: true,
  last_polled_at: '2026-12-31T10:00:00Z', poll_interval_minutes: 5, last_error: 'Brev som inte kunde läsas in: 1. Nummer i brevlådan: 10.',
  metadata: { manual_imap_scan: scan, message_attempts: Object.fromEntries(attempts.map((value, index) => [index, value])) }, ...patch })
const show = async (...rows: Record<string, unknown>[]) => { io.rows = rows; return renderToStaticMarkup(await Page({}) as ReactElement).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime('2026-12-31T10:01:00Z'); io.protected.mockReset().mockResolvedValue(new Set()) })
afterEach(() => vi.useRealTimers())

it('visar antal, datum i svensk tid, avsändare och nästa försök, tätt eller nästa dygn', async () => {
  const text = await show(row([attempt(10), attempt(11, { attempts: 5, dead_lettered_at: '2026-12-31T10:00:00Z', sender: undefined, received_at: undefined })]))
  expect(text).toContain('2 brev gick inte att läsa.')
  expect(text).toMatch(/Kom 31 dec\. 2026,? (kl\. )?10:30, från svar@natbolag\.example\. Nästa försök tidigast 31 dec\. 2026,? (kl\. )?11:05\./)
  expect(text).toMatch(/Okänt datum, från okänd avsändare\. Nästa försök tidigast 1 jan\. 2027,? (kl\. )?11:00\./)
  expect(text).not.toContain('Ett fel registrerades')
  expect(text).not.toContain('Nummer i brevlådan')
})
it('ett brev från före ett byte av brevlåda visas först, utan löfte om nytt försök', async () => {
  const text = await show(row([attempt(10), attempt(9, { uid: undefined, mailbox_fingerprint: undefined, uid_validity: undefined, lost_at: '2026-12-31T10:00:00Z' })]))
  expect(text).toContain('2 brev gick inte att läsa.')
  expect(text).toMatch(/natbolag\.example\. Brevlådan har bytts eller ställts om, och brevet är inte hittat där\..*Nästa försök/)
})
it('döljer avsändaren när bolaget har kunder med skyddade uppgifter, och när det inte går att avgöra', async () => {
  for (const answer of [async () => new Set(['kund']), async () => { throw new Error('nere') }]) {
    io.protected.mockImplementation(answer)
    const text = await show(row([attempt(10)]))
    expect(text).toContain('1 brev gick inte att läsa.')
    expect(text).toContain('Avsändaren visas inte här')
    expect(text).not.toContain('natbolag')
  }
  expect(io.protected).toHaveBeenCalledWith('bolag-a')
})
it('lovar inget nytt försök för en inaktiv brevlåda, och säger nästa hämtning när tiden har passerat', async () => {
  expect(await show(row([attempt(10)], { is_active: false }))).toContain('Inget nytt försök är planerat.')
  vi.setSystemTime('2026-12-31T12:00:00Z')
  expect(await show(row([attempt(10)]))).toContain('Nytt försök görs vid nästa hämtning.')
})
it('visar högst tjugo brev och säger hur många som är kvar', async () => {
  const text = await show(row(Array.from({ length: 23 }, (_, index) => attempt(index + 1))))
  expect(text).toContain('23 brev gick inte att läsa.'); expect(text).toContain('Och 3 brev till.')
  expect(text.match(/Kom 31/g)).toHaveLength(20)
})
it('motprov: brev från en tidigare brevlåda räknas inte, och andra fel visas som förut', async () => {
  const text = await show(row([attempt(10, { mailbox_fingerprint: 'gammal' })], { last_error: 'anslutningen bröts' }))
  expect(text).not.toContain('gick inte att läsa'); expect(text).toContain('Ett fel registrerades.')
  expect(io.protected).not.toHaveBeenCalled()
  expect(await show(row([], { last_error: null }))).not.toContain('Ett fel registrerades.')
})
