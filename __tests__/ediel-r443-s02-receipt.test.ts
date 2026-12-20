import { expect, it } from 'vitest'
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
async function receive(first: boolean) {
  const message = s02PlanningFixture({ company: 'forecast-test', transactions: s02PlanningPair('clean', first) })
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  const dispositions = runtime.transactionDispositions
  const transactions = buildUtiltsTransactionPersistencePayload({ messageCode: 'S02', transactions: runtime.facts.transactions,
    dispositions, rawPayload: message.raw_payload, matches: [] })
  const contracts = await prepareUtiltsConsumptionContracts({ message, runtime, policy, matches: [], dataRequest: null,
    fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null }, allowConsumption: false })
  const input = { companyId: message.company_id!, environment: message.environment, sourceMessageId: message.id,
    messageCode: 'S02', rawPayload: message.raw_payload!, contracts, transactions, actorUserId: '20000000-0000-4000-8000-000000000001' }
  const results = validateUtiltsPersistenceResults(input, bindingRpcRows(input))
  return { message, dispositions, results, input }
}
const pending = (transactionIndex: number) => ({ transactionIndex, internalReviewRequired: true, reason: 'AV11', importAllowed: false })
it.each([true, false])('uses physical ordinal despite reversed RPC order, own first %s', async first => {
  const { message, dispositions, results } = await receive(first)
  const before = structuredClone(dispositions)
  expect(s02ReceiptReview(message, dispositions, [...results].reverse())).toEqual({ transactions: [pending(0), pending(1)] })
  expect(dispositions).toEqual(before)
  expect(s02ReceiptReview(message, dispositions, [results[1]])).toEqual({ transactions: [pending(1)] })
  expect(s02ReceiptReview(message, dispositions, [results[0], ...results])).toEqual({ transactions: [pending(1)] })
  expect(s02ReceiptReview(message, dispositions, structuredClone(results))).toBeUndefined()
})
it('never reuses a stored review across message, company, environment or original', async () => {
  const { message, dispositions, results } = await receive(true)
  for (const change of [{ id: 'other' }, { company_id: 'other' }, { environment: 'production' as const },
    { message_code: 'E66' }, { raw_payload: message.raw_payload + ' ' }]) {
    expect(s02ReceiptReview({ ...message, ...change }, dispositions, results)).toBeUndefined()
  }
})
it('does not transfer a referral to an adjacent IDE if decisions arrive out of order', async () => {
  const { message, dispositions, results } = await receive(true)
  expect(s02ReceiptReview(message, [...dispositions].reverse(), results)).toBeUndefined()
})

it('excludes historical forecasts and never accepts a rewritten source hash', async () => {
  const { message, dispositions, input } = await receive(true)
  const rows = bindingRpcRows(input).map((row, i) => Object.assign({}, row, {
    versionState: i === 0 ? 'late_older_history' : 'current',
  }))
  const results = validateUtiltsPersistenceResults(input, rows)
  results[0].versionState = 'current'
  expect(s02ReceiptReview(message, dispositions, results)).toEqual({ transactions: [pending(1)] })
  const changed = { ...message, raw_payload: message.raw_payload + ' ' }
  const { createHash } = await import('node:crypto')
  results[1].sourceBinding!.rawHash = createHash('sha256').update(changed.raw_payload).digest('hex')
  expect(s02ReceiptReview(changed, dispositions, results)).toBeUndefined()
})
