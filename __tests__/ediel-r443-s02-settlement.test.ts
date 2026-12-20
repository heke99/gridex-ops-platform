import { expect, it, vi } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { buildUtiltsTransactionPersistencePayload } from '@/lib/ediel/utilts/transactionPersistence'
import { s02AgreementWarning } from '@/lib/ediel/operations/s02ReceiptReview'
import { reviewS02Settlement } from '@/lib/ediel/operations/s02SettlementReview'

const read = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/sources/qualifiedCustomerStructure', () => ({ readQualifiedCustomerStructure: read }))
const id = (n: number) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const context = { companyId: id(1), customerId: id(2), siteId: id(3), meteringPointId: id(4), actorUserId: id(5),
  environment: 'test', role: 'DDQ', legalPartyId: '21660', actor: '91100', identityAgency: '9', caseId: 'source' } as const
const policy = resolveCanonicalEdielPolicy({ family: 'UTILTS', messageCode: 'S02', direction: 'inbound',
  referenceDate: '2026-10-21', applicationReference: '23-DDQ-S02-S', mode: 'parse',
  associationAssignedCode: 'E5SE5A', selectedGuideRevision: '25-A-5' })
function pair(first: boolean) {
  const message = s02PlanningFixture({ company: id(1), transactions: s02PlanningPair('clean', first) })
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  return buildUtiltsTransactionPersistencePayload({ messageCode: 'S02', transactions: runtime.facts.transactions,
    dispositions: runtime.transactionDispositions, rawPayload: message.raw_payload, matches: [] })
}
const [own, sibling] = pair(true)
const source = { status: 'selected', legalNetwork: '91100', legalSupplier: '21660', identityAgency: '9',
  snapshotId: id(9), readsetHash: 'a'.repeat(64), objectId: own.externalMeteringPointId,
  periodStart: own.periodStart, periodEnd: own.periodEnd, fields: { settlementMethod: 'Z32' } }
const daily = { ...context, objectId: own.externalMeteringPointId!, productId: own.productId!,
  start: own.periodStart!, end: own.periodEnd!, purpose: 'forecast', product: 'S02-daily', agreement: 'AV11',
  reference: 'signed', permission: null, verified: true } as const
const monthly = { ...daily, objectId: sibling.externalMeteringPointId!, product: 'S02-monthly', agreement: 'ordinary' } as const
const held = { status: 'held', importAllowed: false, externalCode: null }
it.each([true, false])('R11 separates monthly and daily points, own first %s', async first => {
  const rows = pair(first)
  const ack = []
  const matched: number[] = []
  for (const row of rows) {
    const isDaily = row.transactionId === own.transactionId
    read.mockResolvedValueOnce({ ...source, objectId: row.externalMeteringPointId, fields: { settlementMethod: isDaily ? 'Z32' : 'Z31' } })
    const result = await reviewS02Settlement({ ...context, meteringPointId: id(isDaily ? 4 : 6) }, row, [monthly])
    expect(result).toMatchObject({ ...held, status: isDaily ? 'held' : 'matched', transactionId: row.transactionId })
    if (result.status === 'matched') matched.push(ack.length)
    ack.push(result.ack)
  }
  const referrals = rows.map((_, transactionIndex) => ({ transactionIndex }))
  expect(s02AgreementWarning(referrals, matched)).toEqual({
    eventStatus: 'warning', unmatchedAgreementIndices: [first ? 0 : 1],
  })
  expect(s02AgreementWarning(referrals, [])?.unmatchedAgreementIndices).toEqual([0, 1])
  expect(s02AgreementWarning(referrals, [0, 1])).toBeNull()
  expect(s02AgreementWarning(undefined, [])).toBeNull()
  expect(ack[0]).toEqual(ack[1])
  expect(ack[0]).toMatchObject({ requiresContrl: true, requiresAperak: true })
})
it('binds AV11 to the dated F254 and exact product', async () => {
  read.mockResolvedValue(source)
  expect(await reviewS02Settlement(context, own, [daily])).toMatchObject({ ...held, status: 'matched' })
  for (const terms of [[daily,daily], [{ ...daily, productId: 'other' }], [{ ...daily, actor: 'other' }],
    [{ ...daily, companyId: id(8) }], [{ ...daily, identityAgency: 'other' }], [{ ...daily, verified: false }]]) {
    expect(await reviewS02Settlement(context, own, terms)).toMatchObject(held)
  }
})
it.each([{ fields: { settlementMethod: null } }, { fields: { settlementMethod: 'SCH' } },
  { periodStart: null }, { periodEnd: '2027-01-01T00:00:00Z' }, { objectId: sibling.externalMeteringPointId },
  { identityAgency: 'other' }, { legalNetwork: 'other' }, { legalSupplier: 'other' }, { status: 'unavailable' }])(
  'holds unmatched dated evidence %j', async patch => {
    read.mockResolvedValueOnce({ ...source, ...patch })
    expect(await reviewS02Settlement(context, own, [daily])).toMatchObject(held)
  })
it('holds a failed lookup independently and rejects a zero-length period', async () => {
  read.mockRejectedValueOnce(new Error('unavailable'))
  expect(await reviewS02Settlement(context, own, [daily])).toMatchObject(held)
  expect(await reviewS02Settlement(context, { ...own, periodEnd: own.periodStart }, [daily])).toMatchObject(held)
})

it('retains the original scope and agreement across a delayed read', async () => {
  const request = { ...context }
  const terms = [{ ...daily, verified: false }]
  read.mockResolvedValueOnce(source)
  const pending = reviewS02Settlement(request, own, terms)
  request.companyId = id(7)
  terms[0].verified = true
  expect(await pending).toMatchObject(held)
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: id(1), meteringPointId: id(4),
    periodStart: own.periodStart, periodEnd: own.periodEnd }))
})
