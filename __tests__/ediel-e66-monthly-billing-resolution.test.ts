// masterplan: U-03, AT-U-03, U-10, AT-U-10
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import type { EdielMessageRow } from '@/lib/ediel/types'
import { ingestUtiltsE66MeteringValues } from '@/lib/ediel/metering/meteringValueEngine'
import { parseE66, parseE66Observations } from '@/lib/ediel/utilts/e66'
import { flattenUtiltsTransactionSeries } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { materializeTestCenterScenario } from '@/lib/ediel/testing/testCenterScenarios'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

export const MONTHLY_E66_BILLING_PAYLOAD = [
  "UNA:+.? '",
  "UNB+UNOC:3+91100:ZZ+21660:ZZ+260831:1811+260831181101++23-DDQ-E66-S++1'",
  "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+E66::260+GRIDEX2607E66MSG001+9+AB'",
  "DTM+137:202608311811:203'",
  "DTM+735:?+0200:406'",
  "MKS+23+E02::260'",
  "NAD+MS+91100:SVK:260'",
  "NAD+MR+21660:SVK:260'",
  "NAD+DDQ'",
  "IDE+24+GRIDEX2607E66001'",
  "LOC+172+735999260731000007::9'",
  "LOC+239+TES:SVK:260'",
  "LIN+++8716867000030:::9'",
  "DTM+324:202607010000202608010000:719'",
  "DTM+597:202608010000:203'",
  "DTM+354:1:802'",
  "STS+7++E88::260'",
  "MEA+AAZ++KWH'",
  "CCI+++E12::260'",
  "CAV+E17::260'",
  "SEQ++1'",
  "RFF+AES:101'",
  "RFF+MG:M-GRIDEX-2607-01'",
  "QTY+220:10000'",
  "DTM+597:202607010000:203'",
  "CCI+++E22::260'",
  "CAV+E27::260'",
  "SEQ++2'",
  "RFF+AES:101'",
  "QTY+220:11000'",
  "DTM+597:202608010000:203'",
  "CCI+++E22::260'",
  "CAV+E27::260'",
  "SEQ++3'",
  "QTY+136:1000'",
  "UNT+35+1'",
  "UNZ+1+260831181101'",
].join('\n')

function runtimeMessage(rawPayload = MONTHLY_E66_BILLING_PAYLOAD) {
  return {
    id: 'monthly-e66-runtime-regression',
    company_id: '11111111-1111-4111-8111-111111111111',
    message_family: 'UTILTS',
    message_code: 'E66',
    direction: 'inbound',
    environment: 'test',
    raw_payload: rawPayload,
    validation_report: null,
    syntax_check_status: 'not_checked',
    message_received_at: '2026-08-31T18:11:00+02:00',
    created_at: '2026-08-31T18:11:00+02:00',
    metering_point_id: '22222222-2222-4222-8222-222222222222',
    business_match_status: 'matched',
  } as unknown as EdielMessageRow
}

describe('UTILTS E66 monthly billing resolution', () => {
  it('preserves EDIFACT 802 as one month and only emits QTY+136 as billable energy', () => {
    const parsed = parseE66(MONTHLY_E66_BILLING_PAYLOAD)
    expect(parsed.transactions).toHaveLength(1)
    expect(parsed.transactions[0]?.resolution).toBe('1')
    expect(parsed.transactions[0]?.resolutionFormat).toBe('802')

    const observations = parseE66Observations(MONTHLY_E66_BILLING_PAYLOAD)
    expect(observations).toHaveLength(1)
    expect(observations[0]).toMatchObject({
      quantity: 1000,
      qualityStatus: null,
      measurementResolution: 'P1M',
      meteringPointExternalId: '735999260731000007',
      gridAreaId: 'TES',
      periodStart: '2026-06-30T22:00:00.000Z',
      periodEnd: '2026-07-31T22:00:00.000Z',
      sourceOrder: 2,
    })
  })

  it('normalizes the dedicated billing ingest to monthly resolution without treating register reads as kWh', async () => {
    const result = await ingestUtiltsE66MeteringValues({
      companyId: '11111111-1111-4111-8111-111111111111',
      meteringPointId: '22222222-2222-4222-8222-222222222222',
      utiltsMessageId: '33333333-3333-4333-8333-333333333333',
      rawPayload: MONTHLY_E66_BILLING_PAYLOAD,
      persist: false,
    })

    expect(result.normalized.resolution).toBe('P1M')
    expect(result.normalized.values).toHaveLength(1)
    expect(result.normalized.values[0]?.quantity).toBe(1000)
    expect(result.normalized.values[0]?.quality).toBe('measured')
    expect(result.gaps).toEqual([])
  })

  it('feeds the real inbound persistence extractor exactly one 1000 kWh July row', () => {
    const message = runtimeMessage()
    const runtime = runUtiltsRuntimeForMessage(message, { referenceDate: '2026-08-31' })
    const series = flattenUtiltsTransactionSeries(runtime.normalizedPayload, message)

    expect(runtime.validation.classification).toBe('accepted')
    expect(runtime.validation.issues.some((issue) => issue.code === 'UTILTS_E66_ENERGY_ONLY_WITHOUT_METER_READING')).toBe(false)
    expect(runtime.normalizedPayload.resolution).toBe('P1M')
    expect(runtime.normalizedPayload.edifactTimezoneOffset).toBe('+0200')
    expect(series).toHaveLength(1)
    expect(series[0]).toMatchObject({
      quantity: 1000,
      periodStart: '2026-06-30T22:00:00.000Z',
      periodEnd: '2026-07-31T22:00:00.000Z',
    })
  })

  it('does not reject the 802 monthly structure with a minute-based interval-count error', () => {
    const result = runUtiltsRuntimeForMessage(runtimeMessage(), { referenceDate: '2026-08-31' })
    expect(result.validation.issues.some((issue) => issue.code === 'UTILTS_DST_INTERVAL_COUNT_MISMATCH')).toBe(false)
    expect(result.validation.issues.some((issue) => issue.code === 'UTILTS_E66_OBSERVATION_COUNT_MISMATCH')).toBe(false)
    expect(result.validation.classification).toBe('accepted')
  })

  it('uses QTY+220 as meter readings and rejects a real reading/energy mismatch', () => {
    const mismatched = MONTHLY_E66_BILLING_PAYLOAD.replace("QTY+220:11000'", "QTY+220:11001'")
    const result = runUtiltsRuntimeForMessage(runtimeMessage(mismatched), { referenceDate: '2026-08-31' })

    expect(result.validation.classification).toBe('functional_rejected')
    expect(result.validation.issues.some((issue) => issue.code === 'UTILTS_E66_METER_READING_ENERGY_MISMATCH' && issue.utiltsErrCode === 'E19')).toBe(true)
  })

  it('does not report a functional rejection for a guide-invalid transaction with a reading mismatch', () => {
    const invalid = recountEdifactUnt(MONTHLY_E66_BILLING_PAYLOAD
      .replace("MEA+AAZ++KWH'", '')
      .replace("QTY+220:11000'", "QTY+220:11001'"))
    const result = runUtiltsRuntimeForMessage(runtimeMessage(invalid), { referenceDate: '2026-08-31' })

    expect(result.validation.issues.some((issue) => issue.kind === 'application' && issue.severity === 'error')).toBe(true)
    expect(result.transactionDispositions[0]?.disposition).toBe('guide_rejected')
    expect(result.transactionDispositions[0]?.responseType).toBe('negative_aperak')
    expect(result.validation.issues.filter((issue) => issue.kind === 'functional' && issue.severity === 'error')).toEqual([])
    expect(result.ackPlan.utiltsErrDetails).toEqual([])
  })

  it('builds missing-values by removing billable QTY+136 rather than register evidence', () => {
    const plan = materializeTestCenterScenario(MONTHLY_E66_BILLING_PAYLOAD, 'missing_values')
    const payload = plan.runs[0]?.rawEdifact ?? ''
    expect(payload).not.toContain("QTY+136:1000'")
    expect(payload).toContain("QTY+220:10000'")
    expect(payload).toContain("QTY+220:11000'")
  })

  it('builds correction by changing QTY+136 and matching final QTY+220, preserving E66 processability', () => {
    const plan = materializeTestCenterScenario(MONTHLY_E66_BILLING_PAYLOAD, 'correction')
    const corrected = plan.runs[1]?.rawEdifact ?? ''
    expect(corrected).toContain("QTY+136:1001'")
    expect(corrected).toContain("QTY+220:10000'")
    expect(corrected).toContain("QTY+220:11001'")
    expect(corrected).toContain("UNH+2+UTILTS:D:02B:UN:E5SE5A'")
    expect(corrected).toContain("UNT+35+2'")
    expect(corrected).toContain('260831181101C')
    expect(corrected).toContain('GRIDEX2607E66MSG001C')
    expect(corrected).toContain("IDE+24+GRIDEX2607E66001'")

    const result = runUtiltsRuntimeForMessage(runtimeMessage(corrected), { referenceDate: '2026-08-31' })
    expect(result.validation.classification).toBe('accepted')
    const series = flattenUtiltsTransactionSeries(result.normalizedPayload, runtimeMessage(corrected))
    expect(series).toHaveLength(1)
    expect(series[0]?.quantity).toBe(1001)
  })
})

it.each([
  ["QTY+136:1000'STS+8+56'", 'estimated', 1000],
  ["QTY+136:NULL'STS+8+46'", 'missing', null],
] as const)('normalizes monthly E66 %s without losing the source status', async (value, quality, quantity) => {
  const rawPayload = MONTHLY_E66_BILLING_PAYLOAD.replace("QTY+136:1000'", value).replace('UNT+35+', 'UNT+36+')
  const result = await ingestUtiltsE66MeteringValues({
    companyId: '11111111-1111-4111-8111-111111111111',
    meteringPointId: '22222222-2222-4222-8222-222222222222',
    utiltsMessageId: '33333333-3333-4333-8333-333333333333',
    rawPayload,
    persist: false,
  })
  expect(result.normalized.values).toMatchObject([{ quality, quantity }])
  expect(parseE66Observations(rawPayload)[0].qualityStatus).toBe(quality === 'estimated' ? '56' : '46')
})

describe('qualified E66 inbound extensions', () => {
  const withRef = recountEdifactUnt(MONTHLY_E66_BILLING_PAYLOAD.replace("SEQ++3'", "SEQ++3'RFF+AES:123:7'"))
  it.each([
    withRef,
    withRef.replace('LIN+++', 'LIN+1++'),
    withRef.replace('MEA+AAZ++KWH', 'MEA+AAZ++KWH:1'),
  ])('preserves used fields with directory-valid unused data %#', raw => {
    expect(parseE66Observations(raw)).toMatchObject([{ registerCode: '123', unit: 'KWH', quantity: 1000 }])
  })
  it.each([
    withRef.replace('E5SE5A', 'OTHER'),
    withRef.replace('UNOC:3', 'UNOC:4'),
    withRef.replace('AES:123:7', 'AES:123:7:1:2:3'),
    withRef.replace('AES:123:7', 'AES::7'),
    withRef.replace('8716867000030', '8716867000047'),
    withRef.replace(':::9', ':::8'),
    withRef.replace('MEA+AAZ', 'MEA+AAA'),
  ])('does not relax identity, syntax or used data %#', raw => {
    expect(() => parseE66Observations(raw)).toThrow(/utilts_(observation_reference_ambiguous|energy_product_unsupported|quantity_unit_unsupported)/)
  })
})

it.each([
  ['LOC+239+TES:SVK:260', 'LOC+239+TES:SVK:260:EXTRA'],
  ['LIN+++', 'LIN+1++'],
  ['MEA+AAZ++KWH', 'MEA+AAZ++KWH:1'],
] as const)('qualifies %s independently of RFF and requires the original directory', (source, extended) => {
  const raw = MONTHLY_E66_BILLING_PAYLOAD.replace(source, extended)
  expect(parseE66Observations(raw)).toMatchObject([{ gridAreaId: 'TES', quantity: 1000, unit: 'KWH' }])
  expect(() => parseE66Observations(raw.replace('UNOC:3', 'UNOC:4'))).toThrow(/utilts_.*_(ambiguous|unsupported)/)
})

it.each([
  ['LOC+239+TES:SVK:260', 'LOC+239+TES:SVK:261'],
  ['LOC+239+TES:SVK:260', "LOC+239+TES:SVK:260'LOC+239+ABC:SVK:260"],
  ['LOC+172+735999260731000007::9', 'LOC+172+735999260731000007::8'],
  ['LOC+172+735999260731000007::9', 'LOC+172+73599926073100000::9'],
] as const)('rejects invalid or conflicting E66 location %s', (source, invalid) => {
  const raw = recountEdifactUnt(MONTHLY_E66_BILLING_PAYLOAD.replace(source, invalid))
  expect(() => parseE66Observations(raw)).toThrow('utilts_location_scope_ambiguous')
})

describe('E66 declared calendar volumes', () => {
  const volume = (period: string, resolution = '1:802') => MONTHLY_E66_BILLING_PAYLOAD
    .replace('202607010000202608010000', period).replace('DTM+354:1:802', 'DTM+354:' + resolution)
  it.each(['1:802', '1:801'])('uses declared boundaries for a shortened %s period', resolution => {
    const raw = volume('202607140000202607200000', resolution)
    expect(parseE66Observations(raw)).toMatchObject([{
      periodStart: '2026-07-13T22:00:00.000Z', periodEnd: '2026-07-19T22:00:00.000Z',
      timestamp: '2026-07-19T22:00:00.000Z', quantity: 1000,
    }])
  })
  it.each([
    volume('202607140000202608020000'),
    volume('202607200000202607140000'),
    volume('202602300000202603010000'),
    recountEdifactUnt(MONTHLY_E66_BILLING_PAYLOAD.replace("QTY+136:1000'", "QTY+136:1000'QTY+136:2'")),
    recountEdifactUnt(MONTHLY_E66_BILLING_PAYLOAD.replace("DTM+324:", "DTM+324:202607010000202608010000:719'DTM+324:")),
  ])('rejects invalid calendar scope %#', raw => {
    expect(() => parseE66Observations(raw)).toThrow('utilts_energy_period_scope_unavailable')
  })
})

import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { buildUtiltsTransactionPersistencePayload, prepareUtiltsPersistenceRpcArguments } from '@/lib/ediel/utilts/transactionPersistence'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
const tx = 'GRIDEX2607E66001'
const point = '735999260731000007'

describe('FK-U-F-056-1-08/E66 F245 calendar volumes through the RPC boundary', () => {
  async function prepare(format: string, end: string, replacement?: string) {
    const message = observationHandoffMessage(end.startsWith('2028') ? '2028-08-20' : '2027-10-20')
    const rawPayload = message.raw_payload!.replaceAll('202608010000', end).replace('1:802', '1:' + format)
    message.raw_payload = rawPayload
    const runtime = runUtiltsRuntimeForMessage(message)
    expect(runtime.transactionDispositions.map(item => item.disposition), JSON.stringify(runtime.transactionDispositions)).toEqual(['accepted'])
    const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
    const matches = [{ ...fallback, transactionReference: tx, externalMeteringPointId: point,
      externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
    if (replacement) message.raw_payload = rawPayload.replace('136:500', replacement)
    const contracts = await prepareUtiltsConsumptionContracts({
      message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, dataRequest: null,
      fallback, allowConsumption: true,
    })
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions, matches, rawPayload,
    })
    return { actorUserId: '11111111-1111-4111-8111-111111111111', companyId: message.company_id!,
      sourceMessageId: message.id, environment: message.environment, messageCode: 'E66', rawPayload, transactions, contracts }
  }

  it.each([
    ['802', '202607180000', '2026-07-17T22:00:00.000Z'],
    ['802', '202608010000', '2026-07-31T22:00:00.000Z'],
    ['801', '202608010000', '2026-07-31T22:00:00.000Z'],
    ['801', '202707010000', '2027-06-30T22:00:00.000Z'],
    ['801', '202709010000', '2027-08-31T22:00:00.000Z'],
    ['801', '202807010000', '2028-06-30T22:00:00.000Z'],
  ])('binds one 1:%s volume to its own DTM+324 ending %s', async (format, end, periodEnd) => {
    const input = await prepare(format, end)
    expect(input.contracts[0].observations[0].periodEnd).toBe(periodEnd)
    const { p_transactions } = prepareUtiltsPersistenceRpcArguments(input)
    const periodStart = '2026-06-30T22:00:00.000Z'
    expect(p_transactions).toMatchObject([{ transactionId: tx, periodStart, periodEnd,
      consumptionContract: { metering: { capability: 'write', meteringPointId: 'point' },
        observations: [{ sourceOrdinal: 2, periodStart, periodEnd, readAt: periodEnd, resolution: format === '801' ? 'P1Y' : 'P1M' }] },
    }])
  })

  it.each(['periodStart', 'periodEnd', 'readAt'] as const)('rejects a shifted %s before the RPC', async field => {
    const input = await prepare('802', '202608010000')
    input.contracts[0].observations[0][field] = '2026-07-17T22:00:00.000Z'
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('observation_interval_unresolved')
  })

  it('rechecks the original before preparing a calendar volume from accepted facts', async () => {
    await expect(prepare('802', '202608010000', '136:500.0')).rejects.toThrow('physical_quantity_precision')
  })

  it.each(['136:500', '220:10000'])('checks literal precision again before RPC for %s', async value => {
    const input = await prepare('802', '202608010000')
    input.rawPayload = input.rawPayload.replace(value, value + '.0')
    const quantity = input.transactions[0].quantities.find(q => q.raw.includes(value))!
    quantity.raw = quantity.raw.replace(value, value + '.0')
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('physical_quantity_precision')
  })

  it('rejects a changed message identity on the original prepared contract', async () => {
    const input = await prepare('802', '202608010000')
    input.rawPayload = input.rawPayload.replace('UTILTS:D:02B:UN:E5SE5A', 'UTILTS:D:02B:UN:UNKNOWN')
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('prepared_contract_scope')
  })

  it.each(['', 'UNH+1+UTILTS:D:02B:UN:UNKNOWN', 'UNH+1+UTILTS:D:08A:UN:S2'])('rejects a copied projection with replaced UNH [%s]', async header => {
    const input = await prepare('802', '202608010000')
    input.contracts = structuredClone(input.contracts)
    input.contracts[0].guideRevision = '25-A-4'
    input.rawPayload = input.rawPayload.replace(/UNH[^']*'/, header ? header + "'" : '')
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('prepared_contract_scope')
  })

  it.each(['company', 'environment', 'revision', 'copied revision', 'wire product', 'projected product', 'wire quality', 'projected quality', 'wire quantity', 'wire unit'])('binds %s to the physical energy row on replay', async change => {
    const input = await prepare('802', '202608010000')
    const volume = input.contracts[0].observations[0]
    if (change === 'company') input.companyId = 'tenant-b'
    if (change === 'environment') input.contracts[0].environment = 'production'
    if (change === 'revision' || change === 'copied revision') {
      if (change === 'copied revision') input.contracts = structuredClone(input.contracts)
      input.contracts[0].guideRevision = '25-A-4'
      input.rawPayload = input.rawPayload.replace('8716867000030', '8716867000047')
    }
    if (change === 'wire product') input.rawPayload = input.rawPayload.replace('8716867000030', '8716867000047')
    if (change === 'projected product') volume.productCode = '8716867000047'
    if (change === 'wire quality') input.rawPayload = recountEdifactUnt(input.rawPayload.replace("QTY+136:500'", "QTY+136:500'STS+8+21'"))
    if (change === 'projected quality') volume.quality = '21'
    if (change === 'wire quantity') input.rawPayload = input.rawPayload.replace('QTY+136:500', 'QTY+136:501')
    if (change === 'wire unit') input.rawPayload = input.rawPayload.replace('MEA+AAZ++KWH', 'MEA+AAZ++K3')
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('utilts_consumption_binding_conflict')
  })

  it.each(['wire', 'contract', 'both', 'meter', 'customer', 'point', 'external point', 'grid'])('rejects changed E66 binding before RPC (%s)', async change => {
    const input = await prepare('802', '202608010000')
    const contract = input.contracts[0]
    expect(contract.observations[0].registerCode).toBeNull()
    if (change === 'wire' || change === 'both')
      input.rawPayload = recountEdifactUnt(input.rawPayload.replace("SEQ++3'", "SEQ++3'RFF+AES:102'"))
    if (change === 'contract' || change === 'both') contract.observations[0].registerCode = '102'
    if (change === 'meter') input.rawPayload = input.rawPayload.replace('M-GRIDEX-2607-01', 'M-GRIDEX-2607-02')
    if (change === 'point') input.transactions[0].meteringPointId = 'other-point'
    if (change === 'external point') input.transactions[0].externalMeteringPointId = '735999260731000008'
    if (change === 'grid') input.transactions[0].gridAreaId = 'AAA'
    if (change === 'customer') contract.metering.customerId = 'other-customer'
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('utilts_consumption_binding_conflict')
  })

  it('detaches an accepted E66 write from subsequent customer changes', async () => {
    const input = await prepare('802', '202608010000')
    const args = prepareUtiltsPersistenceRpcArguments(input)
    input.contracts[0].metering.customerId = 'other-customer'
    input.transactions[0].issueCodes.push('changed-after-preparation')
    expect(args.p_transactions[0].issueCodes).not.toContain('changed-after-preparation')
    expect(args.p_transactions[0].consumptionContract.metering.customerId).toBe('customer')
  })

  it.each(['before sequence', 'extra energy', 'reading ordinal', 'duplicate offset'])('rejects changed source before RPC (%s)', async change => {
    const input = await prepare('802', '202608010000')
    if (change === 'before sequence') input.rawPayload = recountEdifactUnt(input.rawPayload.replace('SEQ++1', "QTY+136:500'SEQ++1"))
    if (change === 'extra energy') input.rawPayload = recountEdifactUnt(input.rawPayload.replace("QTY+136:500'", "QTY+136:500'QTY+136:500'"))
    if (change === 'reading ordinal') input.contracts[0].observations[0].sourceOrdinal = 0
    if (change === 'duplicate offset') input.rawPayload = recountEdifactUnt(input.rawPayload.replace("DTM+735:?+0200:406'", "DTM+735:?+0200:406'DTM+735:?+0200:406'"))
    expect(() => prepareUtiltsPersistenceRpcArguments(input)).toThrow('observation_interval_unresolved')
  })
})

import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'

describe('E66 outbound SG5 and SG8 controls', () => {
  const raw = observationHandoffMessage('2026-10-21').raw_payload!.replace(/[\r\n]/g, '')
  function holds(rawPayload: string, mode: 'send' | 'parse' = 'send') {
    return preflightEdielPayload({ rawPayload, messageStandard: 'edifact', mode }).issues
      .filter(issue => issue.severity === 'error').map(issue => issue.code)
  }

  it.each([
    ['8716867000030', '8716867000016', 'UTILTS_OUTBOUND_E66_PRODUCT_INVALID'],
    ['MEA+AAZ++KWH', 'MEA+AAZ++K3', 'UTILTS_OUTBOUND_E66_UNIT_INVALID'],
    ['RFF+MG:', 'RFF+AES:', 'UTILTS_OUTBOUND_OBSERVATION_REFERENCE_INVALID'],
    ['QTY+136:500', 'QTY+136:500:KWH', 'UTILTS_QUANTITY_UNIT_NOT_USED'],
    ['RFF+MG:', 'RFF+ZZZ:', 'UTILTS_OUTBOUND_READING_METER_UNRESOLVED'],
  ])('holds %s only on dispatch', (before, after, code) => {
    const changed = raw.replace(before, after)
    expect(holds(raw)).not.toContain(code)
    expect(holds(changed, 'parse')).not.toContain(code)
    expect(holds(changed)).toContain(code)
  })
  it('accepts a reactive unit only on the matching energy product', () => {
    const reactive = raw.replace('8716867000030', '8716867000047')
    expect(holds(reactive)).toContain('UTILTS_OUTBOUND_E66_UNIT_INVALID')
    expect(holds(reactive.replace('MEA+AAZ++KWH', 'MEA+AAZ++K3'))).not.toContain('UTILTS_OUTBOUND_E66_UNIT_INVALID')
  })
  it('requires the meter on the first reading of each register only', () => {
    const code = 'UTILTS_OUTBOUND_READING_METER_UNRESOLVED'
    const second = "SEQ++2'RFF+AES:101'"
    const changed = raw.replace(second, "SEQ++2'RFF+AES:102'")
    expect(holds(changed)).toContain(code)
    const withMeter = (payload: string) => recountEdifactUnt(payload.replace('QTY+220:11000', "RFF+MG:M-02'QTY+220:11000"))
    expect(holds(withMeter(raw))).toContain(code)
    expect(holds(withMeter(changed))).not.toContain(code)
  })

  it('binds peak demand to its own active power product and kW unit', () => {
    const peak = recountEdifactUnt(raw.slice(0, raw.indexOf('SEQ++1')) + "SEQ++1'QTY+42:5'" + raw.slice(raw.indexOf('UNT+')))
    expect(holds(peak)).toContain('UTILTS_OUTBOUND_E66_PRODUCT_INVALID')
    const power = peak.replace('8716867000030', '8716867000016')
    expect(holds(power)).toContain('UTILTS_OUTBOUND_E66_UNIT_INVALID')
    const codes = holds(power.replace('MEA+AAZ++KWH', 'MEA+AAZ++KWT'))
    expect(codes).not.toContain('UTILTS_OUTBOUND_E66_PRODUCT_INVALID')
    expect(codes).not.toContain('UTILTS_OUTBOUND_E66_UNIT_INVALID')
  })
})

describe('E66 F508 / F521 – resolution belongs to the energy series of each IDE', () => {
  const raw = MONTHLY_E66_BILLING_PAYLOAD.replace("DTM+354:1:802'", '')
  const header = raw.slice(0, raw.indexOf('IDE+24'))
  const energy = raw.slice(raw.indexOf('IDE+24'), raw.indexOf('SEQ++1'))
  const power = energy.replace('8716867000030', '8716867000016').replace('KWH', 'KWT')
  const peak = power + "SEQ++1'QTY+42:5'"
  const volume = energy.replace('GRIDEX2607E66001', 'GRIDEX2607E66002') + "SEQ++1'QTY+136:10'"

  it.each([
    [peak, 0],
    [peak + "SEQ++2'QTY+42:6'", 0],
    [volume, 1],
    [peak + volume, 1],
    [volume + peak, 1],
    [peak + "SEQ++2'QTY+136:10'", 1],
    [energy, 1],
  ] as const)('checks resolution within the physical transaction %#', (body, expected) => {
    const wire = recountEdifactUnt(header + body + raw.slice(raw.indexOf('UNT+')))
    const result = runUtiltsRuntimeForMessage(runtimeMessage(wire), { referenceDate: '2026-08-31' })
    expect(result.facts.transactions).toHaveLength(body.split('IDE+24').length - 1)
    const missing = result.validation.issues.filter(issue => issue.code === 'UTILTS_PROFILE_RESOLUTION_MISSING')
    expect(missing).toHaveLength(expected)
    if (expected) expect(missing[0]).toMatchObject({
      aperakFieldCode: '508',
      referenceNumber: body.includes(volume) ? 'GRIDEX2607E66002' : 'GRIDEX2607E66001',
    })
  })
})

import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

import { runUtiltsRuntimeForMessage as validateIntervals } from '@/lib/ediel/utiltsEngine.part-1'

describe('E66 interval and original reference scope', () => {
  it.each(['DDQ', 'DGI'])('excludes pure maximum demand from E87 for %s', role => {
    const message = energyHandoffMessage('2026-10-21')
    message.application_reference = message.application_reference!.replace('DDQ', role)
    const raw = message.raw_payload!.replaceAll('DDQ', role).replace('E88', role === 'DGI' ? 'E23' : 'E88').replace('202607010015', '202607010030')
      .replace('202607010020', '202607010035').replace("STS+7++21::260'", '')
    const run = (text: string) => {
      const input = { ...message, raw_payload: recountEdifactUnt(text) }
      return role === 'DDQ' ? runUtiltsRuntimeForMessage(input) : validateIntervals(input)
    }
    expect(run(raw).ackPlan.utiltsErrCodes).toContain('E87')
    const peak = raw.replace('136:500', '42:5').replace('8716867000030', '8716867000016').replace('KWH', 'KWT')
    expect(run(peak).ackPlan.utiltsErrCodes).not.toContain('E87')
  })

  for (const role of ['DDQ', 'DGI']) for (const first of [true, false]) {
    it.each(['AES', 'MG'])('reports the supplied SG8 %s qualifier for ' + role + ', first=' + first, qualifier => {
      const message = observationHandoffMessage('2026-10-21')
      message.application_reference = message.application_reference!.replace('DDQ', role)
      const raw = message.raw_payload!.replaceAll('DDQ', role).replace('E88', role === 'DGI' ? 'E23' : 'E88')
      const start = raw.indexOf('IDE+24'), end = raw.indexOf('UNT+')
      const source = raw.slice(start, end)
      const bad = source.replace('RFF+' + qualifier + ':', 'RFF+ZZZ:')
      const good = source.replace(tx, 'GOOD').replace(point, '735999260731000014')
      message.raw_payload = recountEdifactUnt(raw.slice(0, start) + (first ? bad + good : good + bad) + raw.slice(end))
      const original = tokenizeEdifact(message.raw_payload).segments.find(segment => segment.raw.startsWith('RFF+ZZZ:'))!
      // Test the physical guide independently of the DGI agreement decision.
      const runtime = runUtiltsRuntimeForMessage(message, { guideOnly: role === 'DGI' })
      const rejected = first ? 0 : 1
      expect(runtime.transactionDispositions[1 - rejected]).toMatchObject({ transactionId: 'GOOD', disposition: 'accepted' })
      expect(runtime.transactionDispositions[rejected]).toMatchObject({ transactionId: tx, disposition: 'guide_rejected', responseType: 'negative_aperak' })
      expect(runtime.validation.issues).toContainEqual(expect.objectContaining({
        aperakErcCode: '42', referenceNumber: tx, aperakFieldCode: 'RFF/1153',
        aperakInvalidOccurrence: { segmentIndex: original.index, elementIndex: 1, componentIndex: 0 },
      }))
      expect(runtime.ackPlan.aperakApplicationErrors).toMatchObject([{ ercCode: '42', referenceNumber: tx,
        referenceQualifier: 'ACW', fieldCode: 'RFF/1153', text: expect.stringContaining('ZZZ') }])
      expect(runtime.ackPlan.shouldSendUtiltsErr).toBe(false)
    })
  }
})

import { rebuildUtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'

describe('E66 F516 and F520 – status belongs to its physical quantity', () => {
  function fixture(location: string, body: string) {
    const message = energyHandoffMessage('2026-10-21')
    const raw = message.raw_payload!.replace('LOC+172+', 'LOC+' + location + '+')
      .replace('202607010015', '202607010030').replace('202607010020', '202607010035')
    message.raw_payload = recountEdifactUnt(raw.slice(0, raw.indexOf('SEQ++1')) + body + raw.slice(raw.indexOf('UNT+')))
    return message
  }
  for (const location of ['172', '175']) {
    it.each([
      "SEQ++1'QTY+136:NULL'STS+8+46'SEQ++2'QTY+136:0'",
      "SEQ++1'QTY+136:9'SEQ++2'QTY+136:NULL'STS+8+46'",
    ])('keeps missing and numeric energy distinct at LOC+' + location + ' case %#', body => {
      const result = runUtiltsRuntimeForMessage(fixture(location, body))
      expect(result.ackPlan.utiltsErrCodes).not.toContain('E90')
      expect(result.transactionDispositions).toMatchObject([{ disposition: 'accepted', responseType: 'positive_aperak' }])
    })
    it.each(['0', '5'])('holds contradictory quantity %s at LOC+' + location + ' even after rebuilding the ACK', value => {
      const message = fixture(location, "SEQ++1'QTY+136:" + value + "'STS+8+46'SEQ++2'QTY+136:9'")
      const result = runUtiltsRuntimeForMessage(message)
      const rebuilt = rebuildUtiltsRuntimeResult({ message, result, issues: result.validation.issues.map(issue => ({ ...issue })) })
      for (const runtime of [result, rebuilt, runUtiltsRuntimeForMessage(message, { guideOnly: true })]) {
        expect(runtime.ackPlan.utiltsErrCodes).not.toContain('E90')
        expect(runtime.ackPlan.shouldSendAperak).toBe(false)
        expect(runtime.transactionDispositions).toMatchObject([{ transactionId: tx, disposition: 'internal_review',
          responseType: 'none', issueCodes: expect.arrayContaining(['UTILTS_E66_MISSING_STATUS_WITH_VALUE']) }])
      }
    })
  }
  it('prevents conflicting quantities from reaching either consumption sink', async () => {
    const message = fixture('172', "SEQ++1'QTY+136:0'STS+8+46'SEQ++2'QTY+136:9'")
    const policy = resolveCanonicalMessagePolicy(message)!
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
    const contracts = await prepareUtiltsConsumptionContracts({
      message, runtime, policy, dataRequest: null, fallback, allowConsumption: true,
      matches: [{ ...fallback, transactionReference: tx, externalMeteringPointId: point,
        externalGridAreaId: 'TES', matchStatus: 'matched' }],
    })
    expect(contracts).toMatchObject([{ transactionId: tx, observations: [], metering: { capability: 'skip' },
      billing: { capability: 'skip' }, billingContributionOrdinals: [] }])
  })
  it('retains negative APERAK for repeated quality ahead of a local quality hold', () => {
    const message = fixture('172', "SEQ++1'QTY+136:0'STS+8+46'STS+8+56'SEQ++2'QTY+136:9'")
    const runtime = runUtiltsRuntimeForMessage(message)
    expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'guide_rejected', responseType: 'negative_aperak' }])
    expect(runtime.ackPlan.aperakApplicationErrors).toContainEqual(expect.objectContaining({ fieldCode: '520' }))
    expect(runtime.ackPlan.utiltsErrCodes).not.toContain('E90')
  })
  it('keeps an independent IDE eligible for its own disposition', () => {
    const message = fixture('172', "SEQ++1'QTY+136:5'STS+8+46'SEQ++2'QTY+136:9'")
    const raw = message.raw_payload!
    const good = raw.slice(raw.indexOf('IDE+24'), raw.indexOf('UNT+')).replace(tx, 'GOOD')
      .replace(point, '735999260731000014').replace("STS+8+46'", '')
    message.raw_payload = recountEdifactUnt(raw.replace('UNT+', good + 'UNT+'))
    const result = runUtiltsRuntimeForMessage(message)
    expect(result.transactionDispositions).toMatchObject([
      { transactionId: tx, disposition: 'internal_review', responseType: 'none' },
      { transactionId: 'GOOD', disposition: 'accepted', responseType: 'positive_aperak' },
    ])
  })
})

import { supabaseService } from '@/lib/supabase/service'

describe('E66 tenant and point attribution during consumption preparation', () => {
  it.each(['ambiguous', 'missing', 'unowned', 'unique'] as const)('keeps the original unique-match requirement for %s lookup', async mode => {
    const message = observationHandoffMessage('2026-10-21')
    const runtime = runUtiltsRuntimeForMessage(message)
    const fallback = { customerId: 'other-customer', siteId: 'other-site', meteringPointId: 'other-point', gridOwnerId: 'other-grid' }
    const ids = mode === 'ambiguous' ? ['p1', 'p2'] : mode === 'missing' ? [] : ['p1']
    const from = vi.spyOn(supabaseService, 'from').mockImplementation(((table: string) => {
      const filters = new Map<string, string>()
      const query = {
        select: () => query,
        eq: (field: string, value: string) => { filters.set(field, value); return query },
        or: (filter: string) => { expect(filter).toContain('meter_point_id.eq.' + point); return query },
        limit: async () => {
          expect(filters.get('company_id')).toBe(message.company_id)
          return { data: ids.map(id => ({ id })), error: null }
        },
        maybeSingle: async () => {
          expect(filters.get('company_id')).toBe(message.company_id)
          expect(filters.get('id')).toBe(table === 'metering_points' ? 'p1' : 'site1')
          return { data: table === 'metering_points'
            ? { site_id: mode === 'unowned' ? null : 'site1', grid_owner_id: null }
            : { customer_id: 'customer1' }, error: null }
        },
      }
      return query
    }) as unknown as typeof supabaseService.from)
    try {
      const [contract] = await prepareUtiltsConsumptionContracts({
        message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches: [], dataRequest: null,
        fallback, allowConsumption: true,
      })
      expect(contract.observations).toHaveLength(1)
      expect(contract.metering).toMatchObject({
        capability: mode === 'unique' ? 'write' : 'skip',
        meteringPointId: ids.length === 1 ? 'p1' : null,
        customerId: mode === 'unique' ? 'customer1' : null,
        siteId: mode === 'unique' ? 'site1' : null,
        customerSiteId: mode === 'unique' ? 'site1' : null,
        gridOwnerId: null,
      })
      expect(from).toHaveBeenCalledTimes(mode === 'unique' ? 3 : mode === 'unowned' ? 2 : 1)
    } finally { from.mockRestore() }
  })
})

it.each(['valid', 'point', 'customer', 'site', 'company', 'fallback', 'no sent period', 'grid owner'] as const)('checks the %s E66 billing link against the matched IDE', async mode => {
  const { supabaseService } = await import('@/lib/supabase/service')
  const rpc = vi.spyOn(supabaseService, 'rpc').mockImplementation((async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe('gridex_metering_supply_period_match_v1')
    expect(args).toEqual({ p_company_id: message.company_id, p_metering_point_id: 'point',
      p_start: '2026-06-30T22:00:00.000Z', p_end: '2026-07-31T22:00:00.000Z' })
    return { data: { status: 'matched', customerId: 'customer', supplyPeriodId: 'period' }, error: null }
  }) as unknown as typeof supabaseService.rpc)
  onTestFinished(() => rpc.mockRestore())
  const message = observationHandoffMessage('2026-10-21')
  const runtime = runUtiltsRuntimeForMessage(message)
  const owner = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'grid' }
  const matches = [{ ...owner, transactionReference: tx, externalMeteringPointId: point, externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
  const dataRequest = {
    id: 'request', request_scope: 'billing_underlay', company_id: mode === 'company' ? 'other' : message.company_id,
    customer_id: mode === 'customer' ? 'other' : owner.customerId, metering_point_id: mode === 'point' ? 'other' : owner.meteringPointId,
    site_id: mode === 'site' ? 'other' : owner.siteId, grid_owner_id: mode === 'grid owner' ? 'other' : owner.gridOwnerId,
  } as import('@/lib/cis/types').GridOwnerDataRequestRow
  const prepared = prepareUtiltsConsumptionContracts({
    message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, dataRequest,
    fallback: mode === 'fallback' ? { ...owner, customerId: 'other' } : owner, allowConsumption: true,
    sentRequestPeriod: mode === 'no sent period' ? null : { from: '2026-06-30T22:00:00.000Z', until: '2026-07-31T22:00:00.000Z' },
  })
  if (mode === 'valid' || mode === 'no sent period') {
    const contracts = await prepared
    const rawPayload = message.raw_payload!
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions, matches, rawPayload,
    })
    const write = () => prepareUtiltsPersistenceRpcArguments({
      actorUserId: '11111111-1111-4111-8111-111111111111', companyId: message.company_id!,
      sourceMessageId: message.id, environment: message.environment, messageCode: 'E66', rawPayload, transactions, contracts,
    })
    if (mode === 'no sent period') expect(write).toThrow('prepared_contract_scope')
    else expect(write().p_transactions[0].consumptionContract.billing).toMatchObject({ capability: 'write', customerId: owner.customerId })
  } else await expect(prepared).rejects.toThrow(mode === 'grid owner' ? 'utilts_partial_request_scope_conflict' : 'identity_unsupported')
})

it.each([
  ["RFF+AES:202'", 'NULL'], ['', 'NULL'], ["RFF+AES:202'", '500'], ['', '500'],
])('preserves both E66 quarters through RPC when AES 201 is followed by %s and the first value is %s', async (ref, first) => {
  const message = energyHandoffMessage('2026-10-15')
  const lines = message.raw_payload!.split('\n')
  const header = lines.slice(0, lines.findIndex(line => line.startsWith('SEQ+'))).map(line => line
    .replace('202607010015:719', '202607010030:719')
    .replace('202607010020:203', '202607010040:203'))
  const detail = [
    "SEQ++1'", "RFF+AES:201'", `QTY+136:${first}'`, first === 'NULL' ? "STS+8+46'" : "STS+8+21'",
    "SEQ++2'", ref, "QTY+136:0'", "STS+8+21'",
  ]
  const rawPayload = recountEdifactUnt([...header, ...detail.filter(Boolean), "UNT+0+1'", lines[lines.length - 1]].join('\n'))
  message.raw_payload = rawPayload
  const runtime = runUtiltsRuntimeForMessage(message)
  expect(runtime.transactionDispositions).toMatchObject([{ disposition: 'accepted' }])
  const fallback = { customerId: 'customer', siteId: 'site', meteringPointId: 'point', gridOwnerId: 'owner' }
  const matches = [{ ...fallback, transactionReference: tx, externalMeteringPointId: point,
    externalGridAreaId: 'TES', matchStatus: 'matched' as const }]
  const contracts = await prepareUtiltsConsumptionContracts({
    message, runtime, policy: resolveCanonicalMessagePolicy(message)!, matches, dataRequest: null,
    fallback, allowConsumption: true,
  })
  const transactions = buildUtiltsTransactionPersistencePayload({
    messageCode: 'E66', transactions: runtime.facts.transactions, dispositions: runtime.transactionDispositions, matches, rawPayload,
  })
  const command = prepareUtiltsPersistenceRpcArguments({
    actorUserId: '11111111-1111-4111-8111-111111111111', companyId: message.company_id!,
    sourceMessageId: message.id, environment: message.environment, messageCode: 'E66', rawPayload, transactions, contracts,
  })
  const starts = ['2026-06-30T22:00:00.000Z', '2026-06-30T22:15:00.000Z']
  expect(contracts[0].observations.map(o => o.periodStart)).toEqual(first === 'NULL' ? starts.slice(1) : starts)
  expect(command.p_transactions[0].quantities).toMatchObject(starts.map(readingAt => ({ readingAt })))
})
