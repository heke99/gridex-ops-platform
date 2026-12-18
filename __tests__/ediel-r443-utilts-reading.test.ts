import { qualifyUtiltsFixtureSource } from './helpers/utiltsFinalValidationFixture'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import {
  buildUtiltsTransactionPersistencePayload,
  prepareUtiltsPersistenceRpcArguments,
} from '@/lib/ediel/utilts/transactionPersistence'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { expect, it, vi } from 'vitest'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// U25 pp.36–38,59–60,95–99,127–128. D43, D47 and D48. Physical fields only.
// Billing, bilateral authority and comparison to trusted register inventory are separate.
const at = '2026-10-21T11:00:00Z'
const tx = 'GRIDEX2607E66001'
const base = observationHandoffMessage('2026-10-21').raw_payload!
const future = 'DTM+597:202612010000:203'
function body(detail: string, power = false) {
  const wire = recountEdifactUnt(
    base.slice(0, base.indexOf('SEQ++1')) + detail + "'" + base.slice(base.indexOf('UNT+')),
  )
  return power ? wire.replace('8716867000030', '8716867000016').replace('++KWH', '++KWT') : wire
}
function run(rawPayload: string, code = 'E66') {
  return utiltsRegisterKontroll({ at, mottagenAt: at, rawPayload, messageCode: code })
}
for (const [field, qual] of [
  ['530a', '220'],
  ['530b', '42'],
] as const) {
  it('binds ' + field + ' only to its own QTY, date format and unique timezone', () => {
    const logged = (raw: string) => run(raw).loggade.filter((x) => x.falt === field)
    const wire = (child: string) => body("SEQ++1'QTY+" + qual + ":5'" + child, qual === '42')
    const midday = wire('DTM+597:202610211200:203')
    const first = midday.slice(midday.indexOf('UNH+'), midday.indexOf('UNZ+'))
    const utc = first.replace(tx, 'UTC').replace('0200:406', '0000:406')
      .replace('UNH+1+', 'UNH+2+').replace(/UNT\+(\d+)\+1'/, "UNT+$1+2'")
    for (const pair of [first + utc, utc + first]) {
      expect(logged(pair).map(row => row.transaktion)).toEqual(['UTC'])
    }
    const positive = wire(future)
    const second = positive.slice(positive.indexOf("UNH+"), positive.indexOf("UNZ+")).replace(tx, "SECOND").replace("0200:406", "0100:406")
    const combined = positive.replace("UNZ+1", second + "UNZ+2")
    expect(logged(combined).map(x => x.transaktion)).toEqual([tx, "SECOND"])
    expect(logged(combined.replace("SEQ++1", "DTM+735:?+0100:406'SEQ++1")).map(x => x.transaktion)).toEqual(["SECOND"])
    expect(logged(wire("DTM+597:202607010000:203"))).toEqual([])
    expect(logged(wire("DTM+597:202607010000:203'" + future))).toHaveLength(1)
    expect(logged(positive)).toEqual([expect.objectContaining({ transaktion: tx })])
    for (const malformed of [
      wire("PRI+CAL:1'" + future),
      wire("MOA+9:10'" + future),
      wire("SEQ++2'" + future),
      wire("QTY+136:2'" + future),
      wire('DTM+597:202611010000202612010000:719'),
      wire(future + ':1'),
      wire("DTM+597:202702300000:203"),
      wire("DTM+597:999912312359:203").replace("?+0200:406", "-0100:406"),

      positive.replace("DTM+735:?+0200:406'", "DTM+735:?+0100:406'DTM+735:?+0200:406'"),
      positive.replace('0200:406', '0200:203'),
    ]) {
      expect(logged(malformed), malformed).toEqual([])
    }
  })
}

const uid = (n: number) => '56000000-0000-4000-8000-00000000000' + n
function runtimeFor(date: string, first: string, last: string, withReceipt = false) {
  const template = observationHandoffMessage(date, uid(1))
  const raw = template
    .raw_payload!.replace('23-DDQ-E66-S++1', '23-DDQ-E66-T++1++1')
    .replace('220:10000', '220:' + first)
    .replace('220:11000', '220:' + last)
  const message = {
    ...template,
    id: uid(2),
    application_reference: '23-DDQ-E66-T',
    raw_payload: raw,
    customer_id: uid(3),
    site_id: uid(4),
    metering_point_id: uid(5),
  }
  if (withReceipt) qualifyUtiltsFixtureSource(message)
  const policy = resolveCanonicalMessagePolicy(message)!
  return { message, policy, runtime: runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy }) }
}
// Simulated source receipt. No live actor, database or dispatch.
it('keeps register NULL, zero and timestamps apart from the one energy interval', async ({ task }) => {
  const samples = []
  for (const [first, last] of [
    ['0', '500'],
    ['NULL', '500'],
    ['999750', '000250'],
  ]) {
    const { message, runtime, policy } = runtimeFor('2026-10-21', first, last, true)
    expect(policy.guide.guideRevision).toBe('25-A-5')
    expect(runtime.validation.issues.filter((issue) => issue.utiltsErrCode === 'E19')).toEqual([])
    expect(runtime.transactionDispositions[0], JSON.stringify(runtime.validation.issues)).toMatchObject({
      disposition: 'accepted',
    })
    const match = {
      transactionReference: tx,
      externalMeteringPointId: '735999260731000007',
      externalGridAreaId: 'TES',
      customerId: uid(3),
      siteId: uid(4),
      meteringPointId: uid(5),
      gridOwnerId: uid(6),
      matchStatus: 'matched' as const,
    }
    const contracts = await prepareUtiltsConsumptionContracts({
      message,
      runtime,
      policy,
      matches: [match],
      dataRequest: null,
      fallback: { customerId: uid(3), siteId: uid(4), meteringPointId: uid(5), gridOwnerId: uid(6) },
      allowConsumption: true,
    })
    expect(contracts[0].observations).toMatchObject([{ sourceOrdinal: 2, quantity: '500' }])
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'E66',
      transactions: runtime.facts.transactions,
      dispositions: runtime.transactionDispositions,
      rawPayload: message.raw_payload,
      matches: [match],
    })
    const command = prepareUtiltsPersistenceRpcArguments({
      actorUserId: uid(7),
      sourceMessageId: message.id,
      companyId: uid(1),
      environment: 'test',
      messageCode: 'E66',
      rawPayload: message.raw_payload,
      contracts,
      transactions,
    })
    const quantities = command.p_transactions[0].quantities
    expect(quantities).toMatchObject([
      {
        qualifier: '220',
        value: first === 'NULL' ? null : first,
        quality: null,
        readingAt: '2026-06-30T22:00:00.000Z',
      },
      { qualifier: '220', value: String(Number(last)), quality: null, readingAt: '2026-07-31T22:00:00.000Z' },
      { qualifier: '136', value: '500', readingAt: '2026-06-30T22:00:00.000Z' },
    ])
    samples.push(quantities)
  }
  Object.assign(task.meta, { samples })
})
it('retains the October receipt gate without a qualified original receipt', ({ task }) => {
  const { runtime } = runtimeFor('2026-10-21', '0', '500')
  Object.assign(task.meta, { dispositions: runtime.transactionDispositions, issues: runtime.validation.issues })
  expect(runtime.transactionDispositions[0]).toMatchObject({
    disposition: 'internal_review',
    responseType: 'none',
    issueCodes: ['UTILTS_E66_REGISTRATION_RECEIPT_UNAVAILABLE'],
  })
})
