// R18 T.08. Synthetic snapshot, permission and supply RPCs only. Run the
// actual Z04 wire parser, source timeline, dated read and point selection.
import { beforeEach, expect, it, vi } from 'vitest'
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { ownerId, OWNER } from './helpers/sourceOwnerFixtures'
import { timelineAssessment, timelineBody, timelineFacts, timelineReceipt, timelineSource } from './helpers/sourceDecisionTimelineFixtures'
import { readStructuralSourceWire } from '@/lib/ediel/sources/structuralSourceWire'
import type { SourceObjectScope } from '@/lib/ediel/sources/sourceOwnerWire'
import type { ReviewedStructuralBusiness } from '@/lib/ediel/sources/reviewedStructuralSource'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { hasConflictingS02Dates } from '@/lib/ediel/operations/s02SwitchDates'

const io = vi.hoisted(() => ({ actor: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.actor }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: (...args: unknown[]) => ({ abortSignal: () => io.rpc(...args) }),
} }))

const input = {
  companyId: OWNER.company, customerId: OWNER.customer, siteId: OWNER.site, meteringPointId: OWNER.point,
  actorUserId: OWNER.actor, environment: 'test' as const, objectId: OWNER.external, identityAgency: '9',
  legalNetwork: '12345', legalSupplier: '54321', receivedAt: '2026-11-02T12:00:00.000Z',
  periodStart: '2026-09-30T23:00:00.000Z', periodEnd: '2026-10-31T23:00:00.000Z',
}

function z04(n: number, minute: string) {
  const raw = structuralOwnerSource('Z04', 'E64', 'SWITCH-' + n).raw_payload!
    .replace('DTM+92:202610010000', 'DTM+92:' + minute).replace('RFF+LI:CASE-1', 'RFF+LI:CASE-' + n)
  const facts = timelineFacts(raw)
  const object = facts.objects[0].object as SourceObjectScope
  const wire = readStructuralSourceWire(raw, object)
  if (!wire || wire.effectiveFrom.marketMinute !== minute) throw Error('invalid Z04 fixture')
  const sourceMessageId = ownerId(n), supplyPeriodId = ownerId(n + 100), switchRequestId = ownerId(n + 200)
  const outboundSourceMessageId = ownerId(n + 300), sourceReceivedAt = '2026-09-22T10:00:00Z'
  const assessedAt = '2026-09-22T10:30:00Z', sourcePayloadHash = evidenceHash(raw)
  const binding = { companyId: OWNER.company, environment: 'test' as const, sourceMessageId, sourcePayloadHash }
  const customer = { customerId: OWNER.customer, siteId: OWNER.site, meteringPointId: OWNER.point }
  const business: ReviewedStructuralBusiness = {
    ...binding, ...customer, version: 1, owner: 'reviewed-received-structure-v1', coverage: 'reviewed_post_ledger_supply',
    sourceDisposition: 'not_established', businessDisposition: 'reviewed', graphNamespace: 'legacy_unqualified',
    sourceReceivedAt, object, assessedAt, wire, reviewerUserId: OWNER.actor, reviewStatement: 'original_structural_message',
    switchRequestId, supplyPeriodId, baselineCurrentAssessmentId: ownerId(n + 400), replaces: null,
    reviewSnapshot: { snapshotId: ownerId(n + 500), readsetHash: 'd'.repeat(64), cutoffAt: '2026-09-22T10:15:00Z' },
    coverageWindow: {
      kind: 'post_ledger_supply', baselineSourceMessageId: sourceMessageId, baselineAssessmentId: ownerId(n + 400),
      baselineFactsHash: 'a'.repeat(64), supplyPeriodId, switchRequestId, outboundSourceMessageId,
      switchCreatedAt: '2026-09-22T09:00:00Z', outboundCreatedAt: '2026-09-22T09:01:00Z',
      validFrom: wire.effectiveFrom.utc, validTo: null,
    },
  }
  const party = {
    version: 1, owner: 'received-source-party-binding-v1', ruleVersion: '1', object,
    source: { ...binding, receivedAt: sourceReceivedAt }, assessedAt, completedAt: assessedAt,
    disposition: 'accepted', reasons: [], receiver: { evidence: { completeness: 'exact_count' } },
  }
  Object.assign(facts.objects[0], { disposition: 'accepted', reasons: [], business, party })
  const factsText = JSON.stringify(facts)
  const assessment = timelineAssessment(n + 600, null, { factsText, factsHash: evidenceHash(factsText) })
  return {
    source: timelineSource({ sourceMessageId, receivedAt: sourceReceivedAt, rawPayload: raw,
      payloadHash: sourcePayloadHash, assessments: [assessment] }),
    basis: { ...customer, companyId: OWNER.company, qualified: true, periodId: supplyPeriodId, switchId: switchRequestId,
      initialSourceMessageId: sourceMessageId, originalMessageId: outboundSourceMessageId,
      sourceObjects: [{ point: input.objectId, identityAgency: input.identityAgency }],
      dsoEdielId: '12345', marketStartAt: wire.effectiveFrom.utc },
  }
}

function provide(rows: ReturnType<typeof z04>[], failSupply: boolean | "empty" = false, complete = true) {
  const snapshot = timelineReceipt(timelineBody(rows.map(r => r.source), { complete, cutoffAt: input.receivedAt, capturedAt: input.receivedAt }))
  io.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === 'gridex_source_object_snapshot_v1') return { data: snapshot, error: null }
    if (name === 'gridex_read_prodat_ignored_fields_v1') return { data: {
      version: 1, companyId: OWNER.company, environment: 'test', snapshotId: snapshot.snapshotId,
      readsetHash: snapshot.readsetHash, facets: [],
    }, error: null }
    if (name !== 'ediel_read_source_supply_at_v1') throw Error('unexpected RPC ' + name)
    const basis = rows.find(row => row.basis.periodId === args.p_period_id)?.basis
    if (failSupply === "empty") return { data: null, error: null }
    return failSupply ? { error: { message: 'unavailable' }, data: null } : { data: basis, error: null }
  })
}
const supplyReads = () => io.rpc.mock.calls.filter(([name]) => name === 'ediel_read_source_supply_at_v1').map(([, args]) => args)
beforeEach(() => { vi.clearAllMocks(); io.actor.mockResolvedValue(undefined) })

it.each([false, true])('R18 flags two independently confirmed starts regardless of order, reversed=%s', async reversed => {
  const a = z04(101, '202610010000'), b = z04(102, '202610150000')
  provide(reversed ? [b, a] : [a, b])
  expect(await hasConflictingS02Dates(input)).toBe(true)
  expect(io.rpc).toHaveBeenCalledWith('gridex_source_object_snapshot_v1', {
    p_company_id: OWNER.company, p_environment: 'test', p_cutoff: input.receivedAt,
  })
  expect(supplyReads()).toHaveLength(2)
  for (const { basis } of [a, b]) expect(supplyReads()).toContainEqual({
    p_company_id: OWNER.company, p_actor_user_id: OWNER.actor, p_period_id: basis.periodId, p_at: basis.marketStartAt,
  })
})

it.each(['202610011200', '202611010000'])('R18 ignores a second time on the same market day or the exclusive end %s', async minute => {
  provide([z04(101, '202610010000'), z04(102, minute)])
  expect(await hasConflictingS02Dates(input)).toBe(false)
  expect(supplyReads()).toEqual([])
})

it.each(['companyId', 'customerId', 'siteId', 'meteringPointId', 'initialSourceMessageId', 'originalMessageId',
  'switchId', 'dsoEdielId', 'marketStartAt'] as const)('R18 rejects a different supply %s', async key => {
  const b = z04(102, '202610150000')
  b.basis[key] = key === 'marketStartAt' ? input.periodStart : key === 'dsoEdielId' ? '11111' : ownerId(900)
  provide([z04(101, '202610010000'), b])
  expect(await hasConflictingS02Dates(input)).toBe(false)
  expect(supplyReads()).toHaveLength(2)
})

it.each([true, 'empty'] as const)('R18 propagates unavailable supply (%s) instead of claiming no conflict', async fault => {
  provide([z04(101, '202610010000'), z04(102, '202610150000')], fault)
  await expect(hasConflictingS02Dates(input)).rejects.toThrow('s02_supply_basis_unconfirmed')
})

it('R18 never reads the snapshot for a forbidden tenant actor', async () => {
  io.actor.mockRejectedValueOnce(Error('ediel_tenant_actor_forbidden'))
  await expect(hasConflictingS02Dates(input)).rejects.toThrow('ediel_tenant_actor_forbidden')
  expect(io.rpc).not.toHaveBeenCalled()
})

it.each(['point', 'identityAgency', 'duplicate', 'missing'])('R18 rejects ambiguous or mismatched source object %s', async fault => {
  const b = z04(102, '202610150000')
  const objects = b.basis.sourceObjects
  if (fault === 'missing') objects.pop()
  else if (fault === 'duplicate') objects.push({ ...objects[0] })
  else if (fault === 'point') objects[0].point = '999999'
  else objects[0].identityAgency = '999'
  provide([z04(101, '202610010000'), b])
  expect(await hasConflictingS02Dates(input)).toBe(false)
})

it('R18 reports incomplete history as unavailable before consulting supply periods', async () => {
  provide([z04(101, '202610010000'), z04(102, '202610150000')], false, false)
  await expect(hasConflictingS02Dates(input)).rejects.toThrow("dated_structure_snapshot_unqualified")
  expect(supplyReads()).toEqual([])
})
