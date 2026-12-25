import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { resolveEdielGuideAcceptance } from '@/lib/ediel/rulebook/guideRegistry'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import { UTILTS_25_A_5_SOURCE } from '@/lib/ediel/rulebook/utilts25A5'
import { canonicalUtiltsTransactions, inUtiltsHeaderSlot, utiltsHeaderDtm, utiltsQualityResolution,
  utiltsPhysicalQuantityQuality, type CanonicalUtiltsObservation, type CanonicalUtiltsReference,
  type CanonicalUtiltsTransaction } from './canonicalObservationScope'
import { canonicalUtiltsDecimal } from './exactDecimal'
import { utiltsRegelKoder } from './registerKontroll'

type Segment = EdifactTokenizedSegment
type MeterReview = {
  registerId: string | null
  qualifier: string | null
  value: string | null
  status: 'present' | 'omitted' | 'missing' | 'unexpected' | 'invalid' | 'invalid_check_digit' | 'unresolved'
}

function exact(s: Segment) {
  return segmentUntrimmedRaw(s).trimStart() === s.raw
}
function isDirectObservationReference(obs: CanonicalUtiltsObservation, ref: CanonicalUtiltsReference, qualifiedInbound = false): boolean {
  // U pp.90–91: at most two contiguous RFFs. Preserve every raw
  // occurrence for the other consumers, including unknown qualifiers.
  const [first, second] = obs.references
  if (obs.references.length > 2 || (ref === second && second.segmentIndex !== first.segmentIndex + 1)) return false
  return ref.directReferenceSlot && (ref.components.length === 2 || (qualifiedInbound && ref.components.length > 2)) &&
    !!ref.value && ref.value === ref.value.trim() && ref.value.length <= 70 &&
    obs.segments.find(segment => segment.index === ref.segmentIndex)?.elements.length === 2
}

function characteristic(children: Segment[], reading: boolean, una: EdifactServiceStringAdvice) {
  const cci = children.filter((s) => s.tag === 'CCI')
  const cav = children.filter((s) => s.tag === 'CAV')
  if (cci.length !== 1 || cav.length !== 1 || children.indexOf(cav[0]) !== children.indexOf(cci[0]) + 1) return null
  if (
    !exact(cci[0]) ||
    !exact(cav[0]) ||
    cci[0].elements.length !== 4 ||
    cci[0].elements[1] ||
    cci[0].elements[2] ||
    cav[0].elements.length !== 2
  )
    return null
  const valid = (c: string[]) => c.length === 3 && c[1] === '' && c[2] === '260'
  const key = segmentComposite(cci[0], 3, una),
    value = segmentComposite(cav[0], 1, una)
  if (!valid(key) || !valid(value) || key[0] !== (reading ? 'E22' : 'E07')) return null
  return (reading ? ['E26', 'E27', 'E28'] : ['E12']).includes(value[0]) ? value[0] : null
}

// U pp.58,91,127–129,134. F224 occurs on the first observation with
// readings for an AES register. Never propagate a supplied identity to a
// different observation or treat a checksum as proof of the meter owner.
function reviewMeter(obs: CanonicalUtiltsObservation, seen: Set<string>, qualified: boolean): MeterReview {
  const registers = obs.references.filter((ref) => ref.qualifier === 'AES')
  const registerId = registers.length === 1 && isDirectObservationReference(obs, registers[0], qualified) ? registers[0].value : null
  const meters = obs.references.filter((ref) => ref.qualifier === 'SE' || ref.qualifier === 'MG')
  const { qualifier = null, value = null } = meters.length === 1 ? meters[0] : {}
  const result = (status: MeterReview['status']): MeterReview => ({ registerId, qualifier, value, status })
  const reading = obs.quantities.some((q) => q.qualifier === '220')
  const peak = obs.quantities.some((q) => q.qualifier === '42')
  if (!reading) return result(meters.length ? 'unexpected' : 'omitted')
  if (peak) return result('unresolved')
  if (meters.length > 1) return result('invalid')
  const first = !registerId || !seen.has(registerId)
  if (registerId) seen.add(registerId)
  if (!meters.length) return result('omitted')
  if (meters.length !== 1 || !isDirectObservationReference(obs, meters[0], qualified) || !value) return result('invalid')
  if (!first) return result('unexpected')
  // An absent AES in S07 does not hide a malformed optional meter.
  const supplied = registerId ? 'present' : 'unresolved'
  if (qualifier === 'MG') return result(supplied)
  if (value.length > 30) return result('invalid')
  // GIAI does not have the fixed length of GLN or GSRN. U p.129 only
  // supplies arithmetic for digits. Leave other forms for manual review.
  if (!/^[0-9]{2,}$/.test(value)) return result('unresolved')
  const sum = [...value].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  return result(sum % 10 === 0 ? supplied : 'invalid_check_digit')
}
function quantityChildren(parts: readonly Segment[], index: number) {
  let end = index + 1
  while (end < parts.length && !['QTY', 'PRI', 'MOA'].includes(parts[end].tag)) end++
  return parts.slice(index + 1, end)
}

// AV09 and U pp.26, 36–38, 58–59, 91, 95–99. This is a physical review,
// not a determination of a bilateral agreement or a source for an ACK.
type S07QuantityReview = {
  segmentIndex: number
  qualifier: '220' | '136'
  value: string | null
  missing: boolean
  characteristic: string | null
  quality: string | null
  requiresDailySettlementReview: boolean
  requiresResolutionReview: boolean
  readingDateReview: { reason: 'source_conflict'; segmentIndexes: number[] } | null
  issues: ('517' | '516' | '520' | '309')[]
}

type S07ObservationReview = {
  transactionIndex: number
  transactionId: string | null
  observationIndex: number
  sequence: string | null
  segmentIndex: number
  meter: MeterReview
  registerStatus: 'present' | 'omitted' | 'missing' | 'unexpected' | 'invalid' | 'unresolved' | 'agreement_review'
  issues: ('527' | '224')[]
  quantities: S07QuantityReview[]
}

type S07Period = 'month' | 'quarter' | 'unresolved'

function s07Register(
  obs: CanonicalUtiltsObservation,
  registerId: string | null,
  period: S07Period,
): S07ObservationReview['registerStatus'] {
  if (!registerId && obs.references.some(ref => ref.qualifier === 'AES')) return 'invalid'
  // F05. The reading in this SEQ determines whether its register is required.
  const reading = obs.quantities.some(q => q.qualifier === '220')
  if (reading && !registerId) return 'missing'
  if (period === 'unresolved') return 'unresolved'
  if (!reading && !registerId) return 'omitted'
  if (!reading && period === 'quarter') return 'unexpected'
  return period === 'quarter' && registerId !== '901' ? 'agreement_review' : 'present'
}

function s07Quantities(
  obs: CanonicalUtiltsObservation,
  period: S07Period,
  unit: string | null,
  annualEnergy: boolean,
  resolution: ReturnType<typeof utiltsQualityResolution>,
  una: EdifactServiceStringAdvice,
) {
  const rows: S07QuantityReview[] = []
  const parts = obs.segments
  let ordinal = 0
  for (const [index, segment] of parts.entries()) {
    if (segment.tag !== 'QTY') continue
    const qty = obs.quantities[ordinal++]
    const { qualifier, value: raw } = qty
    if (qualifier !== '220' && qualifier !== '136') continue
    const children = quantityChildren(parts, index)
    const reading = qualifier === '220'
    const field = reading ? '517' : '516'
    const issues: S07QuantityReview['issues'] = []
    let value: string | null = null
    if (!raw || raw.length > 35 || qty.components.length !== 2 || segment.elements.length !== 2) issues.push(field)
    else if (raw !== 'NULL') {
      try {
        value = canonicalUtiltsDecimal(raw, una.decimalMark)
        const fraction = raw.split(una.decimalMark)[1]
        // U pp.35–36,85,95. Check the original sign, including -0. Do
        // not infer energy for temperature or an ambiguous unit (e.g. K3).
        const signedEnergy = !reading && unit && ['KWH', 'MWH', 'GWH', '3B'].includes(unit) && raw.startsWith('-')
        const precision = reading
          ? period === 'month'
          : unit === 'KWH' && (annualEnergy || period === 'month' || (period === 'quarter' && fraction?.length > 3))
        if (signedEnergy || (fraction && precision)) issues.push(field)
      } catch {
        issues.push(field)
      }
    }
    const missing = raw === 'NULL' && !issues.includes(field)
    const cci = children.findIndex(s => s.tag === 'CCI')
    const ownOrigin = cci >= 0 && children.slice(0, cci).every(s => s.tag === 'DTM' || s.tag === 'STS')
    const code = reading && ownOrigin ? characteristic(children, true, una) : null
    // U pp.59,98–99. An E22 on QTY+136 cannot describe a meter reading.
    if (reading) {
      if (!code || (missing && code !== 'E27')) issues.push('309')
    } else if (children.some(s => s.tag === 'CCI' && segmentComposite(s, 3, una)[0] === 'E22')) {
      issues.push('309')
    }
    // U p.38: 125 is E30-only, 113 is aggregate-only. Code 21 still
    // needs confirmation of daily settlement. It does not prove that context.
    let quality: string | null = null
    const statuses = children.filter(s => s.tag === 'STS')
    if (reading) {
      if (statuses.length) issues.push('520')
    } else if (statuses.length) {
      try {
        const supplied = utiltsPhysicalQuantityQuality(obs, qty, una)
        const applicable = missing
          ? supplied === '46'
          : supplied === '56' || (supplied === '21' && resolution !== 'low')
        if (statuses.length !== 1 || !applicable) issues.push('520')
        else quality = supplied
      } catch {
        issues.push('520')
      }
    } else if (missing) issues.push('520')
    // B.U530 / PROV.A18: preserve physical DTM+597 positions even for
    // duplicates. Never move them to SG5, require them or derive an instant.
    const readingDateReview: S07QuantityReview['readingDateReview'] = reading ? {
      reason: 'source_conflict',
      segmentIndexes: children.filter(s => s.tag === 'DTM' && segmentComposite(s, 1, una)[0] === '597').map(s => s.index),
    } : null
    rows.push({
      segmentIndex: segment.index,
      qualifier,
      value,
      missing,
      characteristic: code,
      quality,
      requiresDailySettlementReview: quality === '21' && !issues.includes('516') && resolution === 'high',
      requiresResolutionReview: quality === '21' && !issues.includes('516') && resolution === 'unknown',
      readingDateReview,
      issues,
    })
  }
  return rows
}

// U pp.36,56,80,85,132. A recognized MEA code is not an agreement.
// Keep LIN ownership and the unit used for precision on the same IDE.
function s07Measurement(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualified: boolean) {
  const stop = tx.observations[0]?.segmentIndex ?? Infinity
  const head = tx.segments.filter(s => s.index < stop)
  const measurements = head.filter(s => s.tag === 'MEA')
  const [mea] = measurements
  const units = mea && segmentComposite(mea, 3, una)
  const unit = measurements.length === 1 && inUtiltsHeaderSlot(tx, mea) && exact(mea) &&
    mea.elements[1] === 'AAZ' && (qualified || (mea.elements.length === 4 && !mea.elements[2] && units.length === 1))
    ? units[0] || null : null
  const products = head.filter(s => s.tag === 'LIN')
  const [lin] = products
  const product = lin && segmentComposite(lin, 3, una)
  const activeEnergy = products.length === 1 && exact(lin) && inUtiltsHeaderSlot(tx, lin) &&
    product.length === 4 && product[0] === '8716867000030' && !product[1] && !product[2] && product[3] === '9'
  return { unit, activeEnergy, hasProduct: products.length > 0 }
}

/** One source-qualified S07 IDE. Keep even repeated SEQ labels distinct. */
function reviewS07Observations(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, qualified: boolean): S07ObservationReview[] {
  const { transactionIndex } = tx
  const interval = utiltsHeaderDtm(tx, '354', una)
  const { value: n, format } = interval ?? {}
  const resolution = utiltsQualityResolution(interval)
  const period: S07Period = n === '1' && format === '802' ? 'month' : n === '15' && format === '806' ? 'quarter' : 'unresolved'
  const measurement = s07Measurement(tx, una, qualified)
  // Preserve unit-only diagnostics on incomplete excerpts. A conflicting
  // product cannot supply energy semantics, even when MEA says KWH.
  const unit = measurement.hasProduct && !measurement.activeEnergy ? null : measurement.unit
  const annualEnergy = measurement.activeEnergy && n === '1' && format === '801'
  const seen = new Set<string>()
  return tx.observations.map(obs => {
    const meter = reviewMeter(obs, seen, qualified)
    const registerStatus = s07Register(obs, meter.registerId, period)
    const issues: S07ObservationReview['issues'] = []
    if (['invalid', 'missing', 'unexpected'].includes(registerStatus)) issues.push('527')
    if (['invalid', 'invalid_check_digit', 'unexpected'].includes(meter.status)) issues.push('224')
    return {
      transactionIndex,
      transactionId: tx.transactionId,
      observationIndex: obs.observationIndex,
      sequence: obs.observationId,
      segmentIndex: obs.segmentIndex,
      meter,
      registerStatus,
      issues,
      quantities: s07Quantities(obs, period, unit, annualEnergy, resolution, una),
    }
  })
}
function element(segment: EdifactTokenizedSegment, index: number, komponent: number, una: EdifactServiceStringAdvice): string | null {
  const varde = segmentComposite(segment, index, una)[komponent]
  return varde === undefined ? null : varde.trim()
}

type S07Presence = 'present' | 'missing' | 'invalid'
type S07AreaReview = S07Presence | 'unexpected' | 'omitted' | 'unresolved'
type S07TransactionReview = {
  locationLimitExceeded: boolean
  energyUnitReview: 'kwh' | 'agreement_review' | 'unresolved'
  transactionIndex: number
  transactionId: string | null
  segmentIndex: number
  fields: {
    '209': S07Presence
    '260a': S07AreaReview
    '260b': S07AreaReview
    '260c': S07AreaReview
    '264': S07Presence | 'source_conflict'
    '513': S07Presence | 'agreement_review'
  }
}

// U 25.A-5 s. 54–55, 57, 78, 85, 88–89 och 124–127. AV09. En läsbar
// identitet styrker varken anläggningens avtalskoppling eller ett mandat.
function reviewS07Transaction(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice, units: readonly string[], qualified: boolean): S07TransactionReview {
  const head = tx.segments.filter(segment => segment.index < (tx.observations[0]?.segmentIndex ?? Infinity))
  const locations = head.filter(s => s.tag === 'LOC')
  function location(qualifier: string): S07Presence {
    const matches = locations.filter(s => element(s, 1, 0, una) === qualifier)
    if (!matches.length) return 'missing'
    const [loc] = matches
    const code = segmentComposite(loc, 1, una)
    const [value, list, agency, ...extra] = segmentComposite(loc, 2, una)
    if (matches.length !== 1 || !inUtiltsHeaderSlot(tx, loc) || !exact(loc) || (!qualified && (loc.elements.length !== 3 || extra.length)) ||
        code.length !== 1 || code[0] !== qualifier || !value || value.trim() !== value) return 'invalid'
    if (qualifier !== '172') return Array.from(value).length === 3 && list === 'SVK' && agency === '260' ? 'present' : 'invalid'
    if (list || value.length > 35) return 'invalid'
    if (agency === '89') return 'present'
    if (agency !== '9' || !/^\d{18}$/.test(value)) return 'invalid'
    const sum = [...value].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3), 0)
    return sum % 10 === 0 ? 'present' : 'invalid'
  }

  const { unit, activeEnergy } = s07Measurement(tx, una, qualified)
  function measurement(): S07TransactionReview['fields']['264'] {
    if (!head.some(s => s.tag === 'MEA')) return 'missing'
    if (!unit) return 'invalid'
    // U s.85 tar upp CEL och SEC, men de saknas i bilaga 1 s.126.
    if (unit === 'CEL' || unit === 'SEC') return 'source_conflict'
    return units.includes(unit) ? 'present' : 'invalid'
  }

  // SG7 följer SG5/SG6 och består av högst tre omedelbara CCI/CAV-par.
  const markers = head.filter(s => s.tag === 'CCI' && element(s, 3, 0, una) === 'E12')
  function installationType() {
    if (markers.length !== 1) return null
    const first = head.findIndex(s => s.tag === 'CCI' || s.tag === 'CAV')
    // Vid saknad SEQ får en egenskap i SG12 inte flyttas upp till SG7.
    if (head.slice(0, first).some(s => ['QTY', 'PRI', 'MOA', 'PCD', 'CUX'].includes(s.tag))) return null
    const groups = head.slice(first)
    if (groups.length > 6 || groups.length % 2 ||
        groups.some((s, i) => s.tag !== (i % 2 ? 'CAV' : 'CCI'))) return null
    const [cci] = markers
    const cav = head[head.indexOf(cci) + 1]
    const key = segmentComposite(cci, 3, una)
    const [value, list, agency, ...extra] = segmentComposite(cav, 1, una)
    if (!exact(cci) || !exact(cav) || cci.elements.length !== 4 || cci.elements[1] || cci.elements[2] ||
        (!qualified && key.length !== 3) || key[0] !== 'E12' || key[1] || key[2] !== '260' ||
        cav.elements.length !== 2 || list || agency !== '260' || (!qualified && extra.length)) return null
    return ['E17', 'E18', 'E19', 'E20'].includes(value) ? value : null
  }

  const installation = installationType()
  function area(qualifier: string): S07AreaReview {
    const state = location(qualifier)
    if (state === 'invalid') return state
    if (!installation) return 'unresolved'
    const required = installation === 'E20' ? qualifier !== '239' : qualifier === '239'
    if (required) return state
    return state === 'present' ? 'unexpected' : 'omitted'
  }

  const unitState = measurement()
  return {
    transactionIndex: tx.transactionIndex, transactionId: tx.transactionId, segmentIndex: tx.segmentIndex,
    locationLimitExceeded: locations.length > 3,
    energyUnitReview: !activeEnergy || unitState !== 'present' ? 'unresolved' : unit === 'KWH' ? 'kwh' : 'agreement_review',
    fields: {
      '209': location('172'), '260a': area('239'), '260b': area('232'), '260c': area('233'),
      '264': unitState,
      '513': !markers.length ? 'missing' : !installation ? 'invalid' : installation === 'E19' ? 'agreement_review' : 'present',
    },
  }
}

type Wire = ReturnType<typeof tokenizeEdifact>
function singleCurrentMessage(
  wire: Wire,
  input: { at: string; selectedGuideRevision?: string | null },
) {
  const bgm = wire.segments.filter(s => s.tag === 'BGM')
  const unh = wire.segments.filter(s => s.tag === 'UNH')
  const unt = wire.segments.filter(s => s.tag === 'UNT')
  if (unh.length !== 1 || unt.length !== 1 || bgm.length !== 1) return false
  const id = segmentComposite(unh[0], 1, wire.una)[0]
  const type = segmentComposite(unh[0], 2, wire.una)
  const date = stockholmDatum(input.at)
  const guides = date >= UTILTS_25_A_5_SOURCE.effectiveFrom
    ? resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: date })
    : null
  const revision = input.selectedGuideRevision ?? (guides?.previousGuideGraceActive ? null : guides?.current.guideRevision)
  return Boolean(id?.trim()
    && type.length === 5 && ['UTILTS', 'D', '02B', 'UN'].every((value, i) => type[i] === value)
    && revision === UTILTS_25_A_5_SOURCE.guideRevision
    && guides?.acceptedInbound.some(g => g.associationAssignedCode === type[4] && g.guideRevision === revision && g.primarySource?.sha256 === UTILTS_25_A_5_SOURCE.sha256)
    && segmentComposite(unt[0], 2, wire.una)[0] === id
    && segmentComposite(bgm[0], 1, wire.una)[0] === 'S07'
    && unh[0].index < bgm[0].index
    && bgm[0].index < unt[0].index
    && !wire.segments.some(s => (s.tag === 'UNB' || s.tag === 'UNZ') && s.index > unh[0].index && s.index < unt[0].index)
    && wire.segments.every(s => s.tag !== 'IDE' || (s.index > bgm[0].index && s.index < unt[0].index)))
}

function messageBody(wire: Wire) {
  const start = wire.segments.findIndex(s => s.tag === 'UNH')
  const end = wire.segments.findIndex(s => s.tag === 'UNT')
  const body = wire.segments.slice(start, end)
  if (!body.some(s => s.tag === 'BGM') || body.some(s => s.tag === 'UNB' || s.tag === 'UNZ')) return undefined
  return body
}

// AV09 and D44. Keep only positions and diagnostics in the operator report.
// A reference can repeat and cannot identify the physical IDE by itself.
// Never infer a reading date, transfer a sibling's time or change the ACK.
export function s07ReceiptReview(input: { rawPayload: string | null | undefined; at: string; selectedGuideRevision: string }) {
  try {
    if (!input.rawPayload) return undefined
    const wire = tokenizeEdifact(input.rawPayload)
    if (!singleCurrentMessage(wire, input)) return undefined
    const body = messageBody(wire)
    if (!body) return undefined
    const transactions = canonicalUtiltsTransactions(body, wire.una, 0)
    if (!transactions.length) return undefined
    const grammar = validateUnsmGrammar(wire, { direction: 'inbound' })
    const qualified = grammar.qualification === 'qualified' && grammar.syntaxOk
    const units = utiltsRegelKoder('UTILTS-MOTT-264-KOD', input.at)
    return report(input.selectedGuideRevision,
      transactions.map(tx => reviewS07Transaction(tx, wire.una, units, qualified)),
      transactions.flatMap(tx => reviewS07Observations(tx, wire.una, qualified)))
  } catch {
    // An unreadable original stays in manual review without inferred fields.
    return undefined
  }
}

function report(guideRevision: string, s07Transactions: S07TransactionReview[], s07Observations: S07ObservationReview[]) {
  type DateReview = {
    observationIndex: number
    quantitySegmentIndex: number
    missingReading: boolean
    registerStatus: S07ObservationReview['registerStatus']
    meterStatus: S07ObservationReview['meter']['status']
    reason: 'source_conflict'
    segmentIndexes: number[]
  }
  type FieldIssue = { observationIndex: number; segmentIndex: number; fields: string[] }
  const transactions = s07Transactions.map(tx => ({
    transactionIndex: tx.transactionIndex,
    segmentIndex: tx.segmentIndex,
    fields: tx.fields,
    locationLimitExceeded: tx.locationLimitExceeded,
    energyUnitReview: tx.energyUnitReview,
    readingCount: 0,
    energyCount: 0,
    readingDates: [] as DateReview[],
    dailySettlementReview: [] as { observationIndex: number; quantitySegmentIndex: number }[],
    resolutionReview: [] as { observationIndex: number; quantitySegmentIndex: number }[],
    fieldIssues: [] as FieldIssue[],
  }))
  for (const obs of s07Observations) {
    const tx = transactions[obs.transactionIndex]
    if (!tx || tx.transactionIndex !== obs.transactionIndex || s07Transactions[obs.transactionIndex].transactionId !== obs.transactionId)
      return undefined
    const { observationIndex } = obs
    if (obs.issues.length) tx.fieldIssues.push({ observationIndex, segmentIndex: obs.segmentIndex, fields: obs.issues })
    for (const qty of obs.quantities) {
      if (qty.issues.length) tx.fieldIssues.push({ observationIndex, segmentIndex: qty.segmentIndex, fields: qty.issues })
      if (qty.qualifier === '136') {
        tx.energyCount++
        if (qty.requiresResolutionReview)
          tx.resolutionReview.push({ observationIndex, quantitySegmentIndex: qty.segmentIndex })
        if (qty.requiresDailySettlementReview)
          tx.dailySettlementReview.push({ observationIndex, quantitySegmentIndex: qty.segmentIndex })
        continue
      }
      tx.readingCount++
      if (qty.readingDateReview) tx.readingDates.push({
        observationIndex,
        quantitySegmentIndex: qty.segmentIndex,
        missingReading: qty.missing,
        registerStatus: obs.registerStatus,
        meterStatus: obs.meter.status,
        reason: qty.readingDateReview.reason,
        segmentIndexes: qty.readingDateReview.segmentIndexes,
      })
    }
  }
  return { guideRevision, transactions }
}
