// masterplan: U-03, AT-U-03, U-10, AT-U-10
import { describe, expect, it } from 'vitest'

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
