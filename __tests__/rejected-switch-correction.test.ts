import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ messages: [] as Array<Record<string, unknown>>, rejected: null as Record<string, unknown> | null, open: [] as Array<Record<string, unknown> | null>, start: vi.fn(), allowed: true }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw Object.assign(Error('REDIRECT ' + to), { redirect: true }) }, unstable_rethrow: (error: { redirect?: boolean }) => { if (error.redirect) throw error } }))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ createSupplierSwitchRequestAction: io.start }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'handlaggare' }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({ readFirstZ03ResendState: async () => 'free', confirmFirstZ03Resend: async () => undefined }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (company: string) => { if (!io.allowed) throw Error('Forbidden'); return company } }))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: async () => io.rejected, findOpenSupplierSwitchRequestForSite: async () => io.open.shift() ?? null }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => {
  if (table === 'supplier_switch_requests') {
    const none = { eq: () => none, neq: () => none, gte: () => none, limit: async () => ({ data: [], error: null }) }
    return none
  }
  let rows = io.messages.filter(row => row.company_id === company)
  const q = { eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return q },
    in: async (key: string, values: unknown[]) => ({ data: rows.filter(row => values.includes(row[key])), error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) }
  return q
} }))
import { gridOwnerRejectionReasons, readSwitchRejection, withRejectionReasons } from '@/lib/operations/rejectionReasons'
import { resendRejectedSwitchAction } from '@/app/admin/operations/switches/resend-rejected-action'
import RejectedSwitchPanel from '@/components/admin/operations/RejectedSwitchPanel'

const aperak = (...errors: string[]) => `UNB+UNOC:3+54321:ZZ+40001:ZZ+270110:1200+K1'UNH+1+APERAK:D:96A:UN'BGM+++34'${errors.join('')}UNT+9+1'UNZ+1+K1'`
const two = aperak("ERC+42::260'FTX+AAO++227::260+Felaktigt Kund-id 5560000009'", "ERC+42::260'FTX+AAO++262::260+Felaktigt Balansansvarig 99999'")
beforeEach(() => {
  vi.stubGlobal('React', React); io.start.mockReset(); io.allowed = true; io.open = []
  io.messages = [{ id: 'ut', company_id: 'bolag', switch_request_id: 'byte', direction: 'outbound', related_message_id: 'in' },
    { id: 'in', company_id: 'bolag', customer_id: 'kund', direction: 'inbound', message_family: 'APERAK', raw_payload: two }]
  io.rejected = { id: 'byte', company_id: 'bolag', customer_id: 'kund', site_id: 'anlaggning', contract_id: 'avtal', customer_contract_id: 'avtal', request_type: 'move_in', status: 'rejected', failure_reason: 'APERAK avvisade Ediel-meddelandet.', confirmed_start_date: null }
})

describe('nätägarens skäl visas i klartext', () => {
  it('varje fel visas, även när flera kom i samma svar', async () => {
    const reasons = await readSwitchRejection('bolag', 'byte', 'ut')
    expect(reasons).toHaveLength(2)
    expect(reasons[0]).toContain('Kund-id'); expect(reasons[0]).toContain('Felaktigt Kund-id 5560000009'); expect(reasons[0]).toContain('Rätta kundens uppgifter på kundkortet.')
    expect(reasons[1]).toContain('Balansansvarig')
    expect(reasons.join()).not.toMatch(/ERC|BGM|PRODAT|APERAK|\b227\b|\b262\b/)
  })
  it('föreskrivna fel får sin egen text, och ett godkännande är inget fel', () => {
    expect(gridOwnerRejectionReasons(aperak("ERC+40::260'FTX+AAO++105::260+Anläggningen kan inte identifieras'"))).toEqual(['Anläggningen kan inte identifieras.'])
    expect(gridOwnerRejectionReasons(aperak("ERC+100::260'FTX+AAO+++OK'"))).toEqual([])
    expect(gridOwnerRejectionReasons(null)).toEqual([])
  })
  it('uppgiften visar skälen i stället för "BGM 34", men aldrig ett annat bolags svar', async () => {
    const task = { id: 'u', company_id: 'bolag', customer_id: 'kund', task_type: 'ediel_negative_aperak', title: 'Negativ APERAK mottagen', description: 'BGM 34. Korrigera PRODAT-felet innan eventuell omsändning.', metadata: { inboundEdielMessageId: 'in' } } as never
    const [shown] = await withRejectionReasons([task]) as Array<{ title: string; description: string }>
    expect(shown.title).toBe('Nätägaren nekade meddelandet')
    expect(shown.description).toContain('Kund-id är felaktigt.')
    expect(shown.description).toContain('Balansansvarig')
    expect(shown.description).not.toMatch(/5560000009|BGM|PRODAT|APERAK/)
    const other = { ...(task as object), company_id: 'annat' } as never
    const [fallback] = await withRejectionReasons([other]) as Array<{ description: string }>
    expect(fallback.description).toContain('Kontakta nätägaren')
    expect(fallback.description).not.toMatch(/Kund-id|Balansansvarig|BGM/)
    const kept = { ...(task as object), description: 'Leverantörsbytet väntar inte längre på svar och ändras inte.' } as never
    expect((await withRejectionReasons([kept]) as Array<{ description: string }>)[0].description).toContain('ändras inte')
  })
  it('ett annat bolag eller ett annat byte får inga skäl', async () => {
    expect(await readSwitchRejection('annat', 'byte', 'ut')).toEqual([])
    expect(await readSwitchRejection('bolag', 'annat', 'ut')).toEqual([])
  })
})

describe('ett nekat byte skickas igen utan att meddelandet skrivs för hand', () => {
  const form = (change: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ switchRequestId: 'byte', requested_start_date: '2027-02-01', ...change })) f.set(k, v); return f }
  it('ett nytt ärende skapas på den vanliga vägen med samma kund, anläggning och typ', async () => {
    io.open = [null, { id: 'nytt' }]
    await expect(resendRejectedSwitchAction(null, form())).rejects.toThrow('REDIRECT /admin/operations/switches/nytt')
    expect(io.start).toHaveBeenCalledOnce()
    expect(Object.fromEntries(io.start.mock.calls[0][0])).toEqual({ contract_id: 'avtal', customer_id: 'kund', site_id: 'anlaggning', request_type: 'move_in', requested_start_date: '2027-02-01' })
  })
  it.each([[{ contract_id: null, customer_contract_id: null }], [{ contract_id: 'annat' }]])('utan ett bestämt avtal skickas inget %o', async change => {
    io.rejected = { ...io.rejected, ...change }
    expect((await resendRejectedSwitchAction(null, form()))?.error).toContain('saknar ett bestämt avtal')
    expect(io.start).not.toHaveBeenCalled()
  })
  it('dubbelklick ger inget andra ärende', async () => {
    io.open = [{ id: 'nytt' }]
    await expect(resendRejectedSwitchAction(null, form())).rejects.toThrow('/nytt')
    expect(io.start).not.toHaveBeenCalled()
  })
  it.each([['redan bekräftat', { confirmed_start_date: '2027-02-01' }], ['nej från nätägaren i sak', { failure_reason: 'Nätägaren nekade bytet.' }], ['väntar på svar', { status: 'submitted' }],
    ['stoppat efter ånger', { lifecycle_blocked: true }], ['pausat', { paused_at: '2027-01-01' }]])('%s: inget skickas', async (_, change) => {
    io.rejected = { ...io.rejected, ...change }
    expect((await resendRejectedSwitchAction(null, form()))?.error).toContain('Bara ett ärende som nätägaren har nekat')
    expect(io.start).not.toHaveBeenCalled()
  })
  it('stopp på den vanliga vägen och fel bolag ger ett svar, inget ärende', async () => {
    expect((await resendRejectedSwitchAction(null, form()))?.error).toContain('Inget har skickats')
    io.start.mockClear(); io.allowed = false
    expect((await resendRejectedSwitchAction(null, form()))?.error).toBeTruthy()
    expect(io.start).not.toHaveBeenCalled()
  })
  it('första kunden: rutan kräver superadminens kryss, annars syns inget kryss', () => {
    const show = (firstCustomer: boolean, superadmin = true) => renderToStaticMarkup(React.createElement(RejectedSwitchPanel, { switchRequestId: 'byte', reasons: ['x'], customerHref: null, startDate: null, canResend: true, firstCustomer, superadmin }))
    expect(show(true)).toContain('Jag bekräftar en ny anmälan'); expect(show(false)).not.toContain('confirm_first_resend')
    expect(show(true, false)).toContain('Be en superadmin bekräfta'); expect(show(true, false)).not.toContain('<button')
    expect(show(false, false)).toContain('Skicka igen')
  })
  it('rutan visar skälen och en knapp, men inget fält för meddelandetext', () => {
    const html = renderToStaticMarkup(React.createElement(RejectedSwitchPanel, { switchRequestId: 'byte', reasons: gridOwnerRejectionReasons(two), customerHref: '/admin/customers/kund', startDate: '2027-02-01', canResend: true }))
    expect(html).toContain('Skicka igen med rättade uppgifter'); expect(html).toContain('/admin/customers/kund'); expect(html).not.toContain('<textarea')
    expect(html).not.toMatch(/PRODAT|APERAK|EDIFACT|Z03/)
  })
})

it('skiljer saknat kund-id från felaktigt och parar inte ihop olika anläggningar', async () => {
  const { rejectionNotice } = await import('@/lib/operations/gridOwnerRejection')
  const first = "ERC+41::260'FTX+AAO++227::260+Kund-id saknas'RFF+Z07:A'"
  const second = "ERC+42::260'FTX+AAO++262::260+Felaktigt Balansansvarig 99999'RFF+Z07:B'"
  expect(rejectionNotice(aperak(first)).description).toContain('Kund-id saknas.')
  for (const raw of [aperak(first, second), "BGM+++34'ERC+42::260'FTX+AAO++227::260+?", aperak("ERC+40::260'FTX+AAO++999::260+FEL 123'")]) {
    const { description } = rejectionNotice(raw)
    expect(description).toContain('Kontakta nätägaren')
    expect(description).not.toMatch(/Kund-id|Balansansvarig|999|BGM|ERC/)
  }
})
