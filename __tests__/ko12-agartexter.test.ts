import { readFeedback, safeMessage } from '@/app/admin/operations/lagkrav/feedback'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import AnswerForm from '@/app/admin/operations/tasks/AnswerForm'
import AnswerAlarmNote from '@/app/admin/operations/tasks/AnswerAlarmNote'
import { OwnerDecisionNotice } from '@/components/admin/go-live/OwnerDecisionNotice'
import { mailReplyMessage, replyStatusText } from '@/lib/inbound-mail/mailReply'
import { saveEstimateSettingsAction, saveAnnualConsumptionAction } from '@/app/admin/billing/settings/estimate-actions'

const ports = vi.hoisted(() => ({ active: vi.fn(), guard: vi.fn(), write: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: ports.guard }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'bolag' }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: ports.active }))
vi.mock('@/lib/billing/estimateOverview', () => ({ saveEstimateSettings: ports.write, saveAnnualConsumption: ports.write }))
vi.mock('@/app/admin/operations/tasks/answerActions', () => ({}))
vi.mock('next/cache', () => ({}))

beforeEach(() => {
  vi.resetAllMocks()
  ports.guard.mockResolvedValue({ userId: 'ägare' })
})

it.each([
  ['inställningar', saveEstimateSettingsAction],
  ['årsförbrukning', saveAnnualConsumptionAction],
] as const)('visar nästa steg utan interna uppgifter vid fel i %s', async (_name, save) => {
  const form = new FormData()
  form.set('expected_company_id', 'bolag')
  ports.active.mockRejectedValue(new Error('internal_failure SELECT 42501'))
  const result = await save({ status: 'idle' }, form)
  expect(result).toMatchObject({ status: 'error', message: expect.stringContaining('Kontrollera bolagets status') })
  expect(result.message).not.toMatch(/internal_failure|SELECT|42501/)
  ports.guard.mockRejectedValue(new Error('Forbidden'))
  expect((await save({ status: 'idle' }, form)).message).toContain('Be en behörig')
  expect(ports.write).not.toHaveBeenCalled()
})

it.each([
  ['reply_forbidden', 'Be bolagets ägare'],
  ['reply_message_missing', 'Kontrollera att du har valt rätt bolag'],
  ['reply_not_grid_owner', 'Öppna'],
  ['reply_case_closed', 'Öppna'],
  ['reply_test_company', 'Kontrollera'],
  ['reply_mailbox_missing', 'Be Gridex'],
  ['internal_error', 'Kontrollera'],
])('mejlsvaret ger ett råd vid %s', (code, guide) => {
  expect(mailReplyMessage(code)).toContain(guide)
  expect(mailReplyMessage(code)).not.toContain(code)
})

it('visar hur stoppade och oklara mejlsvar ska följas upp', () => {
  expect(replyStatusText('blocked_tenant_state')).toContain('Kontrollera')
  expect(replyStatusText('delivery_uncertain')).toContain('mottagaren')
  expect(replyStatusText('failed')).toContain('Kontrollera')
})

it('nätägarsvaret ger ett nästa steg vid okänd mottagare och osäker leverans', () => {
  const now = '2026-12-01T10:00:00Z'
  const html = renderToStaticMarkup(createElement(AnswerForm, {
    view: {
      taskId: 'uppgift', companyId: 'bolag', companyName: 'Provbolag', messageId: 'meddelande', code: 'Z04',
      environment: 'production', receivedAt: now, dueAt: null, taskStatus: 'open', openLines: [1], contrlMissing: false,
      obstacle: null, mayAnswer: true, answerers: [], choices: [],
      answers: [{ id: 'svar', family: 'APERAK', status: 'delivery_uncertain', at: now, outcome: 'positive' }],
    },
    page: { lines: [], sender: { name: null, email: null, phone: null, edielId: null } }, isPlatformAdmin: false, now,
  }))
  expect(html).toContain('Kontrollera med nätägaren')
  expect(html).toContain('Kontakta Gridex')
  expect(html).not.toMatch(/Z04|APERAK|delivery_uncertain|Skicka svaret/)
})

it('visar vem som ska kontaktas när ingen får svara och hur ett osäkert mottagarval kontrolleras', () => {
  const note = renderToStaticMarkup(createElement(AnswerAlarmNote, {
    status: { taskId: 'uppgift', ownerMissing: true, mail: 'failed', mayAnswer: [] },
  }))
  expect(note).toContain('Kontakta Gridex')
  const feedback = renderToStaticMarkup(createElement(OwnerDecisionNotice, { code: 'svarslarm-oklart' }))
  expect(feedback).toContain('Kontrollera')
  expect(feedback).not.toContain('svarslarm-oklart')
})

it('visar nästa steg för fel bolag och saknad behörighet utan att släppa igenom fria feltexter', () => {
  const wrongCompany = safeMessage(new Error('Uppgiften kan inte ändras i det här bolaget.'), 'reserv')
  const denied = safeMessage(new Error('Forbidden'), 'reserv')
  expect(readFeedback('error', wrongCompany)).toContain('Kontrollera att du har valt rätt bolag')
  expect(readFeedback('error', denied)).toContain('Be en behörig')
  expect(readFeedback('error', 'Forbidden')).toBeUndefined()
  expect(safeMessage(new Error('intern kod'), 'reserv')).toBe('reserv')
})
