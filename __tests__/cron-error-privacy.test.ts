import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST as inbound } from '@/app/api/internal/inbound-mail/cron/route'
import { POST as manualIn } from '@/app/api/internal/manual-inbound/cron/route'
import { POST as manualOut } from '@/app/api/internal/manual-email/outbox/process/route'
import { POST as outbox } from '@/app/api/internal/email/outbox/process/route'
import { POST as reconciliation } from '@/app/api/cron/reconciliation/daily/route'
import { POST as settlement } from '@/app/api/cron/pricing/spot-settlement/route'
import { POST as provisioning } from '@/app/api/internal/tenant-provisioning/cron/route'
import { POST as drift } from '@/app/api/cron/ediel/drift-alarms/route'
import { POST as deadlines } from '@/app/api/cron/ediel/ack-deadlines/route'
import { POST as monthly } from '@/app/api/cron/billing/monthly/route'
import { POST as retry } from '@/app/api/cron/billing/invoice-export-retry/route'
import { POST as storage } from '@/app/api/cron/maintenance/test-customer-wipe-storage/route'
import { POST as ediel } from '@/app/api/ediel/outbox/process/route'
import { POST as dispatch } from '@/app/api/internal/webhooks/dispatch/route'
import { GET as grid } from '@/app/api/internal/platform/grid-areas/import/cron/route'
import { runOptionalStep } from '@/lib/customer-operations/optionalCronStep'

const job = vi.hoisted(() => ({
  automation: vi.fn(), monthly: vi.fn(), retry: vi.fn(), ediel: vi.fn(), fanout: vi.fn(),
  watch: vi.fn(), withdrawals: vi.fn(), release: vi.fn(), end: vi.fn(), share: vi.fn(),
  actor: vi.fn(), mailbox: vi.fn(), read: vi.fn(), send: vi.fn(), batch: vi.fn(), prepare: vi.fn(),
  save: vi.fn(), ready: vi.fn(), lock: vi.fn(), provision: vi.fn(), approve: vi.fn(),
}))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: job.actor }))
vi.mock('@/lib/inbound-mail/e66Steps', () => ({ e66RequestRetryEnabled: () => false }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller', () => ({ runInboundEdielMailEngine: job.mailbox }))
vi.mock('@/lib/inbound-mail/manualMailboxPoller', () => ({ runManualInboundMailEngine: job.read }))
vi.mock('@/lib/email/manualEmailOutbox', () => ({ processManualEmailOutbox: job.send }))
vi.mock('@/lib/email/emailOutbox', () => ({ processTenantEmailOutbox: job.batch }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: job.prepare }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: job.save }) } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: job.ready }))
vi.mock('@/lib/ops/reconciliation', () => ({ runProductionConsistencyChecks: vi.fn() }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: job.automation }))
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({
  normalizeSpotAutoImportMonth: () => '2027-01', normalizeSpotAutoImportAreas: () => ['SE3'],
  ensureSpotPricesForBillingMonth: async () => ({}),
}))
vi.mock('@/lib/pricing/spot/settlementLocker', () => ({ lockSpotSettlementMonth: job.lock }))
vi.mock('@/lib/ediel/productionReadiness', () => ({ getCompanyProductionReadiness: vi.fn() }))
vi.mock('@/lib/ediel/verifiedGridOwnerRoutes', () => ({ syncVerifiedGridOwnerRoutes: async () => ({ failed: 0 }) }))
vi.mock('@/lib/ediel/productionAttestation', () => ({ retryPendingProductionApprovals: job.approve }))
vi.mock('@/lib/tenant/provisioningWorker', () => ({ processCompanyProvisioningJobs: job.provision }))

vi.mock('@/lib/billing/monthlyAutomation', () => ({ runMonthlyBillingAutomation: job.monthly }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ processDueApprovedInvoiceRetries: job.retry }))
vi.mock('@/lib/billing/providerEventProcessor', () => ({
  processPendingInvoiceProviderEvents: async () => null, retryReviewableInvoiceProviderEvents: async () => null,
}))
vi.mock('@/lib/gdpr/testCustomerWipeStorageJob', () => ({ runTestCustomerWipeStorageJob: vi.fn() }))
vi.mock('@/lib/energy/svkGeometryImport', () => ({}))
vi.mock('@/lib/energy/websiteResolutionCache', () => ({ purgeExpiredEnergyLookupCache: vi.fn() }))
vi.mock('@/lib/ediel/outbox/batchReadResponse', () => ({ readEdielOutboxRunResponse: vi.fn() }))
vi.mock('@/lib/ediel/outbox/drainEdielOutbox', () => ({
  drainEdielOutbox: job.ediel, EDIEL_OUTBOX_SCHEDULED_BUDGET_MS: 1000, edielOutboxLanes: () => 1,
}))
vi.mock('@/lib/customer-portal/externalApi', () => ({ customerPortalJson: Response.json.bind(Response) }))
vi.mock('@/lib/integrations/webhooks', () => ({ dispatchDueWebhookDeliveries: vi.fn() }))
vi.mock('@/lib/events/domainEvents', () => ({ processDomainEventWebhookFanout: job.fanout }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({
  validateAutomationUserConfig: async () => ({ ok: true, userId: 'actor' }),
}))
vi.mock('@/lib/ediel/sla/checkAckDeadlines', () => ({ checkAckDeadlines: async () => ({ readFailures: [] }) }))
vi.mock('@/lib/ediel/sla/actorTestWatch', () => ({ sweepActorTestWatch: job.watch }))
vi.mock('@/lib/ediel/sla/withdrawalWatch', () => ({ advanceWithdrawalWatches: job.withdrawals }))
vi.mock('@/lib/ediel/lastResort/areaRetry', () => ({ sweepHeldAreaReplies: async () => ({ failed: 0 }) }))
vi.mock('@/lib/analytics/cron', () => ({ isAnalyticsCronAuthorized: () => false }))
vi.mock('@/lib/ediel/ops/driftAlarms', () => ({ runEdielDriftAlarms: async () => ({ unavailable: {}, alarms: [] }) }))
vi.mock('@/lib/ediel/retention/operationalLogRetention', () => ({ purgeEdielOperationalLogs: async () => ({}) }))
vi.mock('@/lib/ediel/services/heldDgiE66Sweep', () => ({
  sweepHeldDgiE66: async () => ({ runs: [] }), raiseHeldDgiE66SweepAlarms: vi.fn(),
}))
vi.mock('@/lib/ediel/services/heldSharingE66Sweep', () => ({
  sweepHeldSharingE66: async () => ({ companyIssues: [], reprocessed: [] }),
}))
vi.mock('@/lib/ediel/services/releaseDecidedE66', () => ({ releaseDecidedE66: job.release }))
vi.mock('@/lib/ediel/energySharing/sModeEndWatch', () => ({ runDefaultSModeEndWatch: job.end }))
vi.mock('@/lib/ediel/energySharing/serviceRequest', () => ({ runDefaultEnergySharingStartDay: job.share }))

const markers = { customerName: randomUUID(), personNumber: randomUUID(), email: randomUUID(), apiKey: randomUUID() }
const message = Object.values(markers).join(' ')
const failure = { code: '23514', message, details: markers }

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', markers.apiKey)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  job.actor.mockResolvedValue('actor')
  job.prepare.mockResolvedValue({ deferred: 0 })
  job.save.mockResolvedValue({ error: null })
  job.provision.mockResolvedValue({ failed: 0 })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function request(query = '', method = 'POST') {
  return new NextRequest('http://localhost/?environment=test' + query, {
    method, headers: { authorization: 'Bearer ' + markers.apiKey },
  })
}

function checkLog(count: number, codes: number) {
  const calls = [...vi.mocked(console.error).mock.calls, ...vi.mocked(console.warn).mock.calls]
  expect(calls.length).toBe(count)
  const log = JSON.stringify(calls, (_, value) => value instanceof Error ? value.message : value)
  expect(Object.entries(markers).filter(([, value]) => log.includes(value)).map(([key]) => key)).toEqual([])
  expect(calls.filter(([, fields]) => fields?.code === '23514' || fields?.errorCode === '23514').length).toBe(codes)
}

it.each<[string, (request: NextRequest) => Promise<Response>, typeof job.actor, number, string]>([
  ['månadsfakturering', monthly, job.monthly, 500, ''],
  ['fakturaexport', retry, job.retry, 500, ''],
  ['filrensning', storage, job.automation, 500, ''],
  ['nätområden', grid, job.automation, 500, ''],
  ['Ediels systemaktör', ediel, job.actor, 503, ''],
  ['utgående Ediel', ediel, job.ediel, 500, ''],
  ['webbavisering', dispatch, job.fanout, 500, ''],
  ['systemaktör', inbound, job.actor, 503, ''],
  ['inkommande Ediel', inbound, job.mailbox, 500, '&mailbox_id=' + markers.email],
  ['inkommande manuellt', manualIn, job.read, 500, ''],
  ['utgående manuellt', manualOut, job.send, 500, ''],
  ['utgående mejl', outbox, job.batch, 500, ''],
  ['avstämning', reconciliation, job.ready, 500, '&company_id=' + markers.personNumber],
  ['spotavräkning', settlement, job.lock, 500, ''],
  ['bolagsstart', provisioning, job.provision, 500, ''],
  ['godkännande', provisioning, job.approve, 503, ''],
])('loggar enbart avgränsade uppgifter vid fel i %s', async (_label, route, operation, status, query) => {
  operation.mockRejectedValueOnce(failure)
  const response = await route(request(query, route === grid ? 'GET' : 'POST'))
  expect(response.status).toBe(status)
  checkLog(1, 1)
})

it('räknar leverantörsfel utan att skriva ut innehållet', async () => {
  job.read.mockResolvedValueOnce({ errors: [message], ingested: 0 })
  job.send.mockResolvedValueOnce({ errors: [message, message], failed: 2 })
  expect((await manualIn(request())).status).toBe(503)
  expect((await manualOut(request())).status).toBe(200)
  checkLog(2, 0)
  expect(vi.mocked(console.error).mock.calls.map(([, fields]) => fields.count)).toEqual([1, 2])
})

it('skyddar feltext även när en förberedelse, nästa parti och körningsloggen misslyckas', async () => {
  job.prepare.mockRejectedValueOnce({ ...failure, code: markers.apiKey })
  job.batch.mockResolvedValueOnce({ sent: 25, errors: [] }).mockRejectedValueOnce(failure)
  job.save.mockResolvedValueOnce({ error: failure })
  expect((await outbox(request('&company_id=' + markers.customerName))).status).toBe(200)
  checkLog(3, 2)
  expect(vi.mocked(console.warn).mock.calls.length).toBe(1)
})

it('utelämnar feltext från driftlarm och bevakning av svarsfrister', async () => {
  for (const step of [job.watch, job.withdrawals, job.release, job.end, job.share]) {
    step.mockRejectedValueOnce(Object.assign(new Error(message), { code: failure.code }))
  }
  expect((await deadlines(request())).status).toBe(503)
  await drift(request())
  checkLog(5, 5)
})

it('utelämnar feltext när ett valfritt steg saknar databastabell', async () => {
  const skipped = await runOptionalStep('optional', async () => { throw { ...failure, code: '42P01' } }, {})
  expect(skipped.skippedReason).toBe('schema_not_deployed')
  checkLog(1, 0)
  expect(vi.mocked(console.warn).mock.calls[0][1].code).toBe('42P01')
})
