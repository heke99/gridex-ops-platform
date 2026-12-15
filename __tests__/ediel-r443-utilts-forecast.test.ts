import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import {
  validateUtiltsPersistenceResults,
  buildUtiltsTransactionPersistencePayload,
  prepareUtiltsPersistenceRpcArguments,
} from '@/lib/ediel/utilts/transactionPersistence'
import { ingestBoundUtiltsMetering, createBoundUtiltsBilling } from '@/lib/ediel/utilts/consumptionSinks'
import { bindingRpcRows } from './helpers/utiltsBoundFixture'

// U25 pp38,52,95,97. Example 4a (37.pdf p51) uses 56 in months 1 and 12,
// omitted in 2–4 and 11. Shift the period forward one year. Fill the omitted
// months synthetically. Identical 400s in 1 and 4 have different provenance.
const policy = resolveCanonicalEdielPolicy({
  family: 'UTILTS',
  messageCode: 'S02',
  direction: 'inbound',
  referenceDate: '2026-10-21',
  applicationReference: '23-DDQ-S02-S',
  mode: 'parse',
  associationAssignedCode: 'E5SE5A',
  selectedGuideRevision: '25-A-5',
})
const actorUserId = '20000000-0000-4000-8000-000000000001'
const volume = [400, 500, 300, 400, 0, 500, 300, 400, 500, 300, 350, 550]
function forecast(ownFirst: boolean, change: 'none' | 'missing' | 'duplicate' = 'none') {
  const source = s02PlanningFixture({ company: 'forecast-test', transactions: s02PlanningPair('clean', ownFirst) })
  if (!source.company_id) throw new Error('Missing forecast fixture company')
  const series = volume.flatMap((v, i) => [
    'SEQ++' + (i + 1) + "'",
    'QTY+135:' + v + "'",
    ...(i === 0 || i === 11 ? ["STS+8+56'"] : []),
    ...(i === 0 && change === 'duplicate' ? ["STS+8+56'"] : []),
  ])
  if (change === 'missing') series[series.indexOf("QTY+135:0'")] = "QTY+135:NULL'"
  const lines = source.raw_payload!.split('\n')
  const index = lines.indexOf("IDE+24+S02-OWN'")
  const pos = lines.indexOf("SEQ++1'", index)
  lines[lines.indexOf("DTM+324:202610010000202611010000:719'", index)] = "DTM+324:202611010000202711010000:719'"
  lines.splice(pos, 2, ...series)
  return { ...source, company_id: source.company_id, raw_payload: recountEdifactUnt(lines.join('\n')) }
}
function quality(rawPayload: string, at = '2026-10-21T11:00:00Z', selectedGuideRevision?: string) {
  return utiltsRegisterKontroll({ at, rawPayload, messageCode: 'S02', selectedGuideRevision }).s02ForecastQuality
}
const stamp = "DTM+597:202703010000:203'"
const missingStatus = "STS+8+46'"
function withStatus(first: boolean, segments: string) {
  return recountEdifactUnt(forecast(first, 'missing').raw_payload.replace("QTY+135:NULL'", "QTY+135:NULL'" + segments))
}
it('reviews only the physical NULL forecast and gives duplicate status precedence over position', () => {
  for (const first of [true, false]) {
    expect(quality(forecast(first).raw_payload)).toEqual([])
    for (const [segments, status] of [
      ['', 'missing'],
      ["QTY+135:12'" + missingStatus, 'missing'],
      ["SEQ++5'" + missingStatus, 'missing'],
      ["STS+8+56'", 'other'],
      ["STS+8+46 '", 'other'],
      ["STS+8+46:EXTRA'", 'other'],
      ["STS+8:EXTRA+46'", 'other'],
      ["STS+8+46+EXTRA'", 'other'],
      ["STS+8+56'" + stamp + missingStatus, 'ambiguous'],
      [missingStatus + missingStatus, 'ambiguous'],
    ]) {
      const raw = withStatus(first, segments)
      expect(quality(raw), segments).toMatchObject([
        { transactionIndex: first ? 0 : 1, transactionId: 'S02-OWN', observationIndex: 4, sequence: '5', status },
      ])
    }
  }
})
it('keeps repeated IDE labels separate and respects UNA release and component separators', () => {
  const raw = withStatus(false, stamp + missingStatus)
    .replace('S02-SIBLING', 'S02-OWN')
    .replace("QTY+135:222'", "QTY+135:NULL'")
  expect(quality(raw)).toMatchObject([
    { transactionIndex: 0, observationIndex: 0, status: 'missing' },
    { transactionIndex: 1, observationIndex: 4, status: 'own' },
  ])
  const custom =
    'UNA*;,! ~' +
    raw
      .slice(9)
      .replaceAll('?+', '@')
      .replaceAll("'", '~')
      .replaceAll('+', ';')
      .replaceAll(':', '*')
      .replaceAll('@', '+')
  expect(quality(custom)).toEqual(quality(raw))
  for (const invalid of ['STS;8;46 ', 'STS;8;46*EXTRA', 'STS;8*EXTRA;46', 'STS;8;46;EXTRA']) {
    expect(quality(custom.replace('STS;8;46~', invalid + '~'))?.[1].status).toBe('other')
  }
  expect(quality(custom.replace('STS;8;46', 'STS;8!;46'))?.[1].status).toBe('missing')
})
it('does not replace the existing point review or change active findings', () => {
  const rawPayload = withStatus(true, stamp + stamp + missingStatus)
  const input = {
    rawPayload,
    at: '2026-10-21T11:00:00Z',
    messageCode: 'S02',
    pointCountReview: { companyId: 'company', environment: 'test' as const, sourceMessageId: 'message', rows: [] },
  }
  const both = utiltsRegisterKontroll(input)
  expect(both.s02ForecastQuality).toMatchObject([{ status: 'misplaced' }])
  expect(both.pointCounts).toHaveLength(2)
  const without = utiltsRegisterKontroll({ ...input, selectedGuideRevision: '25-A-3' })
  expect(both.aktivaTransaktion).toEqual(without.aktivaTransaktion)
  expect(both.aktivaHuvud).toEqual(without.aktivaHuvud)
  expect(both.loggade).toEqual(without.loggade)
})
it('keeps separate status evidence for adjacent NULL quantities in one SEQ', () => {
  const raw = withStatus(true, "QTY+135:NULL'" + missingStatus + "QTY+135:NULL'" + stamp + stamp + missingStatus)
  expect(quality(raw)).toMatchObject([
    { observationIndex: 4, status: 'missing', statusSegmentIndexes: [] },
    { observationIndex: 4, status: 'own' },
    { observationIndex: 4, status: 'misplaced' },
  ])
})
it('withholds the review when message or accepted guide is ambiguous', () => {
  const raw = withStatus(true, missingStatus)
  expect(quality(raw.replace('BGM+S02', 'BGM+S03'))).toBeUndefined()
  expect(quality(raw.replace('E5SE5A', 'E5SE4A'))).toBeUndefined()
  expect(quality(raw.replace('UNH+1', 'UNH+2'))).toBeUndefined()
  expect(quality(raw + raw.slice(9))).toBeUndefined()
  expect(quality(raw, '2026-09-30T21:59:59Z', '25-A-5')).toBeUndefined()
  expect(quality(raw, '2026-10-01T10:00:00Z')).toBeUndefined()
  expect(quality(raw, '2026-10-01T10:00:00Z', '25-A-3')).toBeUndefined()
  expect(quality(raw, '2026-10-01T10:00:00Z', '25-A-5')).toMatchObject([{ status: 'own' }])
})
it('FK-U-F-052-1-13/S02', async ({ task }) => {
  const results = []
  for (const ownFirst of [true, false]) {
    const message = forecast(ownFirst)
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    expect(runtime.validation.issues).toEqual([])
    expect(runtime.transactionDispositions.map((d) => d.disposition)).toEqual(['accepted', 'accepted'])
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'S02',
      transactions: runtime.facts.transactions,
      dispositions: runtime.transactionDispositions,
      rawPayload: message.raw_payload,
      matches: [],
    })
    const contracts = await prepareUtiltsConsumptionContracts({
      message,
      runtime,
      policy,
      matches: [],
      dataRequest: null,
      fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null },
      allowConsumption: false,
    })
    expect(contracts).toHaveLength(2)
    for (const contract of contracts)
      expect(contract).toMatchObject({
        observations: [],
        metering: { capability: 'skip' },
        billing: { capability: 'skip' },
      })
    const input = {
      companyId: message.company_id,
      environment: message.environment,
      sourceMessageId: message.id,
      messageCode: 'S02',
      rawPayload: message.raw_payload,
      contracts,
      transactions,
      actorUserId,
    }
    const rpc = prepareUtiltsPersistenceRpcArguments(input)
    const own = rpc.p_transactions.find((t) => t.transactionId === 'S02-OWN')!
    const sibling = rpc.p_transactions.find((t) => t.transactionId === 'S02-SIBLING')!
    expect(own).toMatchObject({
      externalMeteringPointId: '735999260731000007',
      seriesKind: 'forecast',
      disposition: 'accepted',
    })
    expect(sibling).toMatchObject({
      externalMeteringPointId: '735999888000001014',
      seriesKind: 'forecast',
      quantities: [{ qualifier: '135', value: '222', quality: null }],
    })
    // Independently specified historical basis in order, never inferred from volume.
    const history = [false, true, true, true, true, true, true, true, true, true, true, false]
    expect(own.quantities).toHaveLength(history.length)
    for (const [i, used] of history.entries()) {
      expect(own.quantities[i]).toMatchObject({
        observationId: String(i + 1),
        qualifier: '135',
        value: String(volume[i]),
        quality: used ? null : '56',
      })
    }
    const boundOutcomes = validateUtiltsPersistenceResults(input, bindingRpcRows(input))
    const context = { actorUserId, message, boundOutcomes }
    expect(await ingestBoundUtiltsMetering(context, 'ids')).toEqual([])
    expect(await createBoundUtiltsBilling({ ...context, existingBillingUnderlayId: null })).toBeNull()
    results.push({ ownFirst, history, values: own.quantities, other: sibling.quantities })
  }
  Object.assign(task.meta, { field: '520', results })
})
it.each(['missing', 'duplicate'] as const)('S02 isolates %s quality in the affected forecast', (change) => {
  for (const first of [true, false]) {
    const message = forecast(first, change)
    const result = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    expect(result.validation.issues.filter((i) => i.aperakFieldCode === '520')).toContainEqual(
      expect.objectContaining({ referenceNumber: 'S02-OWN', aperakErcCode: change === 'missing' ? '41' : '42' }),
    )
    expect(result.transactionDispositions.find((d) => d.transactionId === 'S02-OWN')?.disposition).toBe(
      'guide_rejected',
    )
    expect(result.transactionDispositions.find((d) => d.transactionId === 'S02-SIBLING')?.disposition).toBe('accepted')
  }
})
const root = process.cwd() + '/supabase/migrations/'
function sqlFunction(file: string, name: string, end = '$$') {
  const data = readFileSync(root + file + '.sql', 'utf8')
  const start = data.indexOf('FUNCTION gridex_utilts_binding.' + name + '(')
  const stop = data.indexOf('END ' + end + ';', start)
  if (start < 0 || stop < 0) throw new Error('missing SQL function ' + name)
  return 'CREATE OR REPLACE ' + data.slice(start, stop + 'END '.length + end.length + 1)
}
async function dbFixture() {
  const db = new PGlite()
  await db.exec('CREATE SCHEMA gridex_utilts_binding;')
  await db.exec(sqlFunction('20260930145350_ediel_utilts_exact_decimal_contract_v2', 'canonical_decimal_v2'))
  await db.exec(sqlFunction('20261123204302_e66_accumulate_wire_segments_once', 'wire_tokens_v1', '$_$'))
  await db.exec(sqlFunction('20261124012100_validate_e66_register_reading_time', 'validate_decimal_source_v2'))
  await db.exec(sqlFunction('20260930191608_ediel_utilts_source_precision_guards', 'decimal_rules_v1'))
  return db
}
it('S02 forecast quality at the SQL source boundary', async ({ task }) => {
  const db = await dbFixture()
  try {
    const message = forecast(true, 'missing')
    message.raw_payload = recountEdifactUnt(message.raw_payload.replace("QTY+135:NULL'", "QTY+135:NULL'STS+8+46'"))
    const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
    Object.assign(task.meta, { issues: runtime.validation.issues })
    expect(runtime.validation.issues).toEqual([])
    const transactions = buildUtiltsTransactionPersistencePayload({
      messageCode: 'S02',
      transactions: runtime.facts.transactions,
      dispositions: runtime.transactionDispositions,
      rawPayload: message.raw_payload,
      matches: [],
    })
    const contracts = await prepareUtiltsConsumptionContracts({
      message,
      runtime,
      policy,
      matches: [],
      dataRequest: null,
      fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null },
      allowConsumption: false,
    })
    const input = {
      companyId: message.company_id,
      environment: message.environment,
      sourceMessageId: message.id,
      messageCode: 'S02',
      rawPayload: message.raw_payload,
      contracts,
      transactions,
      actorUserId,
    }
    const rpc = prepareUtiltsPersistenceRpcArguments(input)
    const own = rpc.p_transactions.find((t) => t.transactionId === 'S02-OWN')!
    const sibling = rpc.p_transactions.find((t) => t.transactionId === 'S02-SIBLING')!
    expect(own.quantities[4]).toMatchObject({ qualifier: '135', quality: '46', value: null })
    const verify = async (item: unknown, raw = message.raw_payload) =>
      (
        await db.query<{ ok: boolean }>(
          "SELECT gridex_utilts_binding.validate_decimal_source_v2(gridex_utilts_binding.wire_tokens_v1($1),$2::jsonb,'.') AS ok",
          [raw, JSON.stringify(item)],
        )
      ).rows[0].ok
    const ordinary = await verify(sibling)
    const before = await verify(own)
    expect(before).toBe(false)
    const migration = readFileSync(root + '20261216000711_ediel_s02_forecast_null_quality.sql', 'utf8')
    const precisionMigration = readFileSync(root + '20261216000712_ediel_utilts_null_measurements.sql', 'utf8')
    const metadata = async () =>
      (
        await db.query(`
      SELECT oid,proacl::text,proowner,provolatile,proconfig FROM pg_proc
      WHERE proname IN ('decimal_rules_v1','validate_decimal_source_v2') ORDER BY oid
    `)
      ).rows
    await db.exec('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_utilts_binding FROM PUBLIC')
    const originalMetadata = await metadata()
    await expect(db.exec(precisionMigration)).rejects.toThrow('Unexpected predecessor for forecast quality')
    await db.exec('ROLLBACK')
    await db.exec(migration)
    expect(await verify(sibling)).toBe(true)
    const precision = async (raw = message.raw_payload, id = own.transactionId) =>
      (
        await db.query<{ result: { guide: string[]; functional: string[] } }>(
          "SELECT gridex_utilts_binding.decimal_rules_v1(gridex_utilts_binding.wire_tokens_v1($1),$2,'.') AS result",
          [raw, id],
        )
      ).rows[0].result
    const clear = { guide: [], functional: [] }
    const priorPrecision = await precision()
    expect(priorPrecision).toEqual({ guide: ['515'], functional: [] })
    const missing = await verify(own)
    const change = (value: string) => recountEdifactUnt(message.raw_payload.replace("QTY+135:NULL'STS+8+46'", value))
    const afterPrice = change("QTY+135:NULL'PRI+CAL:5'STS+8+46'")
    expect(await verify(own, afterPrice)).toBe(true)
    await db.exec(precisionMigration)
    expect(await metadata()).toEqual(originalMetadata)
    expect(own.consumptionContract?.version).toBe(2)
    const currentPrecision = await precision()
    expect(await verify(own)).toBe(true)
    expect(await verify(sibling)).toBe(true)
    // Compare each physical IDE separately using the existing SQL source validator.
    // These are diagnostic results, never an ACK, an insert or authority to persist.
    for (const first of [true, false]) {
      for (const [between, status] of [
        ['', 'own'],
        [stamp, 'own'],
        [stamp + stamp, 'misplaced'],
        ["PRI+CAL:5'", 'misplaced'],
      ]) {
        const raw = withStatus(first, between + missingStatus)
        const tokens = tokenizeEdifact(raw).segments
        const rows = quality(raw)
        expect(rows).toEqual([
          {
            transactionId: 'S02-OWN',
            transactionIndex: first ? 0 : 1,
            observationIndex: 4,
            sequence: '5',
            status,
            quantitySegmentIndex: tokens.find((t) => t.raw === 'QTY+135:NULL')!.index,
            statusSegmentIndexes: [tokens.find((t) => t.raw === 'STS+8+46')!.index],
          },
        ])
        expect(await verify(own, raw)).toBe(status === 'own')
        expect(await verify(sibling, raw)).toBe(true)
      }
    }
    expect(await verify(own, change("QTY+135:NULL'DTM+597:202703010000:203'STS+8+46'"))).toBe(true)
    expect(await precision(message.raw_payload.replace('BGM+S02', 'BGM+S03'))).toEqual(priorPrecision)
    expect(await precision(change("QTY+135:0'"))).toEqual(clear)
    expect(await precision(change("QTY+135:1.2'"))).toEqual({ guide: [], functional: ['E51'] })
    for (const [segment, field] of [
      ['QTY+135:', '515'],
      ['QTY+135:null', '515'],
      ['PRI+CAL:NULL', '523'],
      ['MOA+9:NULL', '522'],
    ]) {
      expect(await precision(change(segment + "'"))).toEqual({ guide: [field], functional: [] })
    }
    for (const q of ['136', '220']) {
      expect(await precision(change('QTY+' + q + ":NULL'").replace('BGM+S02', 'BGM+E66'))).toEqual(clear)
    }
    expect(currentPrecision).toEqual(clear)
    expect(await precision(message.raw_payload, sibling.transactionId)).toEqual(clear)
    const altered = (patch: Record<string, unknown>) => ({
      ...own,
      quantities: own.quantities.map((q, i) => (i === 4 ? { ...q, ...patch } : q)),
    })
    expect(await verify(altered({ value: '0' }))).toBe(false)
    expect(await verify(altered({ quality: null }))).toBe(false)
    expect(await verify(altered({ quality: '56' }))).toBe(false)
    const omitted = JSON.parse(JSON.stringify(own))
    delete omitted.quantities[4].quality
    expect(await verify(omitted)).toBe(false)
    for (const wrong of [
      "QTY+135:NULL'",
      "QTY+135:NULL'STS+8+56'",
      "QTY+135:NULL'DTM+597:202703010000:203'DTM+597:202703020000:203'STS+8+46'",
      "QTY+135:NULL'PRI+CAL:5'STS+8+46'",
      ...['MOA+9:10', 'CUX+2:SEK', 'RFF+MG:M1', 'CCI+++E07::260', 'CAV+E12::260', 'STS+7++E88::260'].map(
        (tag) => "QTY+135:NULL'" + tag + "'STS+8+46'",
      ),
      "QTY+135:NULL'STS+8+46'STS+8+46'",
      "STS+8+46'QTY+135:NULL'",
      "QTY+135:NULL'SEQ++6'QTY+135:1'STS+8+46'",
    ]) {
      expect(await verify(own, change(wrong)), wrong).toBe(false)
    }
    const moved = recountEdifactUnt(
      message.raw_payload.replace("STS+8+46'", '').replace("SEQ++6'\nQTY+135:500'", "SEQ++6'\nQTY+135:500'STS+8+46'"),
    )
    expect(moved).toContain("SEQ++6'\nQTY+135:500'STS+8+46'")
    expect(moved.match(/QTY\+/g)).toHaveLength(13)
    expect(await verify(own, moved)).toBe(false)
    expect(await verify(own, message.raw_payload.replace('BGM+S02', 'BGM+S03'))).toBe(false)
    const energy = message.raw_payload.replaceAll('QTY+135', 'QTY+136').replace('BGM+S02', 'BGM+E66')
    const measured = { ...own, quantities: own.quantities.map((q) => ({ ...q, qualifier: '136' })) }
    expect(await verify(measured, energy)).toBe(true)
    expect(await verify(measured, energy.replace("STS+8+46'", ''))).toBe(false)
    const info = await db.query("SELECT md5(prosrc) as hash FROM pg_proc WHERE proname='validate_decimal_source_v2'")
    Object.assign(task.meta, { ordinary, missing, priorPrecision, currentPrecision, source: info.rows })
    await expect(db.exec(precisionMigration)).rejects.toThrow('Unexpected predecessor for forecast precision')
    await db.exec('ROLLBACK')
    expect(await precision()).toEqual(clear)
    expect(await verify(own, afterPrice)).toBe(false)
    // The shared physical reader refuses to prepare a combined write. This
    // does not independently classify or acknowledge either transaction.
    for (const sts of ["STS+8+46 '", "STS+8+46:EXTRA'", "STS+8:EXTRA+46'", "STS+8+46+EXTRA'"]) {
      expect(() => prepareUtiltsPersistenceRpcArguments({ ...input, rawPayload: withStatus(true, sts) })).toThrow(
        'utilts_quantity_quality_unsupported',
      )
    }
    for (const rawPayload of [afterPrice, withStatus(true, stamp + stamp + missingStatus)]) {
      expect(() => prepareUtiltsPersistenceRpcArguments({ ...input, rawPayload })).toThrow(
        'utilts_quantity_quality_scope_unavailable',
      )
    }
    expect(ordinary).toBe(true)
    expect(missing).toBe(true)
    await expect(db.exec(migration)).rejects.toThrow('Unexpected predecessor')
    await db.exec('ROLLBACK')
    expect(await verify(own)).toBe(true)
  } finally {
    await db.close()
  }
}, 60000)
