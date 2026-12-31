// ediel-defect: steg 8 (UTILTS-runtime-budget per inkommande E30/E66-anrop, mätt med räknare)
// Ratchet: the number of full UTILTS runtime evaluations one inbound E30/E66
// invocation performs. The counts may only go down; the target is one.
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { createUtiltsFinalValidationIo, qualifyUtiltsFixtureSource as registerFixtureSource, currentUtiltsActorQuery, declareFixtureE66Request, declaredFixtureE73Rpc, declaredFixtureE73RequestQuery, absentFixtureMeteringPermissionQuery, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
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
vi.mock('@/lib/ediel/matching', async importOriginal => ({
  findE66GridOwnerDataRequest: (await importOriginal<typeof import('@/lib/ediel/matching')>()).findE66GridOwnerDataRequest,
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point-a'),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point-a'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer-a', siteId: 'site-a', gridOwnerId: 'owner-a' }),
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'request-a', request_scope: 'billing_underlay', response_payload: {}, customer_id: 'customer-a', metering_point_id: 'point-a' }),
}))

import { processInboundUtiltsMessage } from '@/lib/ediel/flows/utiltsDataRequest.part-2'
import { captureOwnedE66TechnicalSyntax } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import { recordRuntimeRuleLog } from '@/lib/ediel/measurement/loggMatning'
import { processInboundUtiltsMessageByCanonicalPolicy } from '@/lib/ediel/flows/utiltsInboundPolicyProcessor'
import { resolveCanonicalRuntimeDecisionWithRegistry } from '@/lib/ediel/core/runtimeDecision'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { matchMeteringPointIdByIdentifier, matchSiteAndCustomerForMeteringPoint } from '@/lib/ediel/matching'
import { qualifyNextDurableE66 } from '@/lib/inbound-mail/qualifyDurableE66'
import { resetUtiltsRuntimeInvocationCounts, runUtiltsRuntimeForMessage, utiltsE66Sg11FormatReviewCandidate, utiltsE66Sg11FormatReviewRequired, utiltsGuideCandidateInvocationCount, utiltsRuntimeInvocationCount } from '@/lib/ediel/utiltsEngine'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const LEASE = '33333333-3333-4333-8333-333333333333'
let sourceOrdinal = 0
let claimed: string | null = null
let sentE73Override: ((args: Record<string, unknown>) => unknown) | null = null

beforeEach(() => {
  vi.clearAllMocks(); resetUtiltsCanonicalOwnerIo(); resetUtiltsRuntimeInvocationCounts(); claimed = null; sentE73Override = null
  vi.mocked(matchMeteringPointIdByIdentifier).mockReset().mockResolvedValue('point-a')
  io.findOutbound.mockResolvedValue(null); io.complete.mockResolvedValue(null)
  io.update.mockResolvedValue(null); io.event.mockResolvedValue(null); io.link.mockResolvedValue(null)
  io.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'meter-value' } }); io.bill.mockResolvedValue({ id: 'underlay' })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: `ack-${ackFamily}` }))
  const finalValidationIo = createUtiltsFinalValidationIo()
  io.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
    if (name === 'gridex_read_sent_e73_period_v1' && sentE73Override) return Promise.resolve(sentE73Override(args))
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
    if (name === 'gridex_read_e66_series_basis_v1') return Promise.resolve({ error: null, data: (args.p_series as { transactionId: string }[])
      .map(({ transactionId }) => ({ transactionId, foreignSender: false, outsideSupply: false })) })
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
function declaredTestSource(message: EdielMessageRow, receivedReference?: string): EdielMessageRow {
  if (message.raw_payload) {
    const unbs = tokenizeEdifact(message.raw_payload).segments.filter(t => t.tag === 'UNB')
    if (unbs.length === 1) { const raw = segmentUntrimmedRaw(unbs[0]); if (raw.endsWith('++1')) message.raw_payload = message.raw_payload.replace(raw, raw + '++1') }
  }
  declareFixtureE66Request(message, undefined, receivedReference)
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
function e30(): EdielMessageRow {
  const message = energyHandoffMessage('2026-10-15')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.message_code = 'E30'; message.application_reference = '23-MDR-E30-S'
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace('BGM+E66::260', 'BGM+E30::260').replace('23-DDQ-E66-T', '23-MDR-E30-S'))
  return declaredTestSource(message)
}
/** E66 with DTM+597 on a disallowed quantity type: SG11 format-review candidate. */
function sg11E66(): EdielMessageRow {
  const message = energyHandoffMessage('2026-10-01')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  message.raw_payload = recountEdifactUnt(message.raw_payload!.replace("QTY+136:500'", "QTY+136:500'\nQTY+135:3'\nDTM+597:202607010000:203'"))
  return declaredTestSource(message)
}

function unknownReferenceE66(): EdielMessageRow {
  const message = energyHandoffMessage('2026-10-01')
  message.sender_ediel_id = '91100'; message.receiver_ediel_id = '21660'
  return declaredTestSource(message, 'NO-MATCHING-E73')
}

const matchingRpcs = ['gridex_read_sent_e73_period_v1', 'gridex_match_e66_to_sent_e73_reference_v1']
/** The SG11 hold is decided on the unmatched source: no matching, E73 or permission read. */
function expectNoMatchingReads() {
  expect(matchMeteringPointIdByIdentifier).not.toHaveBeenCalled()
  expect(matchSiteAndCustomerForMeteringPoint).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.filter(([name]) => matchingRpcs.includes(name))).toEqual([])
  expect(io.from.mock.calls.filter(([table]) => /permission|grid_owner_data_requests/.test(table))).toEqual([])
}

async function viaDispatcher(message: EdielMessageRow) {
  io.get.mockResolvedValue(message)
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
  return utiltsRuntimeInvocationCount(message.id)
}
async function viaDurable(message: EdielMessageRow, state = 'qualified') {
  io.get.mockResolvedValue(message); claimed = message.id
  expect(await qualifyNextDurableE66({ actorUserId: UTILTS_FIXTURE_ACTOR, companyId: message.company_id!, environment: 'test', mailboxId: '44444444-4444-4444-8444-444444444444' }))
    .toEqual({ state, sourceId: message.id })
  return utiltsRuntimeInvocationCount(message.id)
}

// Steg 8 (PR-E): the inbound UTILTS pipeline defers the initial decision's
// evaluation, so one invocation evaluates once: the final pass on the matched
// message, or for an SG11-held source the reviewed pass on the unmatched source
// (was 2: initial decision plus final pass; 3 with the flag on before that).
const BUDGET = { sg11Off: 1, sg11On: 1, sg11HeldOn: 1 } as const

describe('steg 8: UTILTS runtime evaluations per inbound invocation (ratchet)', () => {
  it.each([
    ['E30 data request', e30, viaDispatcher],
    ['E66 data request', e66, viaDispatcher],
    ['durable E66 qualification', e66, viaDurable],
  ] as const)('%s with the SG11 review flag off', async (_label, build, run) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '0')
    const message = build()
    expect(await run(message)).toBe(BUDGET.sg11Off)
  })

  it.each([
    ['E30 data request', e30, viaDispatcher],
    ['E66 data request', e66, viaDispatcher],
    ['durable E66 qualification', e66, viaDurable],
  ] as const)('%s with the SG11 review flag on', async (_label, build, run) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    expect(await run(build())).toBe(BUDGET.sg11On)
  })

  it('an SG11-held durable E66 with the flag on', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const message = sg11E66()
    expect(await viaDurable(message, 'sg11_format_review')).toBe(BUDGET.sg11HeldOn)
    expect(io.rpc.mock.calls.some(([name, args]) => name === 'gridex_commit_e66_qualification_v1'
      && args.p_transactions.operation === 'hold_sg11_format_review')).toBe(true)
    expectNoMatchingReads()
  })

  it('counts guide-only candidate passes separately from full evaluations', () => {
    const message = e66()
    const policy = resolveCanonicalMessagePolicy(message)!
    resetUtiltsRuntimeInvocationCounts()
    runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy, guideOnly: true })
    expect(utiltsGuideCandidateInvocationCount(message.id)).toBe(1)
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(0)
    runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    expect(utiltsGuideCandidateInvocationCount(message.id)).toBe(1)
    resetUtiltsRuntimeInvocationCounts()
    expect(utiltsGuideCandidateInvocationCount(message.id)).toBe(0)
  })
})

// Static ratchet: production call sites of the full runtime in the inbound flow
// and core layers. Adding one needs an explicit budget decision here.
// flows: the data-request path's single evaluator (SG11 review of the unmatched
// source or the final evaluation of the matched message), plus the non-billing
// outcome processor's one evaluation. core: the non-deferred registry decision,
// its synchronous fallback and the guide-only candidate pass.
const PRODUCTION_CALL_SITES = { 'lib/ediel/flows': 2, 'lib/ediel/core': 3 } as const
function callSites(directory: string): number {
  let total = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) { total += callSites(path); continue }
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) continue
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    total += source.match(/\brunUtiltsRuntimeForMessage\(/g)?.length ?? 0
  }
  return total
}
it.each(Object.entries(PRODUCTION_CALL_SITES))('steg 8: %s has at most the budgeted runUtiltsRuntimeForMessage( call sites', (directory, budget) => {
  expect(callSites(resolve(directory))).toBe(budget)
})

// Pinned from the evaluation before the single-final-evaluation change.
const E30_ACKS = ['CONTRL:positive', 'APERAK:negative']
const E66_REGEL_MATNING = [expect.objectContaining({ ruleId: 'UTILTS-MOTT-206-SVENSK-OFFSET', falt: '206', varde: '+0200', transaktion: null })]
const DURABLE_SCOPE = { actorUserId: UTILTS_FIXTURE_ACTOR, environment: 'test', mailboxId: '44444444-4444-4444-8444-444444444444' } as const
const effectNames = new Set(['gridex_persist_utilts_consumption_v1', 'gridex_finalize_utilts_transaction_ack_v1', 'gridex_commit_e66_qualification_v1', 'gridex_commit_e66_matched_qualification_v1'])
function firstEffectOrder(): number {
  const rpcOrders = io.rpc.mock.calls.flatMap(([name], index) => effectNames.has(name) ? [io.rpc.mock.invocationCallOrder[index]] : [])
  return Math.min(...rpcOrders, ...io.ack.mock.invocationCallOrder, ...io.meter.mock.invocationCallOrder, ...io.bill.mock.invocationCallOrder)
}
const ackSequence = () => io.ack.mock.calls.map(([call]) => `${call.ackFamily}:${call.outcome}`)

describe('steg 8: one final UTILTS evaluation keeps holds, links, ACKs and rule logs', () => {
  it('an SG11 hold writes no source link and keeps its own review receipt', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const message = sg11E66(); io.get.mockResolvedValue(message)
    const outcome = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(outcome).toMatchObject({ matchedDataRequest: null, ackIds: [], internalReviewRequired: true })
    expect(io.link).not.toHaveBeenCalled()
    expect(io.rpc.mock.calls.filter(([name]) => name === 'gridex_persist_utilts_consumption_v1').map(([, args]) => args)).toEqual([{
      p_company_id: message.company_id, p_environment: message.environment, p_source_message_id: message.id,
      p_message_code: 'E66', p_raw_payload: message.raw_payload, p_actor_user_id: UTILTS_FIXTURE_ACTOR,
      p_transactions: { operation: 'hold_sg11_format_review' },
    }])
    expect(io.ack).not.toHaveBeenCalled(); expect(io.meter).not.toHaveBeenCalled(); expect(io.bill).not.toHaveBeenCalled()
    expect(recordRuntimeRuleLog).not.toHaveBeenCalled()
  })

  it.each([
    ['a corrupt sent E73 row', () => { sentE73Override = () => ({ data: { requestedFrom: 'corrupt', requestedUntil: null }, error: null }) }],
    ['a transient DB error in matching', () => { vi.mocked(matchMeteringPointIdByIdentifier).mockRejectedValueOnce(new Error('transient_db_error')) }],
  ] as const)('an SG11 source is held despite %s (decided before any matching read)', async (_label, fault) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    fault()
    const message = sg11E66(); io.get.mockResolvedValue(message)
    const outcome = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(outcome).toMatchObject({ matchedDataRequest: null, ackIds: [], internalReviewRequired: true })
    expect(io.link).not.toHaveBeenCalled(); expect(io.ack).not.toHaveBeenCalled()
    expect(io.rpc.mock.calls.some(([name, args]) => name === 'gridex_persist_utilts_consumption_v1'
      && args.p_transactions.operation === 'hold_sg11_format_review')).toBe(true)
    expectNoMatchingReads()
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(BUDGET.sg11HeldOn)
  })

  it.each([
    ['a corrupt sent E73 row', () => { sentE73Override = () => ({ data: { requestedFrom: 'corrupt', requestedUntil: null }, error: null }) }, 'ediel_sent_e73_period_invalid'],
    ['a transient DB error in matching', () => { vi.mocked(matchMeteringPointIdByIdentifier).mockRejectedValueOnce(new Error('transient_db_error')) }, 'transient_db_error'],
  ] as const)('the same fault is real: with the flag off %s fails the invocation', async (_label, fault, error) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '0')
    fault()
    const message = sg11E66(); io.get.mockResolvedValue(message)
    await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow(error)
  })

  it('the SG11 hold decision is identical for the matched and the unmatched source', async () => {
    const message = sg11E66()
    const canonicalPolicy = resolveCanonicalMessagePolicy(message)!
    const matched: EdielMessageRow = { ...message, customer_id: 'customer-a', site_id: 'site-a', metering_point_id: 'point-a', grid_owner_id: 'owner-a',
      grid_owner_data_request_id: 'request-a', business_match_status: 'matched',
      parsed_payload: { ...(message.parsed_payload ?? {}), utiltsTransactionMatches: [{ transactionReference: 'GRIDEX2607E66001',
        externalMeteringPointId: '735999260731000007', externalGridAreaId: 'TES', meteringPointId: 'point-a', customerId: 'customer-a',
        siteId: 'site-a', gridOwnerId: 'owner-a', matchStatus: 'matched' }] } }
    const unmatched: EdielMessageRow = { ...message, metering_point_id: null, grid_owner_id: null, customer_id: null, site_id: null, business_match_status: 'unmatched' }
    const held = (source: EdielMessageRow) => {
      const reviewed = runUtiltsRuntimeForMessage(source, { canonicalPolicy, holdSg11FormatReview: true })
      const plain = runUtiltsRuntimeForMessage(source, { canonicalPolicy })
      return { reviewed: reviewed.validation.issues.some(issue => issue.code === E66_SG11_TIMESTAMP_REVIEW),
        predicted: utiltsE66Sg11FormatReviewRequired(source, plain, canonicalPolicy) }
    }
    expect(held(unmatched)).toEqual({ reviewed: true, predicted: true })
    expect(held(matched)).toEqual(held(unmatched))
    expect(held(message)).toEqual(held(unmatched))
  })

  it('the durable SG11 hold receipt is unchanged and writes no source link', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const message = sg11E66(); io.get.mockResolvedValue(message); claimed = message.id
    const result = await qualifyNextDurableE66({ ...DURABLE_SCOPE, companyId: message.company_id! })
    expect(result).toEqual({ state: 'sg11_format_review', sourceId: message.id })
    const commits = io.rpc.mock.calls.filter(([name]) => name.startsWith('gridex_commit_') || name === 'gridex_persist_utilts_consumption_v1')
    expect(commits).toEqual([['gridex_commit_e66_qualification_v1', {
      p_company: message.company_id, p_environment: 'test', p_mailbox: DURABLE_SCOPE.mailboxId, p_actor: UTILTS_FIXTURE_ACTOR,
      p_source: message.id, p_lease: LEASE, p_transactions: { operation: 'hold_sg11_format_review' },
    }]])
    expect(captureOwnedE66TechnicalSyntax).toHaveBeenCalledTimes(1)
    expect(captureOwnedE66TechnicalSyntax).toHaveBeenCalledWith(expect.objectContaining({ id: message.id }), UTILTS_FIXTURE_ACTOR)
    expect(io.link).not.toHaveBeenCalled(); expect(io.ack).not.toHaveBeenCalled()
  })

  it('with the flag off the same SG11 candidate is linked and processed on the ordinary path', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '0')
    const message = sg11E66(); io.get.mockResolvedValue(message)
    await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(io.rpc.mock.calls.some(([, args]) => args?.p_transactions?.operation === 'hold_sg11_format_review')).toBe(false)
    expect(io.link).toHaveBeenCalledTimes(1)
  })

  it('an E66 request review keeps its event and stores the unbound source link', async () => {
    const message = unknownReferenceE66(); io.get.mockResolvedValue(message)
    const outcome = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(outcome).toMatchObject({ matchedDataRequest: null, internalReviewRequired: true, ackIds: [] })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
      code: 'e66_request_correlation_review', reason: 'unknown_reference', requestReference: 'NO-MATCHING-E73' }) }))
    expect(io.link).toHaveBeenCalledTimes(1)
    expect(io.link).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: message.id, gridOwnerDataRequestId: null, meteringPointId: 'point-a' }))
    expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
    expect(io.ack).not.toHaveBeenCalled()
  })

  it.each(['0', '1'])('E66 ACKs, their order and the link-before-effects order are unchanged (SG11 flag "%s")', async flag => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', flag)
    const message = e66(); io.get.mockResolvedValue(message)
    await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(ackSequence()).toEqual(['CONTRL:positive', 'APERAK:positive'])
    expect(io.link).toHaveBeenCalledTimes(1)
    expect(io.link).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: message.id, meteringPointId: 'point-a', customerId: 'customer-a' }))
    expect(io.link.mock.invocationCallOrder[0]).toBeLessThan(firstEffectOrder())
  })

  it.each(['0', '1'])('E30 ACKs and their order are unchanged (SG11 flag "%s")', async flag => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', flag)
    const message = e30(); io.get.mockResolvedValue(message)
    await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(ackSequence()).toEqual(E30_ACKS)
    expect(io.link).toHaveBeenCalledTimes(1)
    expect(io.link.mock.invocationCallOrder[0]).toBeLessThan(firstEffectOrder())
  })

  it('records the rule log exactly once with the same regelMatning whether the SG11 flag is on or off', async () => {
    const observed: unknown[] = []
    for (const flag of ['0', '1']) {
      vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', flag)
      vi.mocked(recordRuntimeRuleLog).mockClear()
      const message = e66(); io.get.mockResolvedValue(message)
      await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
      expect(recordRuntimeRuleLog).toHaveBeenCalledTimes(1)
      const [logged, runtime] = vi.mocked(recordRuntimeRuleLog).mock.calls[0]
      expect(logged.id).toBe(message.id)
      observed.push(runtime.regelMatning ?? null)
    }
    expect(observed[1]).toEqual(observed[0])
    expect(observed[0]).toEqual(E66_REGEL_MATNING)
  })
})

// Steg 8 (PR-E): the deferred initial decision gives one evaluation per inbound
// invocation on every path; a hold decided before the evaluation needs none.
const RECEIPT_UNAVAILABLE = 'UTILTS_E66_REGISTRATION_RECEIPT_UNAVAILABLE'
const SG11_CANDIDATE_NOT_HELD = 2
const RETAINED_ASSESSMENT = 2
describe('steg 8 PR-E: one UTILTS runtime evaluation per inbound invocation on every path', () => {
  it.each(['0', '1'])('an E66 request review evaluates once (SG11 flag "%s")', async flag => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', flag)
    expect(await viaDispatcher(unknownReferenceE66())).toBe(1)
  })

  it('an SG11 hold on the direct path evaluates once, on the unmatched source, with the review applied', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const message = sg11E66()
    const outcome = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: (io.get.mockResolvedValue(message), message.id) })
    expect(outcome).toMatchObject({ internalReviewRequired: true, ackIds: [] })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    expectNoMatchingReads()
  })

  it.each([
    ['a corrupt sent E73 row', () => { sentE73Override = () => ({ data: { requestedFrom: 'corrupt', requestedUntil: null }, error: null }) }, 'ediel_sent_e73_period_invalid'],
    ['a transient DB error in matching', () => { vi.mocked(matchMeteringPointIdByIdentifier).mockRejectedValueOnce(new Error('transient_db_error')) }, 'transient_db_error'],
  ] as const)('%s with the flag off fails before any evaluation', async (_label, fault, error) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '0')
    fault()
    const message = sg11E66(); io.get.mockResolvedValue(message)
    await expect(processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })).rejects.toThrow(error)
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(0)
    expect(io.ack).not.toHaveBeenCalled(); expect(io.link).not.toHaveBeenCalled()
  })

  it('an E66 without a qualified registration receipt is held before any evaluation', async () => {
    const message = e66()
    ;(message.execution_context_snapshot as { receivedUtiltsContext: { capturedAt: string } }).receivedUtiltsContext.capturedAt = 'not-a-receipt-time'
    io.get.mockResolvedValue(message)
    const outcome = await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(outcome).toMatchObject({ matchedDataRequest: null, ackIds: [], internalReviewRequired: true })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ reason: RECEIPT_UNAVAILABLE, manualReviewRequired: true }) }))
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(0)
    expect(io.ack).not.toHaveBeenCalled(); expect(io.link).not.toHaveBeenCalled(); expect(io.meter).not.toHaveBeenCalled()
  })

  it('a second invocation for the same source evaluates afresh: no decision is reused across invocations (M-06)', async () => {
    const message = e66()
    expect(await viaDispatcher(message)).toBe(1)
    expect(await viaDispatcher(message)).toBe(2)
  })

  // The generic receive pipeline persists its own initial canonical assessment
  // (its response plan drives the gated ACK fallback) and hands that retained
  // decision over; the flow reuses it and adds only the final evaluation.
  it('a retained non-deferred decision of the caller is reused: its evaluation plus the final one', async () => {
    const message = e66(); io.get.mockResolvedValue(message)
    const retained = await resolveCanonicalRuntimeDecisionWithRegistry(message, { actorUserId: UTILTS_FIXTURE_ACTOR })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(1)
    await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id, canonicalDecision: retained, canonicalPolicy: retained.policy })
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(RETAINED_ASSESSMENT)
    expect(ackSequence()).toEqual(['CONTRL:positive', 'APERAK:positive'])
  })

  // The one remaining exception, ratcheted: an SG11 candidate whose reviewed
  // evaluation of the unmatched source does not hold it (here a header-rejected
  // source) still needs the final evaluation of the matched message. The hold
  // must be decided before any matching read, and the matched message's object
  // checks genuinely differ. It was 2 before as well (initial plus final pass).
  it('an SG11 candidate the review does not hold (header rejection) evaluates twice (ratcheted exception)', async () => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '1')
    const base = energyHandoffMessage('2026-10-01'); base.sender_ediel_id = '91100'; base.receiver_ediel_id = '21660'
    base.raw_payload = recountEdifactUnt(base.raw_payload!.replace("MKS+23+E02::260'", "MKS+23+E99::260'")
      .replace("QTY+136:500'", "QTY+136:500'\nQTY+135:3'\nDTM+597:202607010000:203'"))
    const message = declaredTestSource(base); io.get.mockResolvedValue(message)
    expect(utiltsE66Sg11FormatReviewCandidate(message, resolveCanonicalMessagePolicy(message)!)).toBe(true)
    await processInboundUtiltsMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id })
    expect(ackSequence()).toEqual(['CONTRL:positive', 'APERAK:negative'])
    expect(io.rpc.mock.calls.some(([, args]) => args?.p_transactions?.operation === 'hold_sg11_format_review')).toBe(false)
    expect(utiltsRuntimeInvocationCount(message.id)).toBe(SG11_CANDIDATE_NOT_HELD)
  })
})
