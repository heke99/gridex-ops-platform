// Kundkortets vy och åtgärder för mätvärden via mejl: vem som ser knappar, vem servern släpper in och vilka ord som visas.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ needed: [] as string[], shield: 'none', can: false, rpc: [] as Array<{ name: string; args: Record<string, unknown> }>, row: null as Record<string, unknown> | null, mailed: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', () => {
  class CustomerActionError extends Error { constructor(public code: string, message: string) { super(message) } }
  return { CustomerActionError, runCustomerCardAction: async (run: () => Promise<unknown>) => { try { return await run() } catch (error) { return { status: 'error', message: (error as Error).message } } } }
})
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (needed: string[]) => { state.needed = needed; return { userId: 'person' } } }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_user: string, company: string) => { if (company !== 'bolag') throw new Error('Du saknar behörighet till bolaget.'); return company } }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ RESTRICTED_CUSTOMER_MESSAGE: 'Skyddad kund.', protectedCustomerAccess: async () => state.shield }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => { const q = { eq: () => q, maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }; return q } }))
vi.mock('@/lib/metering/mailRequest/worker', () => ({ requestMeteringValuesByMail: async (input: unknown) => { state.mailed.push(input); return { message: 'Mejlet är köat.' } }, closeCaseMail: async () => undefined }))
vi.mock('@/lib/metering/mailRequest/store', () => ({ canHandleMeteringCases: async () => state.can, readCase: async () => state.row, meteringMailRpc: async (name: string, args: Record<string, unknown>) => { state.rpc.push({ name, args }); return { saved: 1 } } }))
import { approveMeteringProposalAction, decideMeteringCaseAction, requestMeteringByMailAction, setMeteringMailSendingAction } from '@/app/admin/customers/[id]/metering-mail-actions'
import { MeteringCases } from '@/components/admin/metering/MeteringCases'
import type { CaseView, CustomerMetering } from '@/lib/metering/mailRequest/cases'

const CASE = '11111111-1111-4111-8111-111111111111'
const item: CaseView = {
  id: CASE, typ: 'matvarden', typText: 'Begäran av mätvärden', kund: { id: 'kund', namn: 'Kund' }, bolag: { id: 'bolag', namn: 'Bolag' }, natagare: { id: 'n', namn: 'Exempelnät' },
  status: 'behöver åtgärd', steg: 'Granska värden', stegNyckel: 'granska', orsak: 'Nätägaren nekade. Tekniskt fel hos nätägaren.', atgard: 'Granska värdena i svaret.', atgardKod: 'granska_varden',
  skapad: '2026-12-01T10:00:00Z', senastAndrad: '2026-12-08T10:00:00Z', lostTid: null, lank: `/admin/customers/kund?tab=billing-metering#arende-${CASE}`,
  anlaggning: '735999000000000017', period: '2026-11-01 00:00 till 2026-12-01 00:00', begaranId: 'b', mejlArendeId: 'm', losning: null, kanMejla: true, kanKomplettera: true,
  svar: [{ id: 's', tid: '2026-12-08T09:00:00Z', text: 'Se bilaga <script>' }], historik: [{ id: 'h', steg: 'Begärt', text: 'Begärt från nätägaren.', tid: '2026-12-01T10:00:00Z' }],
  forslag: [{ id: 'f', fil: 'svar.csv', status: 'forslag', hash: 'hash', antal: 1, summaKwh: 812.4, anmarkningar: [], rader: [{ period: 'november', kwh: '812.4' }], hogsta: { period: 'den 3 november', kwh: '99' }, beslut: null }],
}
const metering: CustomerMetering = { available: true, sendingEnabled: false, cases: [item, { ...item, id: 'arkiv', status: 'löst', lostTid: '2026-12-09T10:00:00Z', kanMejla: false, forslag: [] }],
  values: [{ meteringPointId: 'p', month: '2026-10', source: 'ediel', count: 1, kwh: '700', from: '2026-09-30T22:00:00Z', to: '2026-10-31T23:00:00Z' }, { meteringPointId: 'p', month: '2026-11', source: 'mejl', count: 1, kwh: '812.4', from: '2026-10-31T23:00:00Z', to: '2026-11-30T23:00:00Z' }], differences: [{ period: 'november', mejlKwh: 812.4, edielKwh: 810 }] }
const render = (canHandle: boolean, canChangeSending = false) => renderToStaticMarkup(createElement(MeteringCases, { metering, companyId: 'bolag', customerId: 'kund', canHandle, canChangeSending, requests: [{ id: 'r', status: 'sent', request_scope: 'meter_values', requested_period_start: '2026-12-01', requested_period_end: '2026-12-31' }] }))
const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries({ expected_company_id: 'bolag', customer_id: 'kund', ...fields })) data.set(key, value); return data }
const idle = { status: 'idle' } as Parameters<typeof decideMeteringCaseAction>[0]

beforeEach(() => { state.can = false; state.shield = 'none'; state.rpc.length = 0; state.mailed.length = 0; state.row = { id: CASE, customer_id: 'kund' } })

describe('vyn', () => {
  it('förväljer en enda säker begäran men begär eller godkänner inget', () => {
    const request = { id: 'r1', company_id: 'bolag', customer_id: 'kund', status: 'sent', request_scope: 'meter_values',
      metering_point_id: 'punkt', grid_owner_id: 'nät', requested_period_start: '2026-12-01', requested_period_end: '2026-12-31',
      request_payload: {} as Record<string, unknown> }
    const show = (...requests: typeof request[]) => renderToStaticMarkup(createElement(MeteringCases, {
      metering, companyId: 'bolag', customerId: 'kund', canHandle: true, canChangeSending: false, requests,
    }))
    const chosen = /<option(?=[^>]*value="r1")(?=[^>]*selected)[^>]*>/
    const dates = { requested_period_start: request.requested_period_start, requested_period_end: request.requested_period_end }
    // listGridOwnerDataRequestsByCustomerId läser även de datum som sparades i request_payload.
    const saved = { ...dates, company_id: 'bolag', request_scope: 'meter_values', customer: { id: 'kund' },
      tenant: { company_id: 'bolag' }, metering_point: { id: 'punkt', grid_owner_id: 'nät' } }
    expect(show({ ...request, request_payload: saved })).toMatch(chosen)
    expect(show({ ...request, request_payload: dates })).toMatch(chosen)
    for (const change of [{ company_id: 'annat' }, { request_scope: 'other' }, { customer: { id: 'annan' } },
      { tenant: { company_id: 'annat' } }, { metering_point: { id: 'annan', grid_owner_id: 'nät' } },
      { metering_point: { id: 'punkt', grid_owner_id: 'annat' } }]) {
      expect(show({ ...request, request_payload: { ...saved, ...change } })).not.toMatch(chosen)
    }
    expect(show(request)).toMatch(chosen)
    expect(show(request)).toContain('Begär via mejl')
    expect(show(request)).not.toContain('checked=""')
    expect(show(request, {...request, id: 'r2'})).not.toMatch(chosen)
    for (const patch of [{ company_id: 'annat' }, { customer_id: 'annan' }, { metering_point_id: '' }, { grid_owner_id: '' },
      { requested_period_end: '2026-11-30' }, { requested_period_end: '2026-11-31' }, { requested_period_start: '' },
      { request_payload: { requested_period_start: dates.requested_period_start } },
      { request_payload: { requested_period_end: dates.requested_period_end } },
      { request_payload: { ...dates, requested_period_start: '2026-12-02' } },
      { request_payload: { ...dates, requested_period_end: '2026-12-30' } },
      { request_payload: { requested_period_start: '2026-12-01T00:00:00Z', requested_period_end: '2026-12-31T00:00:00Z' } },
      { request_payload: { requested_period_start: '2026-12-02T00:00:00Z' } }]) {
      expect(show({ ...request, ...patch })).not.toMatch(chosen)
    }
    expect(state.rpc).toEqual([])
    expect(state.mailed).toEqual([])
  })
  it('visar hela kedjan, värden med källa och originalfilen för den som bara läser, utan knappar', () => {
    const html = render(false)
    for (const word of ['Begärt', 'Nekat', 'Mejlat', 'Svar', 'Granska värden', 'Klart', 'Nätägaren nekade', 'Ediel', 'Mejl', 'svar.csv', '/file?bolag=bolag', 'Lösta ärenden (1)', 'skillnad']) expect(html).toContain(word)
    expect(html).not.toContain('<button'); expect(html).not.toContain('<form'); expect(html).not.toContain('<script>')
  })
  it('visar knapparna för handläggaren men inte brytaren för utskick', () => {
    const html = render(true)
    for (const word of ['Godkänn värdena', 'Avvisa värdena', 'Begär via mejl', 'Be om det som saknas', 'Högsta värdet är 99 kWh', 'Markera som löst', 'Öppna igen']) expect(html).toContain(word)
    expect(html).not.toContain('Slå på mejl'); expect(render(true, true)).toContain('Slå på mejl till nätägaren')
  })
  it('använder inga tekniska koder och har länkmålet för ärendet', () => {
    expect(render(true, true)).not.toMatch(/\b(E73|E66|APERAK|UTILTS|CONTRL|PRODAT|tenant|granska_varden)\b/i)
    expect(render(false)).toContain(`id="arende-${CASE}"`)
  })
})

describe('servern', () => {
  const actions = [
    () => decideMeteringCaseAction(idle, form({ case_id: CASE, decision: 'los', note: 'Klart nu' })),
    () => approveMeteringProposalAction(idle, form({ case_id: CASE, proposal_id: 'f', rows_hash: 'hash', checked: 'yes' })),
    () => requestMeteringByMailAction(idle, form({ case_id: CASE })),
    () => setMeteringMailSendingAction(idle, form({ enabled: 'on' })),
  ]
  it('nekar den som bara får läsa, även om formuläret skickas direkt', async () => {
    for (const action of actions) expect(await action()).toEqual({ status: 'error', message: 'Du kan läsa ärendet men inte ändra det.' })
    expect([state.rpc, state.mailed]).toEqual([[], []])
  })
  it('kräver bara rätten till mätvärden, och stoppar fel bolag och skyddad kund', async () => {
    state.can = true
    expect(await decideMeteringCaseAction(idle, form({ case_id: CASE, decision: 'los', note: 'Klart', expected_company_id: 'annat' }))).toMatchObject({ status: 'error' })
    state.shield = 'denied'
    expect(await actions[0]()).toEqual({ status: 'error', message: 'Skyddad kund.' })
    expect([state.needed, state.rpc]).toEqual([['metering.write'], []])
  })
  it('släpper in handläggaren med personens och bolagets egna uppgifter', async () => {
    state.can = true
    for (const action of actions) expect(await action()).toMatchObject({ status: 'success' })
    expect(state.rpc.map(call => call.name)).toEqual(['gridex_metering_mail_decide_v1', 'gridex_approve_metering_mail_proposal_v1', 'gridex_metering_mail_set_sending_v1'])
    for (const call of state.rpc) expect(call.args).toMatchObject({ p_company_id: 'bolag', p_actor_user_id: 'person' })
    expect(state.mailed).toEqual([{ companyId: 'bolag', customerId: 'kund', actorUserId: 'person', caseId: CASE }])
  })
  it('hittar inte ett ärende som hör till en annan kund, och kräver kryss före godkännande', async () => {
    state.can = true
    expect(await approveMeteringProposalAction(idle, form({ case_id: CASE, proposal_id: 'f', rows_hash: 'hash' }))).toMatchObject({ status: 'error', message: 'Kontrollera värdena och kryssa i rutan.' })
    state.row = { id: CASE, customer_id: 'annan' }
    expect(await actions[0]()).toMatchObject({ status: 'error', message: 'Ärendet hittades inte.' })
    expect(state.rpc).toEqual([])
  })
})
