// r4456: 25.9
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error('till ' + path) } }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.access, requirePlatformAdminAccess: io.access }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

import { decideStuckE66Action } from '@/app/admin/ediel/unresolved/actions'
import StuckE66 from '@/app/admin/ediel/unresolved/StuckE66'
import { listStuckE66, stuckE66Notice } from '@/lib/ediel/operations/stuckE66'

const id = (n: number) => '25900000-0000-4000-8000-' + String(n).padStart(12, '0')
const row = { sourceId: id(5), transactionId: 'IDE1', environment: 'production', cause: 'metering_ownership_changed', since: '2026-12-11T09:00:00Z',
  waiting: false, canRetry: true, canClose: true, externalPoint: '735999888000000017',
  answered: false, replyRequested: true, replyDueAt: null as string | null, rejectCode: null as string | null }
const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ companyId: id(1), sourceId: id(5), transactionId: 'IDE1', decision: 'retry', ...values })) data.set(key, value)
  return data
}
beforeEach(() => {
  io.access.mockReset().mockResolvedValue({ companyId: id(1), userId: id(77) })
  io.rpc.mockReset().mockImplementation(async name => ({ data: name === 'gridex_list_stuck_e66_v1' ? [row] : 'ok', error: null }))
})

it('visar orsaken och båda besluten för det valda bolaget', async () => {
  const items = await listStuckE66(id(1))
  expect(io.rpc).toHaveBeenCalledWith('gridex_list_stuck_e66_v1', { p_company: id(1), p_actor: id(77) })
  const html = renderToStaticMarkup(React.createElement(StuckE66, { items, companyId: id(1), notice: stuckE66Notice('supply_period_missing') }))
  for (const text of ['735999888000000017', 'har ändrats sedan filen togs emot', 'Pröva om filen', 'Avsluta med skäl', 'exakt en leveransperiod']) expect(html).toContain(text)
  await expect(listStuckE66(id(2))).rejects.toThrow('Välj rätt bolag.')
  expect(stuckE66Notice('<b>annat</b>')).toBeNull()
})
it('25.12: äldre svar som inte är skickade räknas, även när ingen fil har stannat', () => {
  const show = (oldReplies: number | null) => renderToStaticMarkup(React.createElement(StuckE66, { items: [], companyId: id(1), notice: null, oldReplies }))
  expect(show(0)).toBe('')
  expect(show(3)).toContain('3 svar på äldre mätvärdesfiler är inte skickade. De skickas inte automatiskt.')
  expect(show(null)).toContain('Äldre svar på mätvärdesfiler kunde inte räknas.')
})

it('ett okänt fel visar inte databasens kod, och en väntande fil visas som väntande', () => {
  const html = renderToStaticMarkup(React.createElement(StuckE66, { companyId: id(1), notice: null, items: [
    { ...row, label: 'Filen väntar på en nyare fil', rejectText: null, waiting: true, canRetry: false, canClose: false }] }))
  expect(html).toContain('Väntar sedan')
  expect(html).not.toContain('<form')
})
it('skickar beslutet med inloggat bolag och användare', async () => {
  await expect(decideStuckE66Action(form({}))).rejects.toThrow('?e66=ok#stannade')
  await expect(decideStuckE66Action(form({ decision: 'close', note: ' Punkten är såld ', transactionId: '' }))).rejects.toThrow('?e66=ok#stannade')
  expect(io.rpc.mock.calls.map(call => call[1])).toEqual([
    { p_company: id(1), p_source: id(5), p_transaction: 'IDE1', p_actor: id(77), p_decision: 'retry', p_note: null },
    { p_company: id(1), p_source: id(5), p_transaction: null, p_actor: id(77), p_decision: 'close', p_note: 'Punkten är såld' },
  ])
})
it.each([[{ companyId: id(2) }], [{ decision: 'close', note: '  ' }], [{ decision: 'delete' }], [{ sourceId: 'x' }]])('stoppar %j före databasen', async values => {
  await expect(decideStuckE66Action(form(values as unknown as Record<string, string>))).rejects.toThrow('?e66=invalid#stannade')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('kräver plattformsadministratör och sparar aldrig ett fel som ett beslut', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { message: 'e66_decision_forbidden', code: '42501' } })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await expect(decideStuckE66Action(form({}))).rejects.toThrow('?e66=failed#stannade')
  io.access.mockRejectedValue(new Error('forbidden'))
  await expect(decideStuckE66Action(form({}))).rejects.toThrow('forbidden')
})

it('SIM-77: visar fristen för oklar kvalitet utan att föreslå en svarskod', async () => {
  io.rpc.mockResolvedValueOnce({ data: [{ ...row, cause: 'utilts_quantity_quality_unsupported', transactionId: null,
    externalPoint: null, replyDueAt: '2026-12-11T09:30:00Z' }], error: null })
  const items = await listStuckE66(id(1))
  const html = renderToStaticMarkup(React.createElement(StuckE66, { items, companyId: id(1), notice: null }))
  expect(html).toContain('kvalitetskod')
  expect(html).toContain('Svaret ska skickas senast')
  expect(html).toContain('10:30')
  expect(html).not.toContain('UTILTS-ERR')
  expect(html).not.toContain('Värdet kan inte lagras')
})

// 25.12c
it('visar svarstiden, felkoden och orsaken före beslutet, och skickar koden som visades', async () => {
  io.rpc.mockResolvedValueOnce({ data: [{ ...row, replyDueAt: '2026-12-11T09:30:00Z', rejectCode: 'E50' }], error: null })
  const items = await listStuckE66(id(1))
  const html = renderToStaticMarkup(React.createElement(StuckE66, { items, companyId: id(1), notice: null }))
  for (const text of ['Svaret ska skickas senast', 'Värdet kan inte lagras', 'UTILTS-ERR med koden E50, mätpunkten är känd, men perioden är fel', 'value="E50"', 'Pröva om filen']) expect(html).toContain(text)
  // Serien ska besvaras. Den kan inte avslutas utan svar när felsvaret är möjligt.
  expect(html).not.toContain('Avsluta med skäl')
  await expect(decideStuckE66Action(form({ decision: 'reject', code: 'E50', note: 'Utan leverans' }))).rejects.toThrow('?e66=ok#stannade')
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_reject_stuck_e66_v1',
    { p_company: id(1), p_source: id(5), p_transaction: 'IDE1', p_actor: id(77), p_code: 'E50', p_note: 'Utan leverans' })
})
it('ett redan besvarat ärende visar inget felsvar och hänvisar till kontakt på annat sätt', async () => {
  io.rpc.mockResolvedValueOnce({ data: [{ ...row, answered: true }], error: null })
  const html = renderToStaticMarkup(React.createElement(StuckE66, { items: await listStuckE66(id(1)), companyId: id(1), notice: stuckE66Notice('already_answered') }))
  expect(html).toContain('måste nätägaren kontaktas på annat sätt')
  expect(html).not.toContain('Värdet kan inte lagras')
  expect(html).toContain('Svaret till nätägaren ändras inte.')
})
it('har nätägaren inte begärt kvitto säger sidan inte att ett svar har skickats', async () => {
  io.rpc.mockResolvedValueOnce({ data: [{ ...row, answered: true, replyRequested: false }], error: null })
  const html = renderToStaticMarkup(React.createElement(StuckE66, { items: await listStuckE66(id(1)), companyId: id(1), notice: stuckE66Notice('already_received') }))
  expect(html).toContain('Nätägaren begärde inget kvitto och får därför inget svar.')
  expect(html).toContain('Inga fler mätvärden läses in. Nätägaren får inget svar.')
  expect(html).not.toMatch(/positivt svar|Svaret till nätägaren/)
})
it.each([[{ decision: 'reject', code: 'E99', note: 'x' }], [{ decision: 'reject', code: 'E14', note: '' }], [{ decision: 'reject', note: 'x' }]])('stoppar felsvaret %j före databasen', async values => {
  await expect(decideStuckE66Action(form(values as unknown as Record<string, string>))).rejects.toThrow('?e66=invalid#stannade')
  expect(io.rpc).not.toHaveBeenCalled()
})
