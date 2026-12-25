// r4456: 19.11, NY.53, NY.58, NY.68. Endast lokala försök utan leverantör.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ from: vi.fn(), transport: vi.fn(), message: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.transport }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ fingerprint: 'route' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: vi.fn() }))

import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { outboxErrorText } from '@/lib/ediel/outbox/errorText'
import { isReviewDenialReason } from '@/lib/ediel/outbox/reviewDenial'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'

// Behåll sidans riktiga statusvisning. Läs enbart den egna spärrade raden.
import { renderToStaticMarkup } from 'react-dom/server'
import OutboxPage from '@/app/admin/ediel/outbox/page'
const page = vi.hoisted(() => ({ workload: vi.fn(), scope: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: id(100) }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: page.scope }))
vi.mock('@/lib/ediel/outbox/batchJournal', () => ({ listEdielOutboxBatches: async () => [] }))
vi.mock('@/lib/ediel/operations/automationDashboard', () => ({
  OUTBOX_READY_STATUSES: ['prepared', 'queued'], OUTBOX_PROBLEM_STATUSES: ['blocked', 'failed'],
  getEdielAutomationDashboard: async () => ({ outboxItems: [], warnings: [] }),
  getEdielOutboxWorkload: page.workload,
}))
vi.mock('@/app/admin/ediel/outbox/actions', () => ({ sendSingleEdielOutboxItemAction: vi.fn() }))
vi.mock('@/lib/ediel/outbox/readDeliveryUncertain', () => ({
  DELIVERY_UNCERTAIN_OUTBOX_SECTION: 'review', isEdielOutboxArchiveHeld: () => false, readEdielOutboxReconciliation: async () => null,
}))
vi.mock('@/lib/ediel/sla/withdrawalWatch', () => ({ readPossiblyDelivered: async () => new Set() }))
vi.mock('@/app/admin/ediel/outbox/queue-form', () => ({ default: () => null }))

const id = (n: number) => `19000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const db = new PGlite()
beforeAll(async () => {
  await db.exec([
    'create role service_role bypassrls;',
    tableDdl('public.ediel_outbox'), tableDdl('public.ediel_send_locks'),
    tableDdl('public.ediel_manual_review_items'), ...tableIndexes('public.ediel_manual_review_items'),
    'grant select,insert,update on all tables in schema public to service_role;',
  ].join('\n'))
  io.from.mockImplementation(pgliteServiceClient(() => db).from)
}, 30000)
afterAll(() => db.close())
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

const generic = 'insufficient_privilege'
const actor = 'ediel_transport_actor_not_authorized'
const dispatch = 'outbound_dispatch_actor_unavailable'
const privateText = 'PRIVATE@example.invalid'

it.each([
  [1, actor, actor, 'behörighet'],
  [2, dispatch, dispatch, 'behörighet'],
  [3, actor + ': ' + privateText, generic, 'behörighet'],
  [4, 'unknown_valid_identifier', generic, 'behörighet'],
  [5, '__proto__', generic, 'behörighet'],
  [6, 'ediel_transport_technical_contrl_basis_mismatch', 'ediel_transport_technical_contrl_basis_mismatch', 'CONTRL'],
] as const)('sparar endast styrkt namn, försök %i', async (n, message, errorName, explanation) => {
  const companyId = id(1 + n % 3), outboxItemId = id(n + 10), messageId = id(n + 20), sendAttemptId = id(n + 30)
  const logs = (['error', 'warn', 'info', 'log'] as const).map(method => vi.spyOn(console, method).mockImplementation(() => { }))
  await db.query(`insert into ediel_outbox
    (id,company_id,ediel_message_id,status,environment,locked_by,locked_at,lock_key,current_send_attempt_id)
    values ($1,$2,$3,'sending','production','worker',now(),$3::uuid::text,$4)`, [outboxItemId, companyId, messageId, sendAttemptId])
  io.message.mockResolvedValue({
    id: messageId, company_id: companyId, environment: 'production', direction: 'outbound',
    message_family: 'PRODAT', message_code: n === 2 ? 'Z08' : 'Z03', status: 'queued'
  })
  const error = n === 2 ? new Error(message) : { message }
  io.transport.mockRejectedValue(Object.assign(error, { code: '42501', details: privateText, hint: privateText }))
  const result = await sendOutboxItem({ actorUserId: id(100), outboxItemId, alreadyClaimed: true, workerId: 'worker', sendAttemptId })
  expect(io.transport).toHaveBeenCalledOnce()
  expect(result.status).toBe('blocked')
  if (result.status !== 'blocked') throw Error('Spärrat meddelande förväntades')
  const rows = (await db.query<{ description: string; payload: unknown }>(`select * from ediel_manual_review_items
    where company_id=$1 and ediel_message_id=$2 and issue_type='ediel_outbox_reconciliation'`, [companyId, messageId])).rows
  const outbox = (await db.query('select status,last_error,locked_by from ediel_outbox where id=$1', [outboxItemId])).rows
  expect(outbox).toEqual([{ status: 'blocked', last_error: result.error, locked_by: null }])
  expect(JSON.stringify([result, rows, outbox, logs.map(log => log.mock.calls)])).not.toContain(privateText)
  expect(rows).toHaveLength(1)
  expect(rows[0].payload).toEqual({
    sourceId: 'ediel-outbox:' + outboxItemId, inboundEmailMessageId: null,
    priority: 'urgent', errorCode: '42501', errorName
  })
  expect(rows[0].description).toContain(explanation)
  expect(isReviewDenialReason(rows[0].description)).toBe(true)
  expect(isReviewDenialReason(rows[0].description + privateText)).toBe(false)
  expect(isReviewDenialReason(privateText + rows[0].description)).toBe(false)
  expect(isReviewDenialReason(null)).toBe(false)
  expect(rows[0].description).toContain('transportjournalen')
  expect(rows[0].description).not.toMatch(/unknown_valid_identifier|__proto__|ediel_transport_|outbound_dispatch_/)
  expect(result.error).toContain(explanation)
  expect(outboxErrorText(result.error)).toBe(rows[0].description)
  expect(outboxErrorText(result.error + privateText)).toBeNull()
  expect(result.error).toContain('42501')
  page.scope.mockResolvedValue({ companyId })
  page.workload.mockImplementation(async (selected: string) => {
    expect(selected).toBe(companyId)
    const { rows } = await db.query('select * from ediel_outbox where company_id=$1 and id=$2', [selected, outboxItemId])
    const empty = { rows: [], count: 0 }
    return { production: { ready: empty, problems: { rows, count: rows.length } }, test: { ready: empty, problems: empty } }
  })
  const html = renderToStaticMarkup(await OutboxPage())
  expect(html).toContain(rows[0].description)
  expect(html).not.toContain(privateText)
  expect(html).not.toContain(errorName)
  // Upprätthåll tidigare idempotens. Äldre ärendets underlag får inte skrivas över.
  await createInboundMailTask({
    companyId, title: 'Ny utredning', taskType: 'ediel_outbox_reconciliation',
    metadata: { edielMessageId: messageId, errorCode: '42501', errorName: generic }
  })
  expect((await db.query('select * from ediel_manual_review_items where ediel_message_id=$1', [messageId])).rows).toEqual(rows)
})

it('filtrerar okända namn även i uppgiftsfabriken och lämnar andra ärenden orörda', async () => {
  for (const taskType of ['ediel_outbox_reconciliation', 'ediel_negative_aperak']) {
    await createInboundMailTask({
      companyId: id(1), title: 'Granska', taskType,
      metadata: { edielMessageId: id(77), errorCode: '42501', errorName: privateText }
    })
  }
  const { rows } = await db.query<{ issue_type: string; payload: Record<string, unknown> }>(
    'select issue_type,payload from ediel_manual_review_items where ediel_message_id=$1 order by issue_type', [id(77)])
  expect(rows).toHaveLength(2)
  expect(rows[0].payload).not.toHaveProperty('errorName')
  expect(rows[0].payload).not.toHaveProperty('errorCode')
  expect(rows[1].payload).toMatchObject({ errorName: generic, errorCode: '42501' })
  expect(JSON.stringify(rows)).not.toContain(privateText)
})
