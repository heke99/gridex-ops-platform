// ediel-defect: steg 8 (UTILTS-runtime-budget per inkommande E30/E66-anrop, mätt med räknare)
// Ratchet: the number of full UTILTS runtime evaluations one inbound E30/E66
// invocation performs. The counts may only go down; the target is one.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { createUtiltsFinalValidationIo, qualifyUtiltsFixtureSource as registerFixtureSource, currentUtiltsActorQuery, declareFixtureE66Request, declaredFixtureE73Rpc, declaredFixtureE73RequestQuery, absentFixtureMeteringPermissionQuery, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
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
vi.mock('@/lib/ediel/matching', async importOriginal => ({
  findE66GridOwnerDataRequest: (await importOriginal<typeof import('@/lib/ediel/matching')>()).findE66GridOwnerDataRequest,
  matchMeteringPointIdByIdentifier: vi.fn().mockResolvedValue('point-a'),
  matchMeteringPointForEdielMessage: vi.fn().mockResolvedValue('point-a'),
  matchSiteAndCustomerForMeteringPoint: vi.fn().mockResolvedValue({ customerId: 'customer-a', siteId: 'site-a', gridOwnerId: 'owner-a' }),
  findMatchingGridOwnerDataRequest: vi.fn().mockResolvedValue({ id: 'request-a', request_scope: 'billing_underlay', response_payload: {}, customer_id: 'customer-a', metering_point_id: 'point-a' }),
}))

import { processInboundUtiltsMessageByCanonicalPolicy } from '@/lib/ediel/flows/utiltsInboundPolicyProcessor'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { qualifyNextDurableE66 } from '@/lib/inbound-mail/qualifyDurableE66'
import { resetUtiltsRuntimeInvocationCounts, runUtiltsRuntimeForMessage, utiltsGuideCandidateInvocationCount, utiltsRuntimeInvocationCount } from '@/lib/ediel/utiltsEngine'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const LEASE = '33333333-3333-4333-8333-333333333333'
let sourceOrdinal = 0
let claimed: string | null = null

beforeEach(() => {
  vi.clearAllMocks(); resetUtiltsCanonicalOwnerIo(); resetUtiltsRuntimeInvocationCounts(); claimed = null
  io.findOutbound.mockResolvedValue(null); io.complete.mockResolvedValue(null)
  io.update.mockResolvedValue(null); io.event.mockResolvedValue(null); io.link.mockResolvedValue(null)
  io.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'meter-value' } }); io.bill.mockResolvedValue({ id: 'underlay' })
  io.ack.mockImplementation(async ({ ackFamily }) => ({ id: `ack-${ackFamily}` }))
  const finalValidationIo = createUtiltsFinalValidationIo()
  io.rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
    const canonical = finalValidationIo(name, args)
    if (canonical) return canonical
    const e73 = declaredFixtureE73Rpc(name, args)
    if (e73) return e73
    if (name === 'gridex_claim_e66_qualification_v1') {
      return Promise.resolve({ data: claimed ? { kind: 'claimed', phase: 'qualification', sourceId: claimed, leaseToken: LEASE } : { kind: 'idle' }, error: null })
    }
    if (name === 'gridex_commit_e66_qualification_v1' && (args.p_transactions as { operation?: string }).operation === 'hold_sg11_format_review') {
      return Promise.resolve({ data: { kind: 'sg11_format_review', sourceId: args.p_source, replayed: false, diagnostic: { reason: 'E66_SG11_TIMESTAMP_REVIEW' } }, error: null })
    }
    if (name === 'gridex_persist_utilts_consumption_v1') {
      const input = { companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: args.p_source_message_id, messageCode: args.p_message_code, rawPayload: args.p_raw_payload, transactions: args.p_transactions, contracts: (args.p_transactions as { consumptionContract: unknown }[]).map(t => t.consumptionContract) } as UtiltsBoundPersistenceInput
      const response = { data: bindingRpcRows(input, undefined), error: null }
      return Object.assign(Promise.resolve(response), { abortSignal: () => Promise.resolve(response) })
    }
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
function declaredTestSource(message: EdielMessageRow): EdielMessageRow {
  if (message.raw_payload) {
    const unbs = tokenizeEdifact(message.raw_payload).segments.filter(t => t.tag === 'UNB')
    if (unbs.length === 1) { const raw = segmentUntrimmedRaw(unbs[0]); if (raw.endsWith('++1')) message.raw_payload = message.raw_payload.replace(raw, raw + '++1') }
  }
  declareFixtureE66Request(message)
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

async function viaDispatcher(message: EdielMessageRow) {
  io.get.mockResolvedValue(message)
  // Native effect RPCs after the final evaluation are not modeled; the count is
  // complete once the final pass ran (an earlier abort shows as a lower count).
  await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: message.id }).catch(() => null)
  return utiltsRuntimeInvocationCount(message.id)
}
async function viaDurable(message: EdielMessageRow) {
  io.get.mockResolvedValue(message); claimed = message.id
  await qualifyNextDurableE66({ actorUserId: UTILTS_FIXTURE_ACTOR, companyId: message.company_id!, environment: 'test', mailboxId: '44444444-4444-4444-8444-444444444444' }).catch(() => null)
  return utiltsRuntimeInvocationCount(message.id)
}

// Today (before the single-evaluation work): one evaluation in the initial
// canonical decision plus the authoritative final pass; the SG11 review flag
// adds a fresh provisional pass. Lower these numbers as passes are removed.
const BUDGET = { sg11Off: 2, sg11On: 3, sg11HeldOn: 2 } as const

describe('steg 8: UTILTS runtime evaluations per inbound invocation (ratchet)', () => {
  it.each([
    ['E30 data request', e30, viaDispatcher],
    ['E66 data request', e66, viaDispatcher],
    ['durable E66 qualification', e66, viaDurable],
  ] as const)('%s with the SG11 review flag off', async (_label, build, run) => {
    vi.stubEnv('GRIDEX_EDIEL_DURABLE_E66_SG11_REVIEW', '')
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
    expect(await viaDurable(message)).toBe(BUDGET.sg11HeldOn)
    expect(io.rpc.mock.calls.some(([name, args]) => name === 'gridex_commit_e66_qualification_v1'
      && args.p_transactions.operation === 'hold_sg11_format_review')).toBe(true)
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
const PRODUCTION_CALL_SITES = { 'lib/ediel/flows': 3, 'lib/ediel/core': 3 } as const
function callSites(directory: string): number {
  let total = 0
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) { total += callSites(path); continue }
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    total += source.match(/\brunUtiltsRuntimeForMessage\(/g)?.length ?? 0
  }
  return total
}
it.each(Object.entries(PRODUCTION_CALL_SITES))('steg 8: %s has at most the budgeted runUtiltsRuntimeForMessage( call sites', (directory, budget) => {
  expect(callSites(resolve(directory))).toBe(budget)
})
