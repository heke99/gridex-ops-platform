// ediel-defect: steg 8 (operatörsvägar läser slutbeslutet: en färsk utvärdering per anrop)
// Operator paths ("Kör UTILTS engine" via the operational bridge, the held DGI-E66
// reprocess under its claim) evaluate the source once, freshly in their own
// invocation, and read that invocation's final decision instead of evaluating
// again. The final decision never leaves the invocation (owner decision M-06).
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { declaredUtiltsOriginalQuery, createUtiltsFinalValidationIo, qualifyUtiltsFixtureSource as registerFixtureSource, currentUtiltsActorQuery, declareFixtureE66Request, declaredFixtureE73Rpc, declaredFixtureE73RequestQuery, absentFixtureMeteringPermissionQuery, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { E66_SG11_TIMESTAMP_REVIEW } from '@/lib/ediel/utilts/e66ObservationTimestampDiagnostic'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'
import { receivedUtiltsOwnerFixture, resetUtiltsCanonicalOwnerIo } from './helpers/utiltsCanonicalOwnerIo'
import { segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'

const io = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), event: vi.fn(), ack: vi.fn(), rpc: vi.fn(), from: vi.fn(), meter: vi.fn(), bill: vi.fn(), complete: vi.fn(), findOutbound: vi.fn(), link: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async (...args: unknown[]) => { const message = await io.get(...args); if (!message) return message; if (args[0] !== message.id || message.execution_context_snapshot.receivedUtiltsContext.payloadHash !== hash(message.raw_payload)) throw Error('fixture_actual_immutable_source_scope_required'); return message }, updateEdielMessageStatus: io.update, createEdielMessageEvent: io.event, linkEdielMessage: io.link, listEdielTestRuns: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/flows/shared', () => ({ ensureActorUserId: (id: string) => id }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: io.meter }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ ingestBillingUnderlay: io.bill, findOpenOutboundBySource: io.findOutbound, syncGridOwnerDataRequestReceivedFromEdiel: io.complete }))
vi.mock('@/lib/ediel/ack/durableE66TechnicalRejection', () => ({ prepareDurableE66TechnicalRejection: vi.fn().mockResolvedValue(null), captureOwnedE66TechnicalSyntax: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/ediel/measurement/loggMatning', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/measurement/loggMatning')>()
  return { ...actual, recordRuntimeRuleLog: vi.fn(actual.recordRuntimeRuleLog) }
})
const held = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], assignment: null as Record<string, unknown> | null, lockOrder: [] as string[], locks: new Set<string>(),
  events: [] as Record<string, unknown>[], reads: [] as string[], companyOf: new Map<string, string>() }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: (companyId: string) => ({ from: (table: string) => {
  const filters: [string, unknown][] = []
  held.reads.push(`${companyId}:${table}`)
  if (table === 'ediel_test_runs') {
    const active: Record<string, string> = {}
    const runs = {
      select(columns: string, options: {count: string}) {
        if (columns !== 'company_id,environment,test_suite,status,test_case_code' || options.count !== 'exact')
          throw Error('fixture_operator_run_projection')
        return runs
      },
      eq(key: string, value: string) { active[key] = value; return runs },
      async in(key: string, statuses: string[]) {
        if (!companyId || active.environment !== 'test' || active.test_suite !== 'UTILTS'
          || key !== 'status' || statuses.join(',') !== 'draft,running') throw Error('fixture_operator_run_scope')
        return { data: [], count: 0, error: null }
      },
    }
    return runs
  }
  const source = table === 'ediel_service_assignments' ? [held.assignment] : table === 'ediel_message_events' ? held.events : held.rows
  const rows = () => source.filter(row => row && row.company_id === companyId && filters.every(([c, v]) => row[c] === v))
  const q: Record<string, unknown> = {}
  Object.assign(q, { select: (columns: string) =>
    table === 'ediel_messages' && columns === 'immutable_payload_hash'
      ? declaredUtiltsOriginalQuery(companyId).select(columns) : q, contains: () => q, or: () => q, order: () => q,
    eq: (column: string, value: unknown) => { if (['id', 'environment', 'ediel_message_id'].includes(column)) filters.push([column, value]); return q },
    limit: async () => ({ data: structuredClone(rows()), error: null }),
    maybeSingle: async () => ({ data: structuredClone(rows()[0] ?? null), error: null }) })
  return q
} }) }))
vi.mock('@/lib/automation/locks', () => {
  class AutomationAlreadyRunningError extends Error {}
  return { AutomationAlreadyRunningError,
    acquireAutomationLock: async ({ lockKey }: { lockKey: string }) => { if (held.locks.has(lockKey)) throw new AutomationAlreadyRunningError(lockKey); held.locks.add(lockKey); held.lockOrder.push(`acquire:${lockKey}`); return { lockKey, lockToken: 't' } },
    releaseAutomationLock: async ({ lockKey }: { lockKey: string }) => { held.locks.delete(lockKey); held.lockOrder.push(`release:${lockKey}`) } }
})
vi.mock('@/lib/ediel/matching', async importOriginal => ({
  findE66GridOwnerDataRequest: (await importOriginal<typeof import('@/lib/ediel/matching')>()).findE66GridOwnerDataRequest,
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point-a'),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point-a'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer-a', siteId: 'site-a', gridOwnerId: 'owner-a' }),
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'request-a', request_scope: 'billing_underlay', response_payload: {}, customer_id: 'customer-a', metering_point_id: 'point-a' }),
}))

import { processEdielOperationalMessage } from '@/lib/ediel/operationalBridge'
import { processInboundUtiltsMessageByCanonicalPolicy } from '@/lib/ediel/flows/utiltsInboundPolicyProcessor'
import { readUtiltsFinalDecision, withUtiltsFinalDecision } from '@/lib/ediel/flows/utiltsFinalDecisionResult'
import { isDeferredInitialUtiltsDecision, type CanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { matchMeteringPointIdByIdentifier } from '@/lib/ediel/matching'
import { DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE, noteHeldDgiE66StillPendingFromFinalDecision, reprocessHeldDgiE66AfterAssignmentDecision } from '@/lib/ediel/services/heldDgiE66Reprocess'
import { resetUtiltsRuntimeInvocationCounts, utiltsRuntimeInvocationCount } from '@/lib/ediel/utiltsEngine'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const LEASE = '33333333-3333-4333-8333-333333333333'
let sourceOrdinal = 0
let claimed: string | null = null
let sentE73Override: ((args: Record<string, unknown>) => unknown) | null = null
const COMPANY = '11111111-1111-4111-8111-111111111111'
const pendingSources = new Map<string, EdielMessageRow>()
/** The native periodic DGI reason read: the assignment for this E66 awaits approval (M-06). */
function periodicReply(args: Record<string, unknown>) {
  const row = pendingSources.get(String(args.p_message_id))
  if (!row || args.p_company_id !== row.company_id) return { data: null, error: { message: 'unavailable' } }
  return { data: { version: 1, companyId: row.company_id, environment: row.environment, sourceMessageId: row.id, sourcePayloadHash: hash(row.raw_payload!),
    status: 'held', expectedReasons: [], holdReason: 'ediel_periodic_reason_assignment_pending_approval' }, error: null }
}

beforeEach(() => {
  vi.clearAllMocks(); resetUtiltsCanonicalOwnerIo(); resetUtiltsRuntimeInvocationCounts(); claimed = null; sentE73Override = null
  held.rows = []; held.assignment = null; held.lockOrder = []; held.locks.clear(); held.events = []; held.reads = []; held.companyOf.clear()
  vi.mocked(matchMeteringPointIdByIdentifier).mockReset().mockResolvedValue('point-a')
  io.findOutbound.mockResolvedValue(null); io.complete.mockResolvedValue(null)
  io.update.mockResolvedValue(null); io.link.mockResolvedValue(null)
  // Events are stored newest first in the message's own company, as the table is.
  io.event.mockImplementation(async (event: { edielMessageId: string; eventType: string; payload?: unknown }) => {
    held.events.unshift({ company_id: held.companyOf.get(event.edielMessageId) ?? COMPANY, ediel_message_id: event.edielMessageId, event_type: event.eventType, payload: event.payload ?? {} })
    return null
  })
  io.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'meter-value' } }); io.bill.mockResolvedValue({ id: 'underlay' })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: `ack-${ackFamily}` }))
  const finalValidationIo = createUtiltsFinalValidationIo()
  io.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
    if (name === 'gridex_read_sent_e73_period_v1' && sentE73Override) return Promise.resolve(sentE73Override(args))
    if (name === 'gridex_read_periodic_dgi_e66_reason_v1') return Promise.resolve(periodicReply(args))
    const canonical = finalValidationIo(name, args)
    if (canonical) return canonical
    const e73 = declaredFixtureE73Rpc(name, args)
    if (e73) return e73
    if (name === 'gridex_claim_e66_qualification_v1') {
      return Promise.resolve({ data: claimed ? { kind: 'claimed', phase: 'qualification', sourceId: claimed, leaseToken: LEASE } : { kind: 'idle' }, error: null })
    }
    if (name === 'gridex_commit_e66_qualification_v1' && (args.p_transactions as { operation?: string }).operation === 'hold_sg11_format_review') {
      return Promise.resolve({ data: { kind: 'sg11_format_review', sourceId: args.p_source, replayed: false, diagnostic: { reason: E66_SG11_TIMESTAMP_REVIEW } }, error: null })
    }
    if (name === 'gridex_persist_utilts_consumption_v1' && (args.p_transactions as { operation?: string }).operation === 'hold_sg11_format_review') {
      return Promise.resolve({ data: { kind: 'sg11_format_review', sourceId: args.p_source_message_id, replayed: false, diagnostic: { reason: E66_SG11_TIMESTAMP_REVIEW } }, error: null })
    }
    if (name === 'gridex_persist_utilts_consumption_v1') {
      const input = { companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: args.p_source_message_id, messageCode: args.p_message_code, rawPayload: args.p_raw_payload, transactions: args.p_transactions, contracts: (args.p_transactions as { consumptionContract: unknown }[]).map(t => t.consumptionContract) } as UtiltsBoundPersistenceInput
      const response = { data: bindingRpcRows(input, undefined), error: null }
      return Object.assign(Promise.resolve(response), { abortSignal: () => Promise.resolve(response) })
    }
    if (name === 'gridex_commit_e66_qualification_v1' || name === 'gridex_commit_e66_matched_qualification_v1') {
      const [transaction] = args.p_transactions as { transactionId: string }[]
      return Promise.resolve({ data: { kind: 'qualified', transactionId: transaction.transactionId, seriesId: '55555555-5555-4555-8555-555555555555',
        contractHash: 'a'.repeat(64), replayed: false }, error: null })
    }
    if (name === 'gridex_sync_current_e66_request_v1') return Promise.resolve({ data: { status: 'received', outboundRequestId: null }, error: null })
    if (name === 'gridex_finalize_utilts_transaction_ack_v1') {
      return Promise.resolve({ data: { status: 'finalized', responseMessageId: args.p_response_message_id }, error: null, status: 200 })
    }
    return Promise.resolve({ data: null, error: { message: 'unavailable' } })
  })
  io.from.mockImplementation((table: string) => {
    const actor = currentUtiltsActorQuery(table); if (actor) return actor
    const request = declaredFixtureE73RequestQuery(table); if (request) return request
    const permission = absentFixtureMeteringPermissionQuery(table); if (permission) return permission
    const q = { select: () => q, eq: () => q, is: () => q, in: () => q, lte: () => q, limit: () => q, update: () => q,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === 'ediel_ack_transaction_results' ? [{ id: 'ack-row' }] : [], count: 0, error: null }).then(resolve) }
    return q
  })
})
afterEach(() => { vi.unstubAllEnvs() })

/** Synthetic TEST original declared before the modeled database insert. */
function declaredTestSource(message: EdielMessageRow, receivedReference?: string, sentRole: 'DDQ' | 'DGI' = 'DDQ'): EdielMessageRow {
  if (message.raw_payload) {
    const unbs = tokenizeEdifact(message.raw_payload).segments.filter(t => t.tag === 'UNB')
    if (unbs.length === 1) { const raw = segmentUntrimmedRaw(unbs[0]); if (raw.endsWith('++1')) message.raw_payload = message.raw_payload.replace(raw, raw + '++1') }
  }
  declareFixtureE66Request(message, sentRole === 'DGI' ? {request_scope:'meter_values'} : undefined, receivedReference, sentRole)
  Object.assign(message, receivedUtiltsOwnerFixture(message))
  message.id = '22222222-2222-4222-8222-' + String(++sourceOrdinal).padStart(12, '0')
  const captured = message.execution_context_snapshot as { receivedUtiltsContext: { sourceMessageId: string } }
  captured.receivedUtiltsContext.sourceMessageId = message.id
  registerFixtureSource(message)
  return message
}

function e66(): EdielMessageRow {
  const message = energyHandoffMessage('2026-10-01')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  return declaredTestSource(message)
}

const ASSIGNMENT = '66666666-6666-4666-8666-666666666666'
/** A persisted row held for assignment approval, covered by the active assignment. */
function heldRow(message: EdielMessageRow) {
  held.assignment = { id: ASSIGNMENT, company_id: message.company_id, environment: message.environment, status: 'active',
    object_ids: ['735999260731000007'], data_start: '2026-01-01T00:00:00Z', data_end: null }
  held.rows = [{ id: message.id, company_id: message.company_id, environment: message.environment, created_at: '2026-10-01T00:00:00Z',
    parsed_payload: { utiltsRuntimeFacts: { transactions: [{ meterPointId: '735999260731000007', deliveryPeriodStart: '2026-07-01T00:00:00Z', deliveryPeriodEnd: '2026-08-01T00:00:00Z' }] } },
    validation_report: { utiltsRuntime: { validation: { issues: [{ code: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE }] } } } }]
}
const ackSequence = () => io.ack.mock.calls.map(([call]) => `${call.ackFamily}:${call.outcome}`)
const stillPendingNotes = (id: string) => held.events.filter(row => row.ediel_message_id === id && row.event_type === 'manual_note'
  && (row.payload as { source?: unknown }).source === 'final_decision')
/** A real DGI E66 (23-DGI-E66-T, NAD+DGI, E23) whose native assignment awaits approval. */
function dgiPendingE66(): EdielMessageRow {
  const message = energyHandoffMessage('2026-10-01')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.application_reference = '23-DGI-E66-T'
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replaceAll('23-DDQ-E66-T', '23-DGI-E66-T').replaceAll('23-DDQ-E66-S', '23-DGI-E66-S')
    .replace('NAD+DDQ', 'NAD+DGI').replace('STS+7++E88::260', 'STS+7++E23::260'))
  const declared = declaredTestSource(message, undefined, 'DGI')
  pendingSources.set(declared.id, declared)
  return declared
}
const reprocess = () => reprocessHeldDgiE66AfterAssignmentDecision({ companyId: COMPANY, actorUserId: UTILTS_FIXTURE_ACTOR, assignmentId: ASSIGNMENT, decision: 'approved' })

describe('steg 8 PR-F: operator paths read the final decision of their one evaluation', () => {
  it.each(['other role', 'period only', 'other legal supplier'])(
    'holds E66 before any request effect on E73 with %s', async scenario => {
      const incoming = energyHandoffMessage('2026-10-01')
      incoming.sender_ediel_id = '91100'
      incoming.receiver_ediel_id = '21660'
      const message = declaredTestSource(incoming, undefined, scenario === 'other role' ? 'DGI' : 'DDQ')
      if (scenario !== 'other role') {
        sentE73Override = async args => {
          const result = await declaredFixtureE73Rpc('gridex_read_sent_e73_period_v1', args)
          const data = result?.data
          if (!data || Array.isArray(data)) throw Error('expected sent E73 period')
          const { replyBinding, ...period } = data
          return { error: null, data: scenario === 'period only' ? period
            : { ...period, replyBinding: { ...replyBinding, legalSender: '12345' } } }
        }
      }
      io.get.mockResolvedValue(message)
      const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
      expect(result).toMatchObject({ internalReviewRequired: true, matchedDataRequest: null,
        ingestedMeterValueIds: [], billingUnderlayId: null, ackIds: [] })
      expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: message.id,
        payload: expect.objectContaining({ code: 'e66_request_correlation_review', reason: 'unverified_period' }) }))
      expect(io.meter).not.toHaveBeenCalled()
      expect(io.bill).not.toHaveBeenCalled()
      expect(io.ack).not.toHaveBeenCalled()
      expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_sync_current_e66_request_v1')
      expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_persist_utilts_consumption_v1')
      expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    })
  it('the operational bridge (Kör UTILTS engine) evaluates once and returns the recorded final decision', async () => {
    const message = e66(); io.get.mockResolvedValue(message)
    const result = await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(result).toEqual({ messageId: message.id, kind: 'inbound_utilts', processed: true, summary: expect.any(String) })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    const final = readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id })!
    expect(final.policy).toMatchObject({ family: 'UTILTS', code: 'E66', direction: 'inbound' })
    expect(final.utiltsTransactionValidation?.transactions[0]).toMatchObject({ transactionId: 'GRIDEX2607E66001', disposition: 'accepted' })
    expect(final.decisionTrace.some(line => line.startsWith('Final faktisk UTILTS-ägare konsumerad'))).toBe(true)
    expect(isDeferredInitialUtiltsDecision(final)).toBe(false)
  })

  it('the final decision never leaves the invocation: no copy, JSON or later call carries it (M-06)', async () => {
    const message = e66(); io.get.mockResolvedValue(message)
    const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id })).not.toBeNull()
    expect(readUtiltsFinalDecision({ ...result }, { companyId: COMPANY, messageId: message.id })).toBeNull()
    expect(readUtiltsFinalDecision(JSON.parse(JSON.stringify(result)), { companyId: COMPANY, messageId: message.id })).toBeNull()
    expect(JSON.stringify(result)).not.toContain('Final faktisk UTILTS-ägare')
    const again = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(2)
    expect(readUtiltsFinalDecision(again, { companyId: COMPANY, messageId: message.id })).not.toBe(readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id }))
  })

  it('an SG11 hold result carries the final decision of its one reviewed evaluation', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const base = energyHandoffMessage('2026-10-01'); base.sender_ediel_id = '91100'; base.receiver_ediel_id = '21660'
    base.raw_payload = recountEdifactUnt(base.raw_payload!.replace("QTY+136:500'", "QTY+136:500'\nQTY+135:3'\nDTM+597:202607010000:203'"))
    const message = declaredTestSource(base); io.get.mockResolvedValue(message)
    const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(result).toMatchObject({ internalReviewRequired: true, ackIds: [] })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    expect(readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id })?.issues.some(issue => issue.code === E66_SG11_TIMESTAMP_REVIEW)).toBe(true)
    expect(matchMeteringPointIdByIdentifier).not.toHaveBeenCalled()
  })

  it('the held DGI-E66 reprocess evaluates once, freshly, while it holds the claim', async () => {
    const message = e66(); io.get.mockImplementation(async () => { held.lockOrder.push(`evaluated:${utiltsRuntimeInvocationCount(message.id)}`); return message })
    heldRow(message)
    expect(await reprocess()).toMatchObject({ status: 'done', reprocessed: [message.id], failed: [] })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    const key = `ediel:held-dgi-e66:${COMPANY}:${message.id}`
    expect(held.lockOrder[0]).toBe(`acquire:${key}`)
    expect(held.lockOrder.at(-1)).toBe(`release:${key}`)
    expect(held.lockOrder.filter(entry => entry.startsWith('evaluated:')).every(entry => entry === 'evaluated:0')).toBe(true)
  })

  it('each held reprocess invocation re-evaluates under its own claim; nothing is reused (M-06)', async () => {
    const message = e66(); io.get.mockResolvedValue(message); heldRow(message)
    await reprocess(); await reprocess()
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(2)
  })

  it('a real pending-approval DGI-E66 run through the flow keeps the M-06 code in its final decision', async () => {
    const message = dgiPendingE66(); io.get.mockResolvedValue(message)
    const result = await processEdielOperationalMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    const final = readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id })!
    // E66 actual metering values allow an individual customer link, so the
    // UTILTS_INDIVIDUAL_LINK_FORBIDDEN early return is not taken and the runtime
    // issue codes are copied into the final decision.
    expect(final.issues.some(issue => issue.code === 'UTILTS_INDIVIDUAL_LINK_FORBIDDEN')).toBe(false)
    expect(final.issues.find(issue => issue.code === DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE)).toMatchObject({ severity: 'warning', source: 'runUtiltsRuntimeForMessage' })
    expect(final.utiltsTransactionValidation?.transactions.every(item => item.disposition !== 'accepted')).toBe(true)
    expect(ackSequence()).not.toContain('APERAK:positive')
    expect(ackSequence().some(entry => entry.startsWith('UTILTS_ERR'))).toBe(false)
    expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
  })

  it('two consecutive held reprocesses of a still-pending E66 write exactly one note', async () => {
    const message = dgiPendingE66(); io.get.mockResolvedValue(message); heldRow(message)
    expect(await reprocess()).toMatchObject({ status: 'done', reprocessed: [message.id] })
    expect(await reprocess()).toMatchObject({ status: 'done', reprocessed: [message.id] })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(2)
    expect(stillPendingNotes(message.id)).toHaveLength(1)
    expect(stillPendingNotes(message.id)[0]).toMatchObject({ company_id: COMPANY, payload: { phase: 'dgi_e66_assignment_decision_reprocess_still_pending',
      source: 'final_decision', issue: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE } })
  })

  it('a status change since the last note makes a later still-pending note new again', async () => {
    const message = dgiPendingE66(); io.get.mockResolvedValue(message); heldRow(message)
    await reprocess()
    held.events.unshift({ company_id: COMPANY, ediel_message_id: message.id, event_type: 'utilts_err_sent', payload: {} })
    await reprocess()
    expect(stillPendingNotes(message.id)).toHaveLength(2)
  })

  it('a settled E66 (no pending code in its final decision) writes no note', async () => {
    const message = e66(); io.get.mockResolvedValue(message); heldRow(message)
    await reprocess()
    expect(stillPendingNotes(message.id)).toEqual([])
    expect(held.reads.filter(read => read.endsWith(':ediel_message_events'))).toEqual([])
  })

  it('company B\'s message and final decision never produce a note or an event read under company A', async () => {
    const B = '99999999-9999-4999-8999-999999999999'
    const message = dgiPendingE66(); io.get.mockResolvedValue(message)
    const result = await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: message.id })).not.toBeNull()
    // The same decision presented as company B's (or under another message id) is not readable.
    expect(readUtiltsFinalDecision(result, { companyId: B, messageId: message.id })).toBeNull()
    expect(readUtiltsFinalDecision(result, { companyId: COMPANY, messageId: '22222222-2222-4222-8222-999999999999' })).toBeNull()
    held.reads = []
    const note = (companyId: string, edielMessageId: string) => noteHeldDgiE66StillPendingFromFinalDecision({ companyId, actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId, result, phase: 'p' })
    expect(await note(B, message.id)).toBe(false)
    expect(held.reads).toEqual([])
    expect(stillPendingNotes(message.id)).toEqual([])
    // Company B's earlier note for its own message never suppresses company A's note.
    held.events.unshift({ company_id: B, ediel_message_id: message.id, event_type: 'manual_note', payload: { source: 'final_decision', issue: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE } })
    expect(await note(COMPANY, message.id)).toBe(true)
    expect(held.reads).toEqual([`${COMPANY}:ediel_message_events`])
    expect(stillPendingNotes(message.id).filter(row => row.company_id === COMPANY)).toHaveLength(1)
  })

  it('only the attached decision of this exact result is read: copies, JSON and other decisions write nothing', async () => {
    const pending = { issues: [{ code: DGI_ASSIGNMENT_PENDING_APPROVAL_ISSUE }] } as unknown as CanonicalRuntimeDecision
    const settled = { issues: [{ code: 'OTHER' }] } as unknown as CanonicalRuntimeDecision
    const scope = { companyId: COMPANY, messageId: 'm' }
    const note = (result: unknown) => noteHeldDgiE66StillPendingFromFinalDecision({ companyId: COMPANY, actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: 'm', result, phase: 'p' })
    const result = withUtiltsFinalDecision({ processed: true }, pending, scope)
    for (const other of [{ ...result }, JSON.parse(JSON.stringify(result)), withUtiltsFinalDecision({}, settled, scope), undefined, null]) expect(await note(other)).toBe(false)
    expect(io.event).not.toHaveBeenCalled()
    expect(await note(result)).toBe(true)
    expect(await note(result)).toBe(false)
    expect(io.event).toHaveBeenCalledTimes(1)
  })
})
