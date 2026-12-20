import { e66PrecisionHolds } from './quantityPrecision'
import { UTILTS_25_A_5_SOURCE } from '@/lib/ediel/rulebook/utilts25A5'
import { canonicalUtiltsDecimal, utiltsEnergyQuantityKwh } from './exactDecimal'
import { utiltsE30StandardEnergyUnit, utiltsPhysicalQuantityUnit } from './quantityUnitScope'
import { compatibleE66EnergyQuality, utiltsQualityResolution, inUtiltsHeaderSlot, utiltsHeaderDtm, canonicalUtiltsTransactions, utiltsPhysicalQuantityQuality, type CanonicalUtiltsObservation, type CanonicalUtiltsQuantity } from './canonicalObservationScope'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { supabaseService } from '@/lib/supabase/service'
import { resolveUtiltsTransactionId } from '@/lib/ediel/utilts/transactionIdentity'
import type {
  UtiltsRuntimeTransaction,
  UtiltsTransactionDisposition,
} from '@/lib/ediel/utiltsEngine'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { createHash } from 'node:crypto'
import { edifactInstantInDeclaredOffset, localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromComponents, parseEdifactTimezoneOffsetFromSegments } from './timezone'
import { addNormalizedResolution, normalizeEdifactResolution } from './resolution'
import { canonicalAbsoluteInstant, consumptionConflict, consumptionEqual, legacyUtiltsRetryComparison, validateUtiltsConsumptionContract, type UtiltsConsumptionContract } from './consumptionContract'

export { resolveUtiltsTransactionId } from '@/lib/ediel/utilts/transactionIdentity'

type UtiltsPersistenceMatch = {
  transactionReference: string | null
  externalMeteringPointId: string | null
  externalGridAreaId: string | null
  meteringPointId: string | null
}

export type UtiltsTransactionPersistenceItem = {
  transactionId: string | null
  disposition: UtiltsTransactionDisposition['disposition']
  responseType: UtiltsTransactionDisposition['responseType']
  issueCodes: string[]
  seriesKind: 'actual' | 'forecast' | 'aggregate' | 'request'
  meteringPointId: string | null
  externalMeteringPointId: string | null
  gridAreaId: string | null
  productId?: string | null
  periodStart: string | null
  periodEnd: string | null
  registrationDate: string | null
  latestUpdateDate: string | null
  resolution: string | null
  unit: string | null
  reasonForTransaction: string | null
  quantities: Array<{
    qualifier: string | null
    value: number | null
    raw: string
    observationId: string
  }>
}

export type UtiltsTransactionPersistenceResult = {
  transactionId: string
  disposition: UtiltsTransactionDisposition['disposition']
  responseType: UtiltsTransactionDisposition['responseType']
  persistenceStatus: 'not_applicable' | 'persisted' | 'failed'
  seriesId?: string
  idempotentReplay?: boolean
  issueCodes?: string[]
  consumptionContract?: UtiltsConsumptionContract
  contractHash?: string
  contractVersion?: number
  sourceBinding?: { sourceMessageId: string; rawHash: string; boundAt: string }
  versionState?: 'current' | 'late_older_history'
}

export type UtiltsBoundPersistenceInput = {
  companyId: string
  environment: EdielEnvironment
  sourceMessageId: string
  messageCode: string
  rawPayload: string
  contracts: readonly UtiltsConsumptionContract[]
  transactions: readonly UtiltsTransactionPersistenceItem[]
}
// Bind the guide selected during preparation, before any projection can be
// edited or serialized. An older edition must never be inferred from the wire.
const preparedE66 = new WeakMap<UtiltsConsumptionContract, {
  original: string; snapshot: UtiltsConsumptionContract
  identity: string; revision: string; source: string; company: string; environment: EdielEnvironment; transaction: string
}>()

export function e66MessageIdentity(wire: ReturnType<typeof tokenizeEdifact>) {
  return JSON.stringify(wire.segments.filter(s => s.tag === 'UNH' || s.tag === 'BGM').map(s => s.raw))
}

export function bindPreparedE66Guide(contract: UtiltsConsumptionContract, source: string, identity: string,
  policy: import('@/lib/ediel/rulebook/canonicalEdielPolicy').CanonicalEdielPolicy, original: string) {
  if (preparedE66.has(contract) || policy.code !== 'E66' || policy.guide.guideRevision !== contract.guideRevision ||
      (contract.guideRevision === UTILTS_25_A_5_SOURCE.guideRevision &&
       policy.guide.primarySource?.sha256 !== UTILTS_25_A_5_SOURCE.sha256)) consumptionConflict('prepared_contract_scope')
  preparedE66.set(contract, { original, snapshot: structuredClone(contract), identity, revision: policy.guide.guideRevision, source, company: contract.companyId,
    environment: contract.environment, transaction: contract.transactionId })
}

// Only the trusted persistence adapter registers write authority. JSON loaded
// from parsed_payload (or a caller's status/hash marker) cannot enter this map.
type StoredUtiltsVersionState = 'current' | 'late_older_history' | 'legacy_unspecified'
type ReturnedUtiltsAuthority = {
  forecast?: { index: number; transaction: UtiltsTransactionPersistenceItem }
  rawHash: string; sourceMessageId: string; contract: UtiltsConsumptionContract; versionState: StoredUtiltsVersionState
}
const returnedAuthority = new WeakMap<UtiltsTransactionPersistenceResult, ReturnedUtiltsAuthority>()

// Compare against the bytes validated at the RPC boundary, never the mutable response.
export function matchesStoredUtiltsSource(result: UtiltsTransactionPersistenceResult, sourceMessageId: string, rawHash: string): boolean {
  const authority = returnedAuthority.get(result)
  return authority?.sourceMessageId === sourceMessageId && authority.rawHash === rawHash
}

// Keep the verified original binding independent of mutable RPC response
// properties. A copied JSON row does not carry the adapter's evidence.
export function storedS02Forecast(result: UtiltsTransactionPersistenceResult, sourceMessageId: string, rawHash: string, index: number) {
  const authority = returnedAuthority.get(result)
  const forecast = authority?.forecast
  if (!forecast || authority?.sourceMessageId !== sourceMessageId ||
    authority.rawHash !== rawHash || forecast.index !== index) return null
  return structuredClone(forecast.transaction)
}

export function storedUtiltsConsumption(result: UtiltsTransactionPersistenceResult, sourceMessageId: string): UtiltsConsumptionContract | null {
  const authority = returnedAuthority.get(result)
  if (!authority || authority.sourceMessageId !== sourceMessageId) return null
  return structuredClone(authority.contract)
}

/** Classification captured at the validated service boundary, never a later
 * response marker or mutable is_current flag. Missing metadata retains only
 * the old consumer ABI; it does not establish a database version state. */
export function storedUtiltsConsumptionVersionState(result: UtiltsTransactionPersistenceResult, sourceMessageId: string): StoredUtiltsVersionState | null {
  const authority = returnedAuthority.get(result)
  return authority?.sourceMessageId === sourceMessageId ? authority.versionState : null
}

/** Validate the actual service RPC boundary, including exact membership and
 * equality to prepared content. Hash authority is checked in PostgreSQL. */
export function validateUtiltsPersistenceResults(input: UtiltsBoundPersistenceInput, data: unknown): UtiltsTransactionPersistenceResult[] {
  if (!Array.isArray(data) || data.length !== input.transactions.length || input.contracts.length !== data.length) consumptionConflict('result_membership')
  const ids = input.transactions.map(item => item.transactionId)
  if (new Set(ids).size !== ids.length || ids.some(id => !id)) consumptionConflict('physical_membership')
  const rawHash = createHash('sha256').update(input.rawPayload, 'utf8').digest('hex')
  const results = data as UtiltsTransactionPersistenceResult[]
  const staged: Array<{ row: UtiltsTransactionPersistenceResult; authority: ReturnedUtiltsAuthority }> = []
  for (const [index, item] of input.transactions.entries()) {
    const found = results.filter(row => row && row.transactionId === item.transactionId)
    if (found.length !== 1) consumptionConflict('result_membership')
    const row = found[0]
    const binding = row.sourceBinding
    if (!binding || binding.sourceMessageId !== input.sourceMessageId || binding.rawHash !== rawHash || !Number.isFinite(Date.parse(binding.boundAt))) consumptionConflict('source_binding')
    // A storage failure has no national ERR meaning. In particular, do not
    // consume a successful sibling or draft an ACK from a partially failed RPC.
    // The database rolls the entire reservation back; this also holds legacy
    // RPC implementations that still return a synthetic failed row.
    if (row.persistenceStatus === 'failed') consumptionConflict('persistence_failed')
    if (row.disposition !== item.disposition || row.responseType !== item.responseType || row.persistenceStatus !== (item.disposition === 'accepted' ? 'persisted' : 'not_applicable')) consumptionConflict('outcome')
    if (row.persistenceStatus !== 'persisted') {
      if (row.consumptionContract) consumptionConflict('nonaccepted_contract')
      continue
    }
    const contract = validateUtiltsConsumptionContract(row.consumptionContract)
    const prepared = input.contracts[index]
    const comparison = contract.version === 1 && prepared.version === 2 && row.idempotentReplay === true
      ? legacyUtiltsRetryComparison(prepared,input.rawPayload) : prepared
    if (contract.version===3 || !row.seriesId || row.contractVersion !== contract.version || !/^[a-f0-9]{64}$/.test(row.contractHash ?? '') || !consumptionEqual(contract, comparison) ||
      contract.companyId !== input.companyId || contract.environment !== input.environment || contract.messageCode !== input.messageCode || contract.transactionId !== item.transactionId) consumptionConflict('returned_contract')
    let versionState: StoredUtiltsVersionState = 'legacy_unspecified'
    if (Object.prototype.hasOwnProperty.call(row, 'versionState')) {
      if (row.versionState !== 'current' && row.versionState !== 'late_older_history') consumptionConflict('version_state')
      versionState = row.versionState
    }
    staged.push({ row, authority: { rawHash, sourceMessageId: input.sourceMessageId, contract: structuredClone(contract), versionState,
      ...(input.messageCode === 'S02' && item.seriesKind === 'forecast'
        ? { forecast: { index, transaction: structuredClone({ ...item, quantities: [] }) } } : {}),
    } })
  }
  // A later refused sibling (or clone failure) must not publish new authority
  // for earlier originals. Prior separately successful calls remain intact.
  for (const { row, authority } of staged) returnedAuthority.set(row, authority)
  return results
}

export function utiltsSeriesKind(messageCode: string | null | undefined): UtiltsTransactionPersistenceItem['seriesKind'] {
  const code = String(messageCode ?? '').trim().toUpperCase()
  if (code === 'S02') return 'forecast'
  if (['E72', 'E73', 'E74', 'S06'].includes(code)) return 'request'
  if (['S01', 'S03', 'S04', 'S05', 'S08', 'E31'].includes(code)) return 'aggregate'
  return 'actual'
}

function byTransactionReference<T extends { transactionReference: string | null }>(
  values: readonly T[],
  transactionId: string | null,
): T | null {
  if (!transactionId) return null
  return values.find((value) => value.transactionReference === transactionId) ?? null
}

function transactionById(
  transactions: readonly UtiltsRuntimeTransaction[],
  transactionId: string | null,
): UtiltsRuntimeTransaction | null {
  if (!transactionId) return transactions.length === 1 ? transactions[0] ?? null : null
  return transactions.find((transaction) => transaction.transactionId === transactionId) ?? null
}

export function timezoneFromPhysicalHeader(wire: ReturnType<typeof tokenizeEdifact>, strictE66 = false) {
  const start = wire.segments.findIndex(segment => segment.tag === 'UNH')
  if (start < 0) return null
  const end = wire.segments.findIndex((segment, index) =>
    index > start && ['IDE', 'UNH', 'UNT', 'UNZ'].includes(segment.tag))
  const declarations = wire.segments.slice(start + 1, end < 0 ? undefined : end)
    .filter(segment => segment.tag === 'DTM')
    .map(segment => segmentComposite(segment, 1, wire.una))
    .filter(parts => parts[0] === '735')
  if (strictE66) {
    const zones = wire.segments.filter(segment => segment.tag === 'DTM' && segmentComposite(segment, 1, wire.una)[0]?.trim() === '735')
    const headers = wire.segments.filter(segment => segment.tag === 'BGM')
    if (declarations.length !== 1 || zones.length !== 1 || zones[0].elements.length !== 2 ||
      headers.length !== 1 || wire.segments.filter(segment => segment.tag === 'UNH').length !== 1 ||
      headers[0].index <= wire.segments[start].index || headers[0].index >= zones[0].index ||
      wire.segments.some(segment => segment.index > headers[0].index && segment.index < zones[0].index && segment.tag !== 'DTM')) return null
  }
  const first = declarations[0] ? parseEdifactTimezoneOffsetFromComponents(declarations[0]) : null
  if (!first || declarations.some(parts =>
    parseEdifactTimezoneOffsetFromComponents(parts)?.offsetMinutes !== first.offsetMinutes)) return null
  return first
}

export function buildUtiltsTransactionPersistencePayload(input: {
  messageCode: string | null | undefined
  transactions: readonly UtiltsRuntimeTransaction[]
  dispositions: readonly UtiltsTransactionDisposition[]
  matches: readonly UtiltsPersistenceMatch[]
  rawPayload?: string | null
  rawSegments?: readonly string[]
}): UtiltsTransactionPersistenceItem[] {
  const seriesKind = utiltsSeriesKind(input.messageCode)
  const original = input.rawPayload == null ? null : tokenizeEdifact(input.rawPayload)
  const legacyWire = !original && input.rawSegments?.length
    ? tokenizeEdifact(input.rawSegments.map(segment => segment.endsWith("'") ? segment : segment + "'").join('\n'))
    : null
  const wire = original ?? legacyWire
  const timezone = original ? timezoneFromPhysicalHeader(original, input.messageCode === 'E66') : parseEdifactTimezoneOffsetFromSegments(input.rawSegments)
  const physical = wire ? canonicalUtiltsTransactions(wire.segments.slice(wire.segments.findIndex(segment => segment.tag === 'UNH')), wire.una, 0) : []
  // The source fields are local wall-clock times. Without the wire's DTM+735,
  // do not invent a UTC instant for durable series evidence.
  const instant = (value: string | null | undefined) => timezone ? localEdifactDateTimeToUtc(value, timezone) : null

  return input.dispositions.map((disposition, dispositionIndex) => {
    const transactionId = resolveUtiltsTransactionId(disposition.transactionId, dispositionIndex)
    const transaction =
      transactionById(input.transactions, disposition.transactionId) ??
      transactionById(input.transactions, transactionId) ??
      (input.transactions.length === 1 ? input.transactions[0] ?? null : null)
    const match =
      byTransactionReference(input.matches, disposition.transactionId) ??
      byTransactionReference(input.matches, transactionId)
    const own = physical.find(value => value.transactionId === disposition.transactionId || value.transactionId === transactionId)
    const firstSequence = own?.segments.find(segment => segment.tag === 'SEQ')?.index ?? Infinity
    const products = own?.segments.filter(segment => segment.tag === 'LIN' && segment.index < firstSequence) ?? []
    const product = wire && products.length === 1 ? segmentComposite(products[0], 3, wire.una) : []
    const productId = product.length === 4 && product[1] === '' && product[2] === '' && product[3] === '9' ? product[0] || null : null
    // LOC+175 names a regulating object, never a metering point. A grid-area
    // or stale transaction match must not turn that IDE into a point identity.
    const regulatingObject = Boolean(transaction?.regulatingObjectPresent || transaction?.regulatingObjectId)

    return {
      transactionId,
      disposition: disposition.disposition,
      responseType: disposition.responseType,
      issueCodes: [...disposition.issueCodes],
      seriesKind,
      meteringPointId: regulatingObject ? null : match?.meteringPointId ?? null,
      externalMeteringPointId: regulatingObject ? null : match?.externalMeteringPointId ?? transaction?.meterPointId ?? null,
      gridAreaId: match?.externalGridAreaId ?? transaction?.gridAreaId ?? null,
      productId,
      periodStart: instant(transaction?.deliveryPeriodStart),
      periodEnd: instant(transaction?.deliveryPeriodEnd),
      registrationDate: instant(transaction?.registrationTime),
      latestUpdateDate: instant(transaction?.latestUpdateTime),
      resolution: transaction?.resolution ?? null,
      unit: transaction?.unit ?? null,
      reasonForTransaction: transaction?.transactionReason ?? null,
      quantities: (disposition.disposition === 'internal_review' ? [] : transaction?.quantities ?? []).map((quantity, index) => ({
        qualifier: quantity.qualifier,
        value: quantity.value,
        raw: quantity.raw,
        observationId: String(index + 1),
      })),
    }
  })
}

/** SC-053: an E30/E66 energy value's own interval start, from the same
 * declared-offset positional arithmetic that prepared the contract (one step
 * per QTY 136 within an E66 IDE, or per register for E30). Returned only
 * when it reproduces every
 * consumed observation's contract start; otherwise no time is invented. */
function positionalEnergyStarts(contract: UtiltsConsumptionContract, transaction: ReturnType<typeof canonicalUtiltsTransactions>[number], wire: ReturnType<typeof tokenizeEdifact>): Map<number, string> {
  const starts = new Map<number, string>()
  if (contract.version === 1 || (contract.messageCode !== 'E30' && contract.messageCode !== 'E66')) return starts
  const resolution = normalizeEdifactResolution({ value: contract.interpretation.resolutionValue, format: contract.interpretation.resolutionFormat })
  const timezone = timezoneFromPhysicalHeader(wire)
  const localStart = edifactInstantInDeclaredOffset(contract.interpretation.localPeriodStart, timezone)
  if (!resolution || !localStart) return starts
  const ordinals = new Map<string | null, number>()
  transaction.observations.flatMap(observation => observation.quantities.map(quantity => ({ observation, quantity })))
    .forEach(({ observation, quantity }, sourceOrdinal) => {
      if (quantity.qualifier !== '136') return
      // E66 advances one interval even for NULL. AES identifies the register,
      // and changing it does not restart this IDE's delivery period.
      const register = contract.messageCode === 'E66' ? null :
        observation.references.find(reference => reference.qualifier === 'AES' && reference.directReferenceSlot)?.value ?? null
      const ordinal = ordinals.get(register) ?? 0
      ordinals.set(register, ordinal + 1)
      const start = addNormalizedResolution(localStart, resolution, ordinal)
      const absolute = localEdifactDateTimeToUtc(start, timezone)
      if (absolute) starts.set(sourceOrdinal, canonicalAbsoluteInstant(absolute))
    })
  // With no consumed observation (an all-NULL source) the grid comes only from
  // the declared period start and resolution; otherwise every consumed
  // observation must reproduce it exactly or no positional start is used.
  const consistent = contract.observations.every(observation => starts.get(observation.sourceOrdinal) === observation.periodStart)
  return consistent ? starts : new Map()
}

/** Field 530a (SG11/DTM+597) is the actual register reading time in the same SEQ/QTY scope. */
function registerReadingAt(
  observation: CanonicalUtiltsObservation | null,
  quantity: CanonicalUtiltsQuantity,
  wire: ReturnType<typeof tokenizeEdifact>,
): string | null {
  const timezone = timezoneFromPhysicalHeader(wire)
  if (!observation || !timezone) return null

  const nextQuantity = observation.quantities.find(candidate => candidate.segmentIndex > quantity.segmentIndex)?.segmentIndex ?? Infinity
  const dates = observation.segments
    .filter(segment => segment.tag === 'DTM' && segment.index > quantity.segmentIndex && segment.index < nextQuantity)
    .map(segment => segmentComposite(segment, 1, wire.una))
    .filter(parts => parts[0] === '597')
  if (dates.length !== 1) return null

  const [, stamp, format] = dates[0]
  if (dates[0].length !== 3 || format !== '203' || !/^\d{12}$/.test(stamp)) return null

  const local = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`
  return localEdifactDateTimeToUtc(local, timezone)
}

export function prepareUtiltsPersistenceRpcArguments(input: UtiltsBoundPersistenceInput & { actorUserId: string }) {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.actorUserId)) consumptionConflict('execution_actor_required')
  if (!input.rawPayload || input.contracts.length !== input.transactions.length) consumptionConflict('prepared_contract_missing')
  input.contracts.forEach(validateUtiltsConsumptionContract)
  input.contracts.forEach((contract,index)=>{
    const item=input.transactions[index]
    if (contract.companyId !== input.companyId || contract.environment !== input.environment ||
        contract.messageCode !== input.messageCode || contract.transactionId !== item.transactionId)
      consumptionConflict('prepared_contract_scope')
    if(contract.version===3 && (item.disposition!=='guide_rejected' || item.responseType!=='negative_aperak' || !item.issueCodes.includes('UTILTS_TRANSACTION_ID_INVALID'))) consumptionConflict('rejected_diagnostic_outcome')
  })
  const wire = tokenizeEdifact(input.rawPayload)
  const physical = canonicalUtiltsTransactions(wire.segments.slice(wire.segments.findIndex(segment=>segment.tag==='UNH')),wire.una,0)
  // Recheck the physical IDE at the last boundary before the durable write.
  const identity = input.messageCode === 'E66' ? e66MessageIdentity(wire) : null
  if (input.messageCode === 'E66') input.contracts.forEach((contract, index) => {
    const item = input.transactions[index]
    if (contract.version !== 2 || item.disposition !== 'accepted' || !contract.observations.length) return
    const scope = physical[index]
    const step = scope && utiltsHeaderDtm(scope, '354', wire.una)
    const prepared = preparedE66.get(contract)
    if (!prepared || prepared.identity !== identity || prepared.revision !== contract.guideRevision || prepared.source !== input.sourceMessageId ||
        prepared.company !== input.companyId || prepared.environment !== input.environment ||
        prepared.transaction !== item.transactionId) consumptionConflict('prepared_contract_scope')
    if (prepared.revision !== UTILTS_25_A_5_SOURCE.guideRevision) return
    // A tenant lookup may supply a point after initial matching. An explicit
    // transaction match must agree with the point that owns the observations.
    if ((item.meteringPointId !== null && item.meteringPointId !== contract.metering.meteringPointId) ||
        contract.observations.some(o => o.externalPoint !== item.externalMeteringPointId || o.gridArea !== item.gridAreaId))
      consumptionConflict('prepared_contract_scope')
    {
      // A prepared kWh projection cannot establish the product or status on replay.
      const lines = scope?.segments.filter(segment => segment.tag === 'LIN') ?? []
      const product = segmentComposite(lines[0], 3, wire.una)
      if (!scope || scope.transactionId !== contract.transactionId || lines.length !== 1 ||
        !inUtiltsHeaderSlot(scope, lines[0]) || product[0] !== '8716867000030' || product[3] !== '9')
        consumptionConflict('non_active_energy_consumption')
      if (e66PrecisionHolds(scope, wire.una).size) consumptionConflict('physical_quantity_precision')
      const sources = scope.observations.flatMap(obs => obs.quantities.map(q => ({ obs, q })))
      for (const volume of contract.observations) {
        const source = sources[volume.sourceOrdinal]
        if (!source || source.q.qualifier !== '136' || !source.q.value || source.q.value === 'NULL')
          consumptionConflict('observation_interval_unresolved')
        const quality = utiltsPhysicalQuantityQuality(source.obs, source.q, wire.una)
        const unit = utiltsPhysicalQuantityUnit(scope, source.obs, source.q, wire.una)
        if (!unit || volume.productCode !== product[0] || volume.quality !== quality ||
          !compatibleE66EnergyQuality(source.q.value, quality, utiltsQualityResolution(step) === 'high') ||
          utiltsEnergyQuantityKwh(canonicalUtiltsDecimal(source.q.value, wire.una.decimalMark), unit) !== volume.quantity)
          consumptionConflict('physical_quantity_membership')
      }
    }
    const calendar = (format?: string | null) => format === '801' || format === '802'
    if (!calendar(step?.format) && !calendar(contract.interpretation.resolutionFormat) &&
      !contract.observations.some(o => o.resolution === 'P1M' || o.resolution === 'P1Y')) return
    const period = scope && utiltsHeaderDtm(scope, '324', wire.una)
    const zone = timezoneFromPhysicalHeader(wire, true)
    const [volume] = contract.observations
    const quantities = scope?.observations.flatMap(observation => observation.quantities) ?? []
    if (scope?.segments.filter(segment => segment.tag === 'QTY').length !== quantities.length)
      consumptionConflict('observation_interval_unresolved')
    if (quantities.filter(q => q.qualifier === '136').length !== 1 || quantities[volume.sourceOrdinal]?.qualifier !== '136')
      consumptionConflict('observation_interval_unresolved')
    if (!period || period.format !== '719' || !/^\d{24}$/.test(period.value) || !zone ||
      !step || step.value !== '1' || !calendar(step.format) || step.format !== contract.interpretation.resolutionFormat ||
      scope.transactionId !== contract.transactionId || item.transactionId !== contract.transactionId ||
      contract.observations.length !== 1 || volume.resolution !== (step.format === '801' ? 'P1Y' : 'P1M'))
      consumptionConflict('observation_interval_unresolved')
    const local = (v: string) => v.slice(0,4)+'-'+v.slice(4,6)+'-'+v.slice(6,8)+'T'+v.slice(8,10)+':'+v.slice(10,12)+':00'
    const start = local(period.value.slice(0, 12))
    const end = local(period.value.slice(12))
    const nextMonth = addNormalizedResolution(start.slice(0, 7) + '-01T00:00:00', 'P1M')
    if ((step.format === '802' && (!nextMonth || end > nextMonth)) ||
      localEdifactDateTimeToUtc(start, zone) !== volume.periodStart || localEdifactDateTimeToUtc(end, zone) !== volume.periodEnd ||
      item.periodStart !== volume.periodStart || item.periodEnd !== volume.periodEnd || volume.readAt !== volume.periodEnd)
      consumptionConflict('observation_interval_unresolved')
  })
  // Check after field-specific diagnostics. Never infer the edition from
  // the association code. Older guides retain their own register timestamp rules.
  if (input.messageCode === 'E66') for (const [index, contract] of input.contracts.entries()) {
    const prepared = preparedE66.get(contract)
    if (!prepared) continue
    const { snapshot } = prepared
    if (input.transactions[index].disposition !== 'accepted' ||
        !consumptionEqual(snapshot.metering, contract.metering) ||
        !consumptionEqual(snapshot.billing, contract.billing)) consumptionConflict('prepared_contract_scope')
    if (prepared.revision !== UTILTS_25_A_5_SOURCE.guideRevision) continue
    // Unmatched observations still use positional diagnostics for missing
    // values (SC-053). They cannot acquire a sink or change register.
    const writes = snapshot.metering.capability === 'write' || snapshot.billing.capability === 'write'
    if (prepared.original !== input.rawPayload || snapshot.observations.length !== contract.observations.length ||
        snapshot.observations.some((o, i) => o.registerCode !== contract.observations[i].registerCode ||
          o.sourceOrdinal !== contract.observations[i].sourceOrdinal) ||
        (writes && !consumptionEqual(snapshot, contract))) consumptionConflict('prepared_contract_scope')
  }
  const args = {
    p_company_id: input.companyId,
    p_environment: input.environment,
    p_source_message_id: input.sourceMessageId,
    p_message_code: input.messageCode,
    p_raw_payload: input.rawPayload,
    p_actor_user_id: input.actorUserId,
    p_transactions: input.transactions.map((item, index) => ({ ...item,
      quantities: input.contracts[index].version !== 1 ? item.quantities.map((quantity,quantityIndex) => {
        const transaction=physical[index]
        const source=transaction?.observations.flatMap(observation=>observation.quantities)[quantityIndex]
        const observation=source ? transaction?.observations.find(observation=>observation.quantities.includes(source)) ?? null : null
        const isRegisterReading=input.messageCode==='E66' && source?.qualifier==='220'
        const registerTime=isRegisterReading && item.disposition==='accepted' ? registerReadingAt(observation,source,wire) : null
        // SC-053: each stored value keeps its own source STS+8 quality, so a
        // missing (46) value and a verified zero (21) stay distinguishable.
        // PostgreSQL re-derives and compares it; the caller cannot invent it.
        const quality=(observation:CanonicalUtiltsObservation | null)=>
          item.disposition==='accepted' && source ? {quality:utiltsPhysicalQuantityQuality(observation,source,wire.una)} : {}
        if (quantity.value === null) {
          // The physical token keeps the literal NULL; the runtime value is null.
          if(!transaction || !source || (source.value!==null && source.value!=='NULL') || source.raw!==quantity.raw || source.qualifier!==quantity.qualifier) return quantity
          // A missing energy value keeps its own declared interval, so an
          // authorized period read returns it as NULL rather than omitting it.
          const readingAt=isRegisterReading ? registerTime : item.disposition==='accepted'
            ? positionalEnergyStarts(input.contracts[index],transaction,wire).get(quantityIndex) ?? null
            : null
          return {...quantity,...quality(observation),...(readingAt?{readingAt}:{})}
        }
        if(!transaction || !source || source.value===null || source.raw!==quantity.raw || source.qualifier!==quantity.qualifier) consumptionConflict('physical_quantity_membership')
        const unit=utiltsPhysicalQuantityUnit(transaction,observation,source,wire.una)
        const consumed = input.contracts[index].observations.some(observation=>observation.sourceOrdinal===quantityIndex)
        const consumerUnit=input.messageCode==='E30' ? utiltsE30StandardEnergyUnit(transaction,source,wire.una) : unit
        if(item.disposition === 'accepted' && (unit!==item.unit || (consumed && !consumerUnit))) consumptionConflict('physical_quantity_unit')
        // Register readings keep their own time. Periodic energy is stored at
        // its contracted interval start for [start,end) series reads.
        const readingAt=isRegisterReading ? registerTime
          : input.contracts[index].observations.find(observation=>observation.sourceOrdinal===quantityIndex)?.periodStart ?? null
        return {...quantity,value:canonicalUtiltsDecimal(source.value,wire.una.decimalMark),...quality(observation),...(readingAt?{readingAt}:{})}
      }) : item.quantities, consumptionContract: input.contracts[index] })),
  }
  return input.messageCode === 'E66' ? structuredClone(args) : args
}

// Retry only a confirmed PostgreSQL lock rejection. Never repeat draft creation,
// outbox insertion, or a request whose commit is uncertain.
async function retryUtiltsLock<T extends { status?: number; error: { code?: string; message: string } | null }>(
  operation: () => PromiseLike<T>,
): Promise<T> {
  const first = await operation()
  if (first.error?.code !== '55P03' || first.status === 0 || [502, 503, 504].includes(first.status ?? 0)) return first
  await new Promise(resolve => setTimeout(resolve, 50))
  return await operation()
}

function utiltsWriteError(prefix: string, error: { code?: string; message: string }) {
  const failure = new Error(`${prefix}:${error.message}`)
  return error.code === '55P03' ? Object.assign(failure, { code: error.code }) : failure
}

export async function persistUtiltsTransactionResults(input: UtiltsBoundPersistenceInput & { actorUserId: string }): Promise<UtiltsTransactionPersistenceResult[]> {
  // Narrow server-only boundary until the exact native-generated public types
  // arrive. No generated file is hand-edited or global client type weakened.
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_persist_utilts_consumption_v1', args: {
    p_company_id: string; p_environment: string; p_source_message_id: string; p_message_code: string; p_raw_payload: string; p_transactions: unknown; p_actor_user_id:string
  }) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null; status?: number }>
  // Validate the original object identity before detaching the result check.
  const source = input.messageCode === 'S02' ? structuredClone(input) : input
  const prepared = prepareUtiltsPersistenceRpcArguments(source)
  // E66 preparation already detaches its arguments. S02 uses the private source above.
  const args = input.messageCode === 'E66' || input.messageCode === 'S02' ? prepared : structuredClone(prepared)
  const snapshot = input.messageCode === 'S02' ? source : structuredClone(input)
  const { data, error } = await retryUtiltsLock(() => rpc('gridex_persist_utilts_consumption_v1', args))

  if (error) throw utiltsWriteError('utilts_transaction_persistence_failed', error)
  try { return validateUtiltsPersistenceResults(snapshot, data) } catch (cause) {
    throw new Error(`utilts_transaction_persistence_invalid_result:${cause instanceof Error ? cause.message : 'unknown'}`, { cause })
  }
}

export async function finalizeUtiltsTransactionAck(input: {
  companyId: string
  environment: EdielEnvironment
  sourceMessageId: string
  transactionId: string
  responseType: 'positive_aperak' | 'negative_aperak' | 'utilts_err'
  responseMessageId: string
  mixedScope?: { actorUserId: string; mailboxId: string }
}): Promise<void> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_finalize_utilts_transaction_ack_v1',
    params: Record<string, string | null>,
  ) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null; status: number }>
  const args = {
    p_company_id: input.companyId,
    p_environment: input.environment,
    p_source_message_id: input.sourceMessageId,
    p_transaction_id: input.transactionId,
    p_response_type: input.responseType,
    p_response_message_id: input.responseMessageId,
    p_actor_user_id: input.mixedScope?.actorUserId ?? null,
    p_mailbox_id: input.mixedScope?.mailboxId ?? null,
  }
  const { data, error, status } = await retryUtiltsLock(() => rpc('gridex_finalize_utilts_transaction_ack_v1', args))

  const commitUncertain = status === 0 || (!error?.code && [502, 503, 504].includes(status))
  if (error && !commitUncertain) throw utiltsWriteError('utilts_transaction_ack_finalization_failed', error)
  if (!commitUncertain) {
    const result = data as { status?: string; responseMessageId?: string } | null
    if (result?.status === 'conflict') throw new Error('utilts_transaction_ack_finalization_conflict')
    if ((result?.status === 'finalized' || result?.status === 'already_finalized') &&
      result.responseMessageId === args.p_response_message_id) return
    throw new Error('utilts_transaction_ack_finalization_invalid_result')
  }

  // A concurrent finalizer can win the update, or its commit response can be
  // lost. Only the exact persisted ACK satisfies this caller's operation.
  const { data: existing, error: readError } = await supabaseService
    .from('ediel_ack_transaction_results')
    .select('final_response_type,response_message_id,finalized_at')
    .eq('company_id', args.p_company_id)
    .eq('environment', args.p_environment)
    .eq('source_message_id', args.p_source_message_id)
    .eq('source_transaction_id', args.p_transaction_id)
    .maybeSingle()
  if (!readError && existing?.finalized_at
    && existing.final_response_type === args.p_response_type
    && existing.response_message_id === args.p_response_message_id) return

  const failure = error ?? readError
  if (failure) throw new Error(`utilts_transaction_ack_finalization_failed:${failure.message}`)
  throw new Error('utilts_transaction_ack_finalization_conflict')
}
