// r4456: NY.68, R5.18
// Cronen, direktsändningen, larmtexterna, formuläret som avslutar ett ärende och avsändarsubadressen på en ny rutt.
// Databasens regler provas mot verklig SQL i r4456-actor-test-watch-sql.test.ts. Inget sänds.
import { NextRequest } from 'next/server'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const io = vi.hoisted(() => ({
  rpc: vi.fn(), send: vi.fn(), get: vi.fn(), from: vi.fn(), automation: vi.fn(), acks: vi.fn(), withdrawals: vi.fn(),
  companyAccess: vi.fn(), scope: { companyId: null as string | null }, task: null as { company_id: string } | null, filters: [] as unknown[][],
  actor: vi.fn(), profile: null as Record<string, unknown> | null, saved: [] as Record<string, unknown>[],
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: '00000000-0000-4000-8000-000000000010' } } }) },
  from: (table: string) => {
    const query = {
      select: () => query, eq: (...filter: unknown[]) => { io.filters.push([table, ...filter]); return query },
      maybeSingle: async () => ({ data: table === 'communication_routes' ? { id: 'r', company_id: '00000000-0000-4000-8000-000000000001' } : io.task, error: null }),
      insert: (row: Record<string, unknown>) => { io.saved.push(row); return query }, single: async () => ({ data: { id: 'p' }, error: null }),
    }
    return query
  },
}) }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-000000000010' }), requireCompanyScopedActionAccess: io.companyAccess, requirePlatformAdminActionAccess: async () => ({}),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => io.scope }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => '00000000-0000-4000-8000-000000000001', assertUserCanOperateCompany: async () => undefined }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/cis/db', () => ({ saveCommunicationRoute: vi.fn() }))
vi.mock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: vi.fn() }))
vi.mock('@/lib/ediel/core/actorRegistry', async (original) => ({ ...await original<object>(), resolveCanonicalActorContext: io.actor }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({ validateAutomationUserConfig: io.automation }))
vi.mock('@/lib/ediel/sla/checkAckDeadlines', () => ({ checkAckDeadlines: io.acks }))
vi.mock('@/lib/ediel/sla/withdrawalWatch', () => ({ advanceWithdrawalWatches: io.withdrawals }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get, createEdielMessageEvent: async () => null, updateEdielMessageStatus: async () => null, getEdielRouteProfileByCommunicationRouteId: async () => io.profile }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.send }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielSendActionAccess: async () => undefined }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ ok: true, blocker: null, fingerprint: 'f', checks: [] }) }))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({ readFreshEdielSendValidationSources: async () => ({}) }))
vi.mock('@/lib/ediel/recovery/reportingContext', () => ({ loadRecoveryReportingValidationContext: async () => null }))
vi.mock('@/lib/ediel/testing/tgtReportingPermissionContext', () => ({ loadTgtReportingValidationContext: async () => null }))
vi.mock('@/lib/ediel/production/dateEventContext', () => ({ loadProdatDateEventValidationContext: async () => null }))
vi.mock('@/lib/ediel/services/reporting', () => ({ loadServiceReportingValidationContext: async () => null }))
vi.mock('@/lib/ediel/testing/negativeFixtureAuthority', () => ({ resolveSourceQualifiedNegativeFixtureForMessage: async () => null, sourceQualifiedNegativeFixtureAllowsPreflight: () => false }))
vi.mock('@/lib/ediel/core/messageBuilder', async (original) => ({ ...await original<object>(), preflightEdielMessageRow: () => ({ blocking: false, issues: [] }) }))
vi.mock('@/lib/ediel/core/productionGuards', async (original) => ({ ...await original<object>(), evaluateEdielProductionSendLock: () => ({ allowed: true, blocked: false }) }))
vi.mock('@/lib/ediel/productionReadiness', () => ({ assertCompanyCanSendProductionEdiel: async () => undefined }))
vi.mock('@/lib/ediel/productionShadow', () => ({ isProductionShadowMessage: () => false, markProductionShadowPrepared: vi.fn() }))
vi.mock('@/lib/ediel/sendContextConsistency', () => ({ assertEdielSendContextConsistency: async () => ({}) }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))

import { saveEdielRouteProfileAction } from '@/app/admin/ediel/routes/actions'
import ActorTestCase from '@/app/admin/operations/tasks/ActorTestCase'
import { closeActorTestCaseAction } from '@/app/admin/operations/tasks/actorTestActions'
vi.mock('@/lib/ediel/lastResort/areaRetry', () => ({sweepHeldAreaReplies:async()=>({checked:0,closed:0,failed:0})}))
import { GET } from '@/app/api/cron/ediel/ack-deadlines/route'
import { renderAlarmMail } from '@/lib/ediel/operations/alarmMail'
import { sendQueuedEdielMessage } from '@/lib/ediel/orchestrator'
import { ACTOR_TEST_CASE_MESSAGES, ACTOR_TEST_TASK_TYPE } from '@/lib/ediel/sla/actorTestWatch'
import { terminationNoticeStatusRefusal } from '@/lib/operations/terminationNoticeStatus'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'

const COMPANY = id(1), ACTOR = id(10), TASK = id(20), MESSAGE = id(30)
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const rpcCalls = (name: string) => io.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args)

beforeEach(() => {
  vi.resetAllMocks(); vi.unstubAllEnvs()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  Object.assign(io, { scope: { companyId: null }, task: { company_id: COMPANY }, filters: [], saved: [], profile: null })
  io.automation.mockResolvedValue({ ok: true, userId: ACTOR })
  io.acks.mockResolvedValue({ readFailures: [], historyFailures: [], unboundTimers: 0 })
  io.withdrawals.mockResolvedValue({ checked: 0, notified: 0, failed: 0 })
})

describe('cronen', () => {
  const cron = () => { vi.stubEnv('CRON_SECRET', 'secret'); vi.stubEnv('EDIEL_CRON_SECRET', ''); return GET(new NextRequest('https://ops.test/api/cron/ediel/ack-deadlines', { headers: { authorization: 'Bearer secret' } })) }
  const swept = (failed: number) => io.rpc.mockResolvedValue({ data: { opened: 1, closed: 0, failed, error: failed ? 'x' : null }, error: null })

  it('sveper ärendena och svarar med utfallet', async () => {
    swept(0)
    const response = await cron()
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ ok: true, actorTests: { opened: 1, closed: 0, failed: 0 } })
  })
  it('sveper även när automationskontot är felinställt', async () => {
    swept(0); io.automation.mockResolvedValue({ ok: false, userId: null, issue: 'missing' })
    expect((await cron()).status).toBe(503); expect(rpcCalls('ediel_actor_test_watch_sweep_v1')).toHaveLength(1)
  })
  it.each([['en rad inte kunde prövas', () => swept(1)], ['svepet inte svarar', () => io.rpc.mockResolvedValue({ data: null, error: { message: 'nere' } })], ['svaret är tomt', () => io.rpc.mockResolvedValue({ data: null, error: null })]])(
    'larmar när %s, men svarsfristerna kontrolleras ändå', async (_name, arrange) => {
      arrange()
      expect((await cron()).status).toBe(503); expect(io.acks).toHaveBeenCalledOnce(); expect(io.withdrawals).toHaveBeenCalledOnce()
    })
  it('gör inget utan rätt nyckel', async () => {
    vi.stubEnv('CRON_SECRET', 'secret'); vi.stubEnv('EDIEL_CRON_SECRET', '')
    expect((await GET(new NextRequest('https://ops.test/x', { headers: { authorization: 'Bearer fel' } }))).status).toBe(401); expect(io.rpc).not.toHaveBeenCalled()
  })
})

describe('direktsändning som spärren nekar', () => {
  const refused = Object.assign(new Error('ediel_new_business_handler_required'), { code: 'GX168', hint: 'Aktörstestet är inte godkänt.' })
  const send = () => sendQueuedEdielMessage({ actorUserId: ACTOR, edielMessageId: MESSAGE } as Parameters<typeof sendQueuedEdielMessage>[0])
  beforeEach(() => {
    io.get.mockResolvedValue({ id: MESSAGE, company_id: COMPANY, environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'queued', raw_payload: 'x', communication_route_id: 'r' })
    io.rpc.mockImplementation(async (name: string) => ({ data: name === 'ediel_record_held_message_v1' ? 'opened' : null, error: null }))
  })

  it('ger ett ärende i meddelandets bolag, och felet går vidare', async () => {
    io.send.mockRejectedValue(refused)
    await expect(send()).rejects.toBe(refused)
    expect(rpcCalls('ediel_record_held_message_v1')).toEqual([{ p_company_id: COMPANY, p_message_id: MESSAGE, p_refusal: expect.stringMatching(/^ediel_new_business_handler_required: Aktörstestet är inte godkänt\./) }])
  })
  it('döljer inte nekandet när ärendet inte kunde skapas', async () => {
    io.send.mockRejectedValue(refused)
    io.rpc.mockImplementation(async (name: string) => ({ data: null, error: name === 'ediel_record_held_message_v1' ? { message: 'nere' } : null }))
    await expect(send()).rejects.toBe(refused)
  })
  it('skapar inget ärende för andra fel', async () => {
    const other = new Error('SMTP_TIMEOUT'); io.send.mockRejectedValue(other)
    await expect(send()).rejects.toBe(other); expect(rpcCalls('ediel_record_held_message_v1')).toEqual([])
  })
})

describe('larmtexterna', () => {
  it.each(['held_handler', 'held_waiting', 'released', 'not_handled_today', 'deadline_week', 'deadline_last_workday', 'deadline_passed', 'sender_rejected', 'retest_week', 'retest_passed'])('%s har en egen text och fristen i svensk tid', (state) => {
    const mail = renderAlarmMail([{ event_key: 'k', kind: `actor_test_${state}`, company_id: COMPANY, company_name: 'Bolag A', environment: 'production', occurred_at: '2027-07-01T10:00:00Z',
      due_at: '2027-07-31T21:59:59Z', link_path: '/admin/operations/tasks?q=ediel_actor_test_watch', outbox_company_id: COMPANY, recipient_email: 'drift@example.test' }])
    expect(mail.text).not.toContain('Ett larm behöver åtgärdas.'); expect(mail.text).toContain('Bolag A'); expect(mail.text).toContain('23:59')
  })
})

describe('handläggaren avslutar ett ärende', () => {
  const notified = { task_id: TASK, outcome: 'notified_in_writing', notified_on: '2027-01-15', note: 'Dnr 12' }
  const submit = (values: Record<string, string>) => closeActorTestCaseAction(form(values)).then(() => 'ingen omdirigering', (error: Error) => error.message)

  it('med bolaget från uppgiften, aldrig från formuläret', async () => {
    io.rpc.mockResolvedValue({ data: null, error: null })
    expect(await submit({ ...notified, company_id: id(2) })).toBe('REDIRECT /admin/operations/tasks?actorTest=saved')
    expect(io.companyAccess).toHaveBeenCalledWith(COMPANY, ['communication.write'])
    expect(rpcCalls('ediel_close_actor_test_case_v1')).toEqual([{ p_company_id: COMPANY, p_actor_user_id: ACTOR, p_task_id: TASK, p_outcome: { outcome: 'notified_in_writing', note: 'Dnr 12', notifiedOn: '2027-01-15' } }])
    expect(io.filters).toContainEqual(['customer_operation_tasks', 'task_type', ACTOR_TEST_TASK_TYPE])
  })
  it('bara i det valda bolaget', async () => {
    io.scope = { companyId: id(2) }; io.task = null
    expect(await submit(notified)).toContain('actor_test_case_not_open')
    expect(io.filters).toContainEqual(['customer_operation_tasks', 'company_id', id(2)]); expect(io.rpc).not.toHaveBeenCalled()
  })
  it('inte utan behörighet i uppgiftens bolag', async () => {
    io.companyAccess.mockRejectedValue(new Error('nekad'))
    expect(await submit(notified)).toBe('nekad'); expect(io.rpc).not.toHaveBeenCalled()
  })
  it('inte med ett okänt utfall eller en trasig uppgift', async () => {
    for (const change of [{ outcome: 'sänd ändå' }, { task_id: 'x' }]) expect(await submit({ ...notified, ...change })).toContain('actor_test_case_input_invalid')
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('visar databasens nej på svenska och kastar okända fel', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'actor_test_case_still_queued' } })
    expect(await submit(notified)).toContain('actorTest=actor_test_case_still_queued'); expect(ACTOR_TEST_CASE_MESSAGES.actor_test_case_still_queued).toContain('i kö')
    io.rpc.mockResolvedValue({ data: null, error: { message: 'nere' } }); expect(await submit(notified)).toBe('nere')
  })
  it('ett vanligt statusbyte får ett läsbart nej', () => {
    expect(terminationNoticeStatusRefusal({ message: 'actor_test_case_requires_outcome' })?.message).toContain('Registrera vad som gjordes')
    expect(terminationNoticeStatusRefusal({ message: 'annat' })).toBeNull()
  })

  const view = (kind: string, change: Partial<CustomerOperationTaskRow> = {}, canClose = true) => renderToStaticMarkup(React.createElement(ActorTestCase, { userId: ACTOR, canClose,
    task: { id: TASK, task_type: ACTOR_TEST_TASK_TYPE, status: 'open', assigned_to: null, metadata: { kind, edielMessageId: MESSAGE }, ...change } as CustomerOperationTaskRow }))
  it('sidan visar vem som bevakar och bara de utfall som passar ärendet', () => {
    expect(view('held_message')).toContain('Ingen ansvarig är registrerad.'); expect(view('held_message', { assigned_to: ACTOR })).toContain('Tilldelad dig.')
    expect(view('held_message')).toContain(`/admin/messages/${MESSAGE}`); expect(view('held_message')).toContain('value="notified_in_writing"')
    expect(view('sender_rejected')).toContain('value="handled"'); expect(view('sender_rejected')).not.toContain('notified_in_writing')
    expect(view('retest_deadline')).toContain('/admin/ediel/readiness'); expect(view('retest_deadline')).not.toContain('<form')
    expect(view('held_message', {}, false)).not.toContain('<form'); expect(view('held_message', { status: 'done' })).not.toContain('<form')
    expect(view('held_message', { task_type: 'annan' })).toBe('')
  })
})

describe('avsändarsubadress på en ny ruttprofil', () => {
  beforeEach(() => io.actor.mockImplementation(async (_env: string, _company: string, _role: string | null, family = 'PRODAT') => ({ senderEdielId: '11001', senderName: 'A', senderSubAddress: `SUB-${family}` })))
  const save = async (values: Record<string, string>) => { await saveEdielRouteProfileAction(form({ communicationRouteId: 'r', ...values })); return io.saved[0] }
  it('UTILTS får sin egen, inte den för PRODAT', async () => {
    expect(await save({ messageFamily: 'UTILTS' })).toMatchObject({ company_id: COMPANY, message_family: 'UTILTS', sender_sub_address: 'SUB-UTILTS' })
  })
  it('PRODAT är oförändrat, och en ifylld subadress vinner', async () => {
    expect(await save({ messageFamily: 'PRODAT' })).toMatchObject({ sender_sub_address: 'SUB-PRODAT' })
    io.saved = []; expect(await save({ messageFamily: 'UTILTS', senderSubAddress: 'EGEN' })).toMatchObject({ sender_sub_address: 'EGEN' })
  })
})
