// Vad nätägaren ser innan koden är angiven, och vad mejlen innehåller. Databasens del prövas i grid-owner-secure-link-sql.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), jar: new Map<string, { value: string; options: Record<string, unknown> }>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [...io.jar].map(([name, item]) => ({ name, value: item.value })),
  set: (name: string, value: string, options: Record<string, unknown>) => { io.jar.set(name, { value, options }) } }), headers: async () => new Headers({ 'x-forwarded-for': '192.0.2.1' }) }))

import GridOwnerCasePage, { metadata } from '@/app/sakert-arende/page'
import { dropSession, findSession, keepSession } from '@/app/sakert-arende/session'
import { linkToken } from '@/lib/grid-owners/secureLink'
import { openCaseAction, requestCodeAction, resumeCaseAction } from '@/app/sakert-arende/actions'
import * as poaRoute from '@/app/sakert-arende/fullmakt/route'
import { renderManualEmailTemplate, type ManualEmailTemplateKey } from '@/lib/email/manualGridOwnerTemplates'
import { renderMeteringValuesMail } from '@/lib/metering/mailRequest/mailText'

const PERSON = { customer_name: 'Testa Exempelkund', customer_identifier: '19900101-1234', customer_number: 'K-77', site_address: 'Provgatan 1', postal_code: '111 22', city: 'Provstad', poa_reference: 'FM-1', poa_verification_number: 'V-1' }
const CASE = { case_reference: 'GX-FIR-1', facility_reference: '735999000000000006', tenant_company_name: 'Bolag A AB', tenant_organization_number: '559999-9984', ops_sender_name: 'Drift' }
const LINK = 'https://app.prov.test/sakert-arende#[[personlig-lank]]'
const leaked = (text: string) => Object.values(PERSON).filter(value => text.includes(value))

beforeEach(() => { vi.clearAllMocks(); io.jar.clear(); process.env.SIGNATURE_EVIDENCE_SECRET = 'prov' })

describe('mejlen till nätägare och elhandlare', () => {
  it.each(['current_supplier_contract_information_request', 'reminder', 'escalation', 'new_link'])('elhandlarens mejl %s innehåller aldrig kunden', key => {
    const all = JSON.stringify(renderManualEmailTemplate(key as ManualEmailTemplateKey, { ...CASE, ...PERSON, request_purpose: 'supplier_contract', secure_link: LINK } as never))
    expect(leaked(all)).toEqual([])
    for (const needed of [LINK, 'GX-FIR-1', '735999000000000006', 'Bolag A AB']) expect(all).toContain(needed)
    expect(all).not.toMatch(/bifoga|nätuppgifter/i)
  })
  it.each(['facility_information_request', 'reminder', 'escalation', 'new_link'])('%s innehåller ärendet men aldrig kunden', key => {
    const mail = renderManualEmailTemplate(key as ManualEmailTemplateKey, { ...CASE, ...PERSON, request_purpose: 'network', secure_link: LINK } as never)
    const all = JSON.stringify(mail)
    expect(leaked(all)).toEqual([])
    for (const needed of [LINK, 'GX-FIR-1', '735999000000000006', 'Bolag A AB']) expect(all).toContain(needed)
    expect(all).not.toMatch(/bifoga/i)
  })
  it('utan länk skrivs inget mejl alls, och det finns ingen mall för anmälan om byte', () => {
    expect(() => renderManualEmailTemplate('facility_information_request', { ...CASE } as never)).toThrow('grid_owner_secure_link_missing')
    expect(() => renderManualEmailTemplate('supplier_switch_manual' as never, { ...CASE, secure_link: LINK } as never)).toThrow()
  })
  it('mejlet efter nekad begäran om mätvärden har bara anläggning, period och avsändare', () => {
    const mail = renderMeteringValuesMail({ kind: 'request', caseReference: 'GX-1', companyName: 'Bolag A AB', organizationNumber: '559999-9984', facilityId: '735999000000000006', gridArea: 'NÄT',
      period: ['2026-10-31T23:00:00Z', '2026-11-30T23:00:00Z'], resolution: 'month', missing: [], replyTo: 'svar@plattform.test' })
    expect(mail.bodyText).toContain('735999000000000006')
    expect(JSON.stringify(mail)).not.toMatch(/fullmakt|personnummer|kundens namn/i)
  })
})

const LINK_A = '00000000-0000-4000-8000-00000000000a', LINK_B = '00000000-0000-4000-8000-00000000000b'
describe('omladdning i samma webbläsare', () => {
  it('kakan är skyddad, gäller i 30 minuter och bara på den här sidan', async () => {
    await keepSession(LINK_A, 'hemlig-session')
    expect([...io.jar]).toEqual([[`arende_${LINK_A}`, { value: 'hemlig-session', options: expect.objectContaining({ httpOnly: true, sameSite: 'strict', path: '/sakert-arende', maxAge: 1800 }) }]])
  })
  it('kakan hittas bara med rätt ärende eller rätt länk', async () => {
    await keepSession(LINK_A, 'a'); await keepSession(LINK_B, 'b')
    expect(await findSession(LINK_A)).toEqual({ link: LINK_A, session: 'a' })
    expect(await findSession(linkToken(LINK_B))).toEqual({ link: LINK_B, session: 'b' })
    for (const wrong of ['', 'gissning', '00000000-0000-4000-8000-00000000000c']) expect(await findSession(wrong)).toBeNull()
    await dropSession(LINK_A)
    expect(await findSession(LINK_A)).toBeNull()
  })
  it('utan kaka läses inget, med en slutad session stängs ärendet och kakan tas bort', async () => {
    expect(await resumeCaseAction(LINK_A)).toBeNull()
    expect(io.rpc).not.toHaveBeenCalled()
    await keepSession(LINK_A, 'a')
    io.rpc.mockResolvedValue({ data: { stop: 'session_expired' }, error: null })
    expect(await resumeCaseAction(LINK_A)).toMatchObject({ ok: false, final: true, message: expect.stringContaining('Tiden har gått ut') })
    expect(await findSession(LINK_A)).toBeNull()
  })
  it('en session för ett annat ärende visar inget', async () => {
    await keepSession(LINK_A, 'a')
    io.rpc.mockResolvedValue({ data: { link: LINK_B, company: LINK_B, request: LINK_B, poa: LINK_B }, error: null })
    expect(await resumeCaseAction(LINK_A)).toMatchObject({ ok: false, final: true })
    expect(io.from).not.toHaveBeenCalled()
  })
})

describe('sidan före koden', () => {
  it('att hämta sidan läser inget och visar inget', () => {
    const html = renderToStaticMarkup(React.createElement(GridOwnerCasePage))
    expect(html).toContain('<button')
    expect(io.rpc).not.toHaveBeenCalled()
    expect(io.from).not.toHaveBeenCalled()
    expect(metadata).toMatchObject({ robots: { index: false, follow: false }, referrer: 'no-referrer' })
  })
  it('fullmakten går bara att hämta med POST, och svaret får inte sparas', async () => {
    expect(Object.keys(poaRoute)).not.toContain('GET')
    io.rpc.mockResolvedValue({ data: { stop: 'unknown' }, error: null })
    const body = new FormData(); body.set('case', LINK_A)
    const response = await poaRoute.POST(new Request('https://app.prov.test/sakert-arende/fullmakt', { method: 'POST', body }))
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
  })
  it('fel i databasen ger vanlig text, och varken hemlighet eller kunduppgift hamnar i loggen', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.rpc.mockResolvedValue({ data: null, error: { message: `fel för ${PERSON.customer_identifier}` } })
    for (const reply of [await requestCodeAction('hemligt-id'), await openCaseAction('hemligt-id', '123456')]) {
      expect(reply).toEqual({ ok: false, final: false, message: 'Det gick inte att öppna ärendet just nu. Försök igen om en stund.' })
    }
    expect(log).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/hemligt-id|123456|1990/)
    log.mockRestore()
  })
})
