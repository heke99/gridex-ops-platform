import { reviewReferredS02 } from '@/lib/ediel/operations/reviewReferredS02'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { buildUtiltsTransactionPersistencePayload, validateUtiltsPersistenceResults } from '@/lib/ediel/utilts/transactionPersistence'
import { s02ReceiptReview } from '@/lib/ediel/operations/s02ReceiptReview'

const policy = resolveCanonicalEdielPolicy({ family: 'UTILTS', messageCode: 'S02', direction: 'inbound',
  referenceDate: '2026-10-21', applicationReference: '23-DDQ-S02-S', mode: 'parse',
  associationAssignedCode: 'E5SE5A', selectedGuideRevision: '25-A-5' })
async function receive(first: boolean, versionState: 'current' | 'late_older_history' | null = 'current', delegated = false) {
  const message = s02PlanningFixture({ company: '20000000-0000-4000-8000-000000000002', transactions: s02PlanningPair('clean', first) })
  if (delegated) {
    message.raw_payload = message.raw_payload!.replace('21660:ZZ', '82150:ZZ')
    message.receiver_ediel_id = '82150'
  }
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  const dispositions = runtime.transactionDispositions
  const transactions = buildUtiltsTransactionPersistencePayload({ messageCode: 'S02', transactions: runtime.facts.transactions,
    dispositions, rawPayload: message.raw_payload, matches: [] })
  const contracts = await prepareUtiltsConsumptionContracts({ message, runtime, policy, matches: [], dataRequest: null,
    fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null }, allowConsumption: false })
  const input = { companyId: message.company_id!, environment: message.environment, sourceMessageId: message.id,
    messageCode: 'S02', rawPayload: message.raw_payload!, contracts, transactions, actorUserId: '20000000-0000-4000-8000-000000000001' }
  const results = validateUtiltsPersistenceResults(input, bindingRpcRows(input).map(row => ({ ...(row as Record<string, unknown>), ...(versionState ? { versionState } : {}) })))
  return { message, dispositions, results, transactions }
}

it('cannot rebind a forecast by replacing the visible source hash', async () => {
  const { message, dispositions, results } = await receive(true)
  message.raw_payload = message.raw_payload!.replace('135:111', '135:900')
  for (const row of results) row.sourceBinding!.rawHash = createHash('sha256').update(message.raw_payload).digest('hex')
  expect(s02ReceiptReview(message, dispositions, results)).toBeUndefined()
})

const mocks = vi.hoisted(() => ({ actor: vi.fn(), read: vi.fn(), identity: vi.fn() }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(),
  resolveCanonicalTenantEdielIdentityWithEvidence: mocks.identity,
}))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: mocks.actor }))
vi.mock('@/lib/ediel/sources/qualifiedCustomerStructure', () => ({ readQualifiedCustomerStructure: mocks.read }))
const uuid = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
it.each([true, false])('reviews only the bound DDQ forecast, own first %s', async first => {
  const { message, dispositions, results, transactions } = await receive(first)
  const index = first ? 0 : 1
  const tx = transactions[index]
  const scope = { companyId: uuid(2), environment: 'test', actorUserId: uuid(1), customerId: uuid(3), siteId: uuid(4),
    meteringPointId: uuid(5), identityAgency: '9', legalPartyId: '21660', actor: '91100', caseId: message.id, role: 'DDQ' } as const
  const identity = { companyId: uuid(2), environment: 'test', roleCodes: ['electricity_supplier'],
    legalActorId: uuid(7), transportActorId: uuid(7), legalEdielId: '21660', transportEdielId: '21660',
    representedByTransportAgent: false, transportRelationId: null }
  const evidence = { completeness: 'exact_count', records: { transportIdentifiers: [] } }
  mocks.identity.mockResolvedValue({ identity, evidence })
  const agreement = { ...scope, start: tx.periodStart!, end: tx.periodEnd!, objectId: tx.externalMeteringPointId!,
    productId: tx.productId!, product: 'S02-daily', purpose: 'forecast', agreement: 'AV11', reference: 'signed',
    permission: null, verified: true } as const
  mocks.read.mockResolvedValue({ status: 'selected', periodStart: tx.periodStart, periodEnd: tx.periodEnd,
    objectId: agreement.objectId, identityAgency: '9', legalNetwork: '91100', legalSupplier: '21660', fields: { settlementMethod: 'Z32' } })
  const review = (patch = {}, ordinal = index, rows = results) =>
    reviewReferredS02(message, dispositions, rows, ordinal, { ...scope, ...patch }, [agreement])
  expect(await review()).toMatchObject({ status: 'matched', importAllowed: false, transactionId: 'S02-OWN' })
  expect(mocks.actor).toHaveBeenCalledWith({ companyId: uuid(2), actorUserId: uuid(1), permission: 'metering.write' })
  expect((await review({}, 1 - index)).status).toBe('held')
  for (const state of ['late_older_history', null] as const) {
    const historical = await receive(first, state)
    for (const row of historical.results) row.versionState = 'current'
    expect((await review({}, index, historical.results)).status).toBe('held')
  }
  const agent = await receive(first, 'current', true)
  const delegated = { ...identity, transportEdielId: '82150', transportActorId: uuid(8),
    transportRelationId: uuid(9), representedByTransportAgent: true }
  const viaAgent = () => reviewReferredS02(agent.message, agent.dispositions, agent.results, index, scope, [agreement])
  for (const verified of [true, false]) {
    const record = { identifier_value: '82150', is_verified: verified, valid_from: null, valid_to: null }
    mocks.identity.mockResolvedValue({ identity: delegated, evidence: { ...evidence, records: { transportIdentifiers: [record] } } })
    expect((await viaAgent()).status).toBe(verified ? 'matched' : 'held')
  }
  mocks.identity.mockResolvedValue({ identity, evidence })
  mocks.read.mockClear()
  for (const change of [{ roleCodes: ['energy_service_company'] }, { transportEdielId: 'wrong' },
    { legalEdielId: 'wrong' }, { companyId: uuid(8) }, { environment: 'production' }]) {
    mocks.identity.mockResolvedValueOnce({ identity: { ...identity, ...change }, evidence })
    expect((await review()).status).toBe('held')
  }
  mocks.identity.mockResolvedValueOnce({ identity, evidence }).mockResolvedValueOnce({
    identity: { ...identity, roleCodes: ['energy_service_company'] }, evidence })
  expect((await review()).status).toBe('held')
  for (const change of [{ actor: 'wrong' }, { legalPartyId: 'wrong' }, { identityAgency: '89' },
    { caseId: 'wrong' }, { companyId: uuid(9) }, { environment: 'production' }]) expect((await review(change)).status).toBe('held')
  expect((await review({}, index, structuredClone(results))).status).toBe('held')
  mocks.actor.mockRejectedValueOnce(new Error('denied'))
  expect((await review()).status).toBe('held')
  expect(mocks.read).not.toHaveBeenCalled()
})
