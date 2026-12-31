import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ session: vi.fn(), platform: vi.fn(), path: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: io.path }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.platform }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.session }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: () => { throw new Error('tjänstekontot får inte användas') } } }))
import { changeStoppedMailAction } from '@/app/admin/system-health/stoppedMailActions'
import { stoppedMailPanel } from '@/app/admin/system-health/stoppedMailPanel'

const id = (n: number) => 'c0000000-0000-4000-8000-00000000000' + n
const mail = { id: id(2), channel: 'customer_email', companyId: id(1), companyName: 'Provbolaget', purpose: 'contract.confirmation_sent', since: '2026-12-31T10:00:00Z', reason: 'mail_delivery_unverified', canRetry: true, canCancel: true }
const html = async (...mails: object[]) => {
  io.session.mockResolvedValue({ data: { total: mails.length, mails }, error: null })
  return renderToStaticMarkup(createElement('div', null, await stoppedMailPanel()))
}
const press = (action?: string) => { const form = new FormData(); if (action) form.set('action', action); return changeStoppedMailAction(id(1), 'customer_email', id(2), null, form) }
beforeEach(() => { vi.clearAllMocks() })

it('visar bolag, slag, skäl och knappar, och koder bara i hopfälld teknisk detalj', async () => {
  const shown = await html(mail)
  for (const text of ['Provbolaget: Bekräftelse på kundens avtal', 'Kontrollen före utskicket kunde inte slutföras', 'Skicka igen', 'Avbryt mejlet']) expect(shown).toContain(text)
  expect(shown.replace(/<details[\s\S]*?<\/details>/g, '').replace(/<[^>]*>/g, ' ')).not.toMatch(/[a-z]_[a-z]|c0000000/)
  expect(await html({ ...mail, reason: 'mail_sender_not_approved' })).toContain('avsändaren är inte godkänd')
})
it('ett oklart mejl kan avbrytas men inte skickas igen, och ett mottaget kan inte avbrytas', async () => {
  const unclear = await html({ ...mail, reason: 'unclear', canRetry: false })
  expect(unclear).toContain('kan ha skickats'); expect(unclear).not.toContain('Skicka igen'); expect(unclear).toContain('Avbryt mejlet')
  expect(await html({ ...mail, reason: 'unclear', canRetry: false, canCancel: false })).not.toContain('<button')
})
it('tom lista visar inget, och ett läsfel döljs inte', async () => {
  expect(await html()).toBe('<div></div>')
  io.session.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect(renderToStaticMarkup(createElement('div', null, await stoppedMailPanel()))).toContain('kunde inte läsas')
})
it('knapparna går genom personens egen session och svarar i klarspråk', async () => {
  io.session.mockResolvedValue({ data: 'cancelled', error: null })
  expect(await press('cancel')).toMatchObject({ ok: true, message: expect.stringContaining('avbrutet') })
  expect(io.session).toHaveBeenLastCalledWith('gridex_cancel_mail_v1', { p_company: id(1), p_channel: 'customer_email', p_id: id(2), p_confirm: true })
  io.session.mockResolvedValue({ data: 'queued', error: null })
  expect(await press('retry')).toMatchObject({ ok: true, message: expect.stringContaining('kö') })
  expect(io.session).toHaveBeenLastCalledWith('gridex_retry_stopped_mail_v1', expect.anything())
  for (const code of ['55P03', '42501', '23514', 'XX000']) {
    io.session.mockResolvedValue({ data: null, error: { code, message: 'mail_x' } })
    const answer = await press('cancel')
    expect(answer.ok).toBe(false); expect(answer.message).not.toMatch(/_|mail_x/)
  }
  io.session.mockRejectedValue(new Error('nät'))
  expect(await press('cancel')).toMatchObject({ ok: false, message: expect.stringContaining('kunde inte bekräftas') })
})
it('utan plattformsbehörighet eller giltigt val sker inget', async () => {
  expect((await press()).ok).toBe(false)
  io.platform.mockRejectedValueOnce(new Error('nej'))
  await expect(press('cancel')).rejects.toThrow('nej')
  expect(io.session).not.toHaveBeenCalled()
})
it('når nästa sida trots 50 kvarvarande mejl och går tillbaka efter sista avbrottet', async () => {
  io.session.mockResolvedValue({ data: { total: 51, mails: [mail] } })
  expect(renderToStaticMarkup(await stoppedMailPanel())).toContain('mailPage=2')
  io.session.mockResolvedValue({ data: { total: 50, mails: [] } })
  expect(renderToStaticMarkup(await stoppedMailPanel('2'))).toContain('mailPage=1')
  expect(io.session).toHaveBeenLastCalledWith('gridex_stopped_mail_v1', { p_page: 2 })
})
it('ett avbrott kan inte ta tillbaka ett tidigare utskick', async () => {
  io.session.mockResolvedValue({ data: 'cancelled' })
  expect((await press('cancel')).message).toContain('kan ha kommit fram')
})
it('säger när utkorgen själv försöker igen, utan extra knapp för utskick', async () => {
  const text = await html({ ...mail, reason: 'retry_pending', canRetry: false })
  expect(text).toContain('Kön försöker automatiskt igen')
  expect(text).toContain('Skapa inte ett nytt mejl')
  expect(text).not.toContain('Skicka igen')
})
