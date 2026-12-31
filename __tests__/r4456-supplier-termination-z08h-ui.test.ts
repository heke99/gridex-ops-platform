// r4456: SV.07, NY.47, NY.13, T26, T17
// Godkännandet köar Z08H direkt, en försenad Z08H kräver en skriven orsak, formuläret frågar efter slaget av
// uppsägning, och en allmän städning av uppgifter får inte stänga uppsägningen. Databasens egna spärrar
// prövas i r4456-supplier-termination-same-day.test.ts. Inget sänds.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  session: vi.fn(), service: vi.fn(), mandate: vi.fn(), queue: vi.fn(), late: vi.fn(), correct: vi.fn(), event: vi.fn(),
  required: [] as unknown[], outbox: [] as Array<{ status: string }>, tasks: [] as Array<Record<string, unknown>>, updated: [] as string[],
}))
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), REVIEWER = id(2), ARTIFACT = id(3), MANDATE = id(4), HASH = 'a'.repeat(64)
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.service } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.session, auth: { getUser: async () => ({ data: { user: { id: '00000000-0000-4000-8000-000000000002' } }, error: null }) } }) }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: async (requirement: unknown) => { io.required.push(requirement); return { guard: { companyId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002' }, response: null } } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'staff-a' }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company-a' }), assertContractTenant: async () => undefined }))
vi.mock('@/lib/customer-contracts/db', () => ({ addCustomerContractEvent: io.event }))
vi.mock('@/lib/customer-contracts/terminationGridNotice', async original => ({ ...await original<typeof import('@/lib/customer-contracts/terminationGridNotice')>(), correctSupplierTerminationKind: io.correct }))
// Mandatet, vägvalet och köningen har egna prov; här prövas när de körs och med vad.
vi.mock('@/lib/ediel/production/supplyRescissionOperation', () => ({ readSupplyRescissionMandate: io.mandate, assertSupplyRescissionRoute: () => undefined, approveLateSupplyRescission: io.late }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: async () => ({ route: { id: 'route' }, routeRuntime: { route_profile_id: 'profile' }, senderEdielId: '11111', receiverEdielId: '22222' }) }))
vi.mock('@/lib/ediel/core/referenceGenerator', () => ({ generateEdielInterchangeReference: async () => 'I1' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: async () => ({ id: 'intent' }) }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: async () => ({ id: 'request' }) }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ from: (table: string) => { const query: Record<string, unknown> = {}; for (const name of ['select', 'eq', 'order', 'limit']) query[name] = () => query; query.returns = async () => ({ data: table === 'ediel_outbox' ? io.outbox : [], error: null }); return query } }) }))
vi.mock('@/lib/ediel/intent/supplyRescissionGateway', () => ({ renderAndQueueSupplyRescission: io.queue }))

import { POST as reviewRoute } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/review/route'
import { POST as queueRoute } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/queue/route'
import { disconnectionGapText, suggestedActionDay } from '@/app/admin/ediel/supply-rescission-sources/disconnection-form'
import { existingZ08hText, reviewFeedback } from '@/app/admin/ediel/supply-rescission-sources/workspace'
import { logContractEventAction, saveContractEventAction } from '@/components/admin/customers/contracts/actions'
import { EditContractForm } from '@/components/admin/customers/contracts/ContractForms'
import { supplierTerminationRequirements, terminationReviewDayText } from '@/components/admin/customers/contracts/SupplierTerminationKindFields'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import { registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { syncOperationTasksFromReadiness } from '@/lib/operations/db.part-2'
import { terminationNoticeStatusRefusal } from '@/lib/operations/terminationNoticeStatus'
import type { SwitchReadinessResult } from '@/lib/operations/types'

const params = { params: Promise.resolve({ artifactId: ARTIFACT }) }
const post = (body: unknown) => new NextRequest('http://localhost/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const decision = { sourceHash: HASH, scopeHash: HASH, decision: 'approve', reason: 'Syntetisk granskning', sourceClauseLocator: 'Stycke 1', sourceClauseQuote: 'Avtalet hävs' }
const authorized = { status: 'authorized', companyId: COMPANY, artifactId: ARTIFACT, mandateId: MANDATE, missing: [] }
const basis = { status: 'authorized', companyId: COMPANY, environment: 'test', mandateId: MANDATE, effectiveAt: '2027-01-20T23:00:00Z', legalReceiverId: '22222', customerId: id(5), siteId: id(6), pointId: id(7), lineItemReference: 'H1', documentReference: 'H1' }

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T17:00:00+01:00') })
  for (const mock of [io.session, io.service, io.mandate, io.queue, io.late, io.correct, io.event]) mock.mockReset()
  io.required.length = 0; io.outbox = []; io.tasks = []; io.updated = []
  io.mandate.mockResolvedValue(basis); io.queue.mockResolvedValue({ status: 'queued' }); io.late.mockResolvedValue(undefined); io.correct.mockResolvedValue(undefined); io.event.mockResolvedValue({ id: 'event' })
})

describe('Z08H köas när den andra personen godkänner', () => {
  it('ett godkännande köar Z08H direkt för samma bolag och person', async () => {
    io.session.mockResolvedValue({ data: authorized, error: null })
    const response = await reviewRoute(post(decision), params)
    expect(await response.json()).toMatchObject({ status: 'authorized', queue: { status: 'queued' } })
    expect(io.mandate).toHaveBeenCalledExactlyOnceWith({ companyId: COMPANY, actorUserId: REVIEWER, mandateId: MANDATE })
    expect(io.queue).toHaveBeenCalledTimes(1)
    expect(io.required).toEqual([{ allOf: ['communication.write', 'contracts.read', 'metering.write', 'ediel.supply_rescission.review'] }])
  })
  it.each(['held', 'rejected'])('ett svar som är %s köar ingenting', async status => {
    io.session.mockResolvedValue({ data: { ...authorized, status, missing: ['registered_rescission_other_termination'] }, error: null })
    expect(await (await reviewRoute(post(decision), params)).json()).not.toHaveProperty('queue')
    expect(io.queue).not.toHaveBeenCalled()
  })
  it('ett hinder för sändningen visas och godkännandet står kvar', async () => {
    io.session.mockResolvedValue({ data: authorized, error: null })
    io.mandate.mockResolvedValue({ status: 'held', missing: ['betalningsuppmaning_ej_styrkt'] })
    const result = await (await reviewRoute(post(decision), params)).json()
    expect(result).toMatchObject({ status: 'authorized', queue: { status: 'held', missing: ['betalningsuppmaning_ej_styrkt'] } })
    expect(reviewFeedback(result)).toContain('hävningen är inte anmäld')
    expect(io.queue).not.toHaveBeenCalled()
  })
  it('ett tekniskt fel i kön tar inte tillbaka godkännandet', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.session.mockResolvedValue({ data: authorized, error: null })
    io.queue.mockRejectedValue(Error('route'))
    const response = await reviewRoute(post(decision), params), result = await response.json()
    expect(response.status).toBe(200)
    expect(result).toMatchObject({ status: 'authorized', queue: { status: 'failed' } })
    expect(reviewFeedback(result)).toContain('kunde inte köas')
    expect(log).toHaveBeenCalledTimes(1)
  })
  it('efter hävningsdagen köas ingenting', async () => {
    vi.setSystemTime(new Date('2027-01-21T00:30:00+01:00'))
    io.session.mockResolvedValue({ data: authorized, error: null })
    expect(await (await reviewRoute(post(decision), params)).json()).toMatchObject({ queue: { status: 'held', missing: ['z08h_rescission_day_passed'] } })
    expect(io.queue).not.toHaveBeenCalled()
  })
})

describe('en Z08H som redan finns', () => {
  it.each([
    ['queued', 'sänds vid nästa försök'], ['prepared', 'sänds vid nästa försök'], ['sent', 'redan sänd'],
    ['failed', 'sänds inte av sig själv'], ['blocked', 'sänds inte av sig själv'], ['superseded', 'sänds inte av sig själv'], ['delivery_uncertain', 'osäkert'],
  ])('i läget %s visas rätt besked i båda vägarna', async (status, text) => {
    io.outbox = [{ status }]
    io.queue.mockResolvedValue({ status: 'existing', message: { id: id(9) } })
    io.session.mockResolvedValue({ data: { ...authorized, sourceHash: HASH, scopeHash: HASH, sendBlock: null }, error: null })
    const reviewed = await (await reviewRoute(post(decision), params)).json()
    expect(reviewFeedback(reviewed)).toContain(text)
    const queued = await (await queueRoute(post({}), params)).json()
    expect(existingZ08hText(queued.outboxStatus)).toContain(text)
    if (!['queued', 'prepared'].includes(status)) expect(existingZ08hText(status)).not.toContain('nästa försök')
    // Samma villkor som databasen: ett nytt original går bara när det gamla säkert inte har gått ut.
    if (['failed', 'blocked', 'superseded'].includes(status)) expect(existingZ08hText(status)).toContain('säkert inte har gått ut')
    if (status === 'delivery_uncertain') expect(existingZ08hText(status)).toContain('Bara om den säkert nekades')
  })
})

describe('försenad Z08H', () => {
  const artifact = (changes: Record<string, unknown>) => ({ data: { ...authorized, sourceHash: HASH, scopeHash: HASH, sendBlock: null, ...changes }, error: null })
  const late = artifact({ status: 'held', missing: ['z08h_late_send_requires_reason'], sendBlock: 'z08h_late_send_requires_reason' })
  it('utan orsak sänds den inte', async () => {
    io.session.mockResolvedValue(late)
    const response = await queueRoute(post({}), params)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ status: 'held', missing: ['z08h_late_send_requires_reason'] })
    expect(io.late).not.toHaveBeenCalled(); expect(io.queue).not.toHaveBeenCalled()
  })
  it('med orsak sparas den först, sedan köas Z08H', async () => {
    io.session.mockResolvedValueOnce(late).mockResolvedValueOnce(artifact({}))
    expect(await (await queueRoute(post({ lateReason: ' Granskaren var sjuk ' }), params)).json()).toEqual({ status: 'queued' })
    expect(io.late).toHaveBeenCalledExactlyOnceWith({ companyId: COMPANY, actorUserId: REVIEWER, artifactId: ARTIFACT, reason: 'Granskaren var sjuk' })
  })
  it('en person utan rätt att sända stoppas av databasen och inget köas', async () => {
    io.session.mockResolvedValue(late)
    io.late.mockRejectedValue({ code: '42501', message: 'late_supply_rescission_forbidden' })
    expect((await queueRoute(post({ lateReason: 'Orsak' }), params)).status).toBe(403)
    expect(io.queue).not.toHaveBeenCalled()
  })
  it('en orsak i tid ändrar ingenting, och en tom orsak eller ett okänt fält avvisas', async () => {
    io.session.mockResolvedValue(artifact({}))
    await queueRoute(post({ lateReason: 'Orsak' }), params)
    expect(io.late).not.toHaveBeenCalled()
    for (const body of [{ lateReason: ' ' }, { force: true }]) expect((await queueRoute(post(body), params)).status).toBe(400)
  })
  it('varje hinder har en svensk förklaring', () => {
    for (const code of ['registered_rescission_kind_missing', 'registered_rescission_other_termination', 'registered_rescission_assigned_supply', 'registered_rescission_disconnection_under_six_months', 'registered_rescission_disconnection_day_missing',
      'z08h_late_send_requires_reason', 'z08h_other_original_exists', 'national_z08h_effective_calendar_day_cutoff_passed', 'z08h_rescission_day_passed']) {
      expect(registeredBasisText([code])).toMatch(/\.$/)
      expect(registeredBasisText([code])).not.toContain('_')
    }
  })
})

describe('formuläret för bolagets uppsägning', () => {
  const form = (values: Record<string, string>) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ customer_id: 'customer-a', customer_contract_id: 'contract-a', event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-05T16:20', termination_ground: 'Faktura F-9', ...values })) data.set(key, value)
    return data
  }
  const rescission = { termination_kind: 'rescission', supply_end_on: '2027-01-20', disconnection_requested: 'no' }
  it('frågar efter slaget, hävningsdagen och begärd frånkoppling', () => {
    const contract = { id: 'contract-a', customer_id: 'customer-a', company_id: 'company-a', status: 'active', metadata: {}, price_snapshot: {}, contract_type: 'variable_monthly', energy_direction: 'consumption', green_fee_mode: 'none', vat_rate: 0.25 } as unknown as CustomerContractRow
    const html = renderToStaticMarkup(React.createElement(EditContractForm, { contract, customerId: 'customer-a', siteOptions: [], meteringPointOptions: [] }))
    for (const name of ['termination_kind', 'supply_end_on', 'disconnection_requested', 'disconnected_on', 'disconnection_source', 'termination_correction_reason']) expect(html).toContain(`name="${name}"`)
    expect(html).toContain('Ett produktionsavtal avslutas inte av hävningen')
  })
  it('en hävning skickas vidare med hävningsdag och svar om frånkoppling', async () => {
    await logContractEventAction(form(rescission))
    expect(io.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'company-a', happenedAt: '2027-01-05T15:20:00.000Z',
      metadata: { termination_ground: 'Faktura F-9', termination_kind: 'rescission', supply_end_on: '2027-01-20', disconnection_requested: false } }))
  })
  it.each([
    ['utan slag', { ...rescission, termination_kind: '' }, 'Välj om uppsägningen är en hävning'],
    ['utan hävningsdag', { ...rescission, supply_end_on: '' }, 'Ange hävningsdagen'],
    ['utan svar om frånkoppling', { ...rescission, disconnection_requested: '' }, 'Svara på om frånkoppling har begärts'],
    ['med ja utan dag', { ...rescission, disconnection_requested: 'yes', disconnection_source: 'Besked' }, 'Ange den bekräftade dagen'],
    ['med ja och dag utan källa', { ...rescission, disconnection_requested: 'yes', disconnected_on: '2026-01-10' }, 'varifrån uppgiften kommer'],
    ['med nej och en frånkopplingsdag', { ...rescission, disconnected_on: '2026-01-10' }, 'Svara på om frånkoppling har begärts'],
  ])('%s sparas ingenting', async (_name, values, message) => {
    await expect(logContractEventAction(form(values))).rejects.toThrow(message)
    expect(io.event).not.toHaveBeenCalled(); expect(io.correct).not.toHaveBeenCalled()
  })
  it('hindren visas i klartext', async () => {
    io.event.mockRejectedValue(Error('supplier_termination_failed:supplier_termination_blocked:NY13_anvisat_avtal,NY13_franskoppling_under_sex_manader'))
    await expect(logContractEventAction(form(rescission))).rejects.toThrow('Ett anvisat avtal får inte hävas. Det har gått mindre än sex månader')
  })
  it('säger vad som har hänt efter prövningen, med samma text som sidan för hävningsunderlag', async () => {
    const gaps = ['betalningsstatus_andrad_efter_provning', 'kundarende_efter_provning']
    for (const blocked of [...gaps.map(gap => [gap]), gaps]) {
      io.event.mockRejectedValue(Error(`supplier_termination_failed:supplier_termination_blocked:${blocked.join()}`))
      const message = disconnectionGapText(blocked)
      expect(message.match(/Gör en ny prövning\./g)).toHaveLength(blocked.length)
      expect(await saveContractEventAction(form(rescission))).toEqual({ status: 'invalid', message })
    }
  })
  it('en frånkopplingsdag sparas med sin källa', async () => {
    await expect(logContractEventAction(form({ ...rescission, disconnection_requested: 'yes', disconnected_on: '2026-01-10', disconnection_source: ' Nätföretagets besked ' }))).resolves.toBeUndefined()
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ disconnection_requested: true, disconnected_on: '2026-01-10', disconnection_source: 'Nätföretagets besked' }) }))
  })
  it('säger vilken dag prövningen ska gälla, i båda formulären och i kön', () => {
    expect(terminationReviewDayText('rescission', '2027-01-20')).toContain('åtgärdsdagen 2027-01-21, dygnet efter sista leveransdagen')
    expect(terminationReviewDayText('other', '')).toContain('gäller samma dag')
    expect(suggestedActionDay('rescission', '2027-01-20', '2027-01-05')).toMatchObject({ actionOn: '2027-01-21', text: expect.stringContaining('2027-01-21') })
    expect(suggestedActionDay('rescission', '', '2027-01-05')).toBeNull()
    expect(suggestedActionDay('other', '', '2027-01-05')?.actionOn).toBe('2027-01-05')
    expect(suggestedActionDay('disconnection', '2027-01-20', '2027-01-05')).toBeNull()
    for (const gap of ['C05_provning_saknas', 'C05_provning_avser_annan_atgardsdag', 'C05_provning_inaktuell'])
      expect(reviewFeedback({ status: 'authorized', queue: { status: 'held', missing: [gap] } }, '2027-01-20T23:00:00Z')).toContain('2027-01-21')
  })
  it.each([
    ['hävning', rescission, 'C05_provning_avser_annan_atgardsdag', 'Den ska gälla åtgärdsdagen 2027-01-21, dygnet efter sista leveransdagen'],
    ['hävning utan prövning', rescission, 'C05_provning_saknas', 'saknas för åtgärdsdagen 2027-01-21'],
    ['annan uppsägning', { termination_kind: 'other' }, 'C05_provning_avser_annan_atgardsdag', 'åtgärdsdagen 2027-01-05.'],
  ])('stoppet säger vad som saknas och för vilken dag: %s', async (_name, values, gap, text) => {
    io.event.mockRejectedValue(Error(`supplier_termination_failed:supplier_termination_blocked:${gap}`))
    await expect(logContractEventAction(form(values as Record<string, string>))).rejects.toThrow(text)
  })
  it('en rättelse kräver orsak och ändrar den registrerade uppsägningen i stället för att skapa en ny', async () => {
    await logContractEventAction(form({ termination_kind: 'other', termination_correction_reason: 'Fel val', terminated_at: '', termination_ground: '' }))
    expect(io.correct).toHaveBeenCalledExactlyOnceWith({ companyId: 'company-a', customerContractId: 'contract-a', customerId: 'customer-a', reason: 'Fel val', actorUserId: REVIEWER, kind: 'other', supplyEndOn: null, disconnectionRequested: null, disconnectedOn: null, disconnectionSource: null })
    expect(io.event).not.toHaveBeenCalled()
  })
  it('hävning kräver sista leveransdag och svar redan i formuläret, annan uppsägning gör det inte', () => {
    expect(supplierTerminationRequirements('rescission', '')).toEqual({ supplyEndOn: true, disconnectionRequested: true, disconnectionDay: false })
    expect(supplierTerminationRequirements('rescission', 'yes').disconnectionDay).toBe(true)
    for (const kind of ['', 'other']) expect(supplierTerminationRequirements(kind, 'yes')).toEqual({ supplyEndOn: false, disconnectionRequested: false, disconnectionDay: false })
  })
  it.each([
    ['supplier_termination_other_facts_recorded', 'Inget har ändrats. Rätta den med en orsak till rättelse.'],
    ['supplier_termination_other_kind_recorded', 'Inget har ändrats. Rätta den med en orsak till rättelse.'],
    ['supplier_termination_already_recorded', 'Slag och sista leveransdag ändras med en orsak till rättelse.'],
    ['supplier_termination_ground_or_note_recorded', 'Inget har ändrats.'],
  ])('ett nej från registreringen (%s) kommer tillbaka som text till formuläret', async (code, text) => {
    io.event.mockRejectedValue(Error(`supplier_termination_failed:${code}`))
    expect(await saveContractEventAction(form(rescission))).toEqual({ status: 'invalid', message: expect.stringContaining(text) })
  })
  it.each([
    ['supplier_termination_z08h_sent', 'nätföretaget har fått uppgiften'],
    ['supplier_termination_correction_forbidden', 'Du saknar behörighet att rätta uppsägningen'],
    ['supplier_termination_contract_not_in_company', 'Kundavtalet hittades inte för valt bolag'],
  ])('ett nej från rättelsen (%s) kommer tillbaka som text till formuläret', async (code, text) => {
    io.correct.mockRejectedValue(Error(`supplier_termination_failed:${code}`))
    expect(await saveContractEventAction(form({ ...rescission, terminated_at: '', termination_ground: '', termination_correction_reason: 'Fel dag' }))).toEqual({ status: 'invalid', message: expect.stringContaining(text) })
  })
  it('inget ifyllt försvinner tyst', async () => {
    expect(await saveContractEventAction(form({ ...rescission, termination_correction_reason: 'Fel dag' }))).toEqual({ status: 'invalid', message: expect.stringContaining('Lämna uppsägningstid, omständighet och notering tomma') })
    expect(await saveContractEventAction(form({ ...rescission, event_type: 'note' }))).toEqual({ status: 'invalid', message: expect.stringContaining('Inget har sparats') })
    expect(io.event).not.toHaveBeenCalled(); expect(io.correct).not.toHaveBeenCalled()
    expect(await saveContractEventAction(form(rescission))).toEqual({ status: 'saved' })
  })
  it('ett oväntat fel visas inte ordagrant', async () => {
    io.event.mockRejectedValue(Error('intern databastext'))
    await expect(saveContractEventAction(form({ event_type: 'note', note: 'x', terminated_at: '', termination_ground: '' }))).rejects.toThrow('intern databastext')
  })
})

describe('uppgiften stängs inte vid sidan av beviset', () => {
  it('kontrollen av leverantörsbyte stänger bara uppgifter den själv har skapat', async () => {
    io.tasks = [{ id: 'own', task_type: 'grid_owner_missing', metadata: { readinessCode: 'GRID_OWNER_MISSING' } }, { id: 'termination', task_type: 'grid_termination_notice', metadata: { termination_kind: 'rescission' } }]
    const supabase = { auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } }, error: null }) }, from: () => {
      let update = false
      const query: Record<string, unknown> = { update: () => { update = true; return query }, eq: (column: string, value: string) => { if (update && column === 'id') io.updated.push(value); return query } }
      for (const name of ['select', 'in']) query[name] = () => query
      query.then = (resolve: (value: unknown) => void) => resolve({ data: update ? null : io.tasks, error: null })
      return query
    } }
    await syncOperationTasksFromReadiness(supabase as never, { customerId: 'customer-a', siteId: 'site-a', issues: [] } as unknown as SwitchReadinessResult, 'company-a')
    expect(io.updated).toEqual(['own'])
  })
  it('ett vanligt statusbyte får en begriplig förklaring', () => {
    expect(terminationNoticeStatusRefusal({ message: 'termination_notice_requires_evidence' })?.message).toContain('Öppna sidan Lagkrav')
    expect(terminationNoticeStatusRefusal({ message: 'annat' })).toBeNull()
  })
})
