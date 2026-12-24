import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import {
  type CanonicalUtiltsObservation,
  type CanonicalUtiltsTransaction,
  utiltsHeaderDtm,
  utiltsPhysicalQuantityQuality,
} from './canonicalObservationScope'
import { canonicalUtiltsDecimal } from './exactDecimal'

export type ObservationFinding = Pick<CanonicalUtiltsTransaction, 'messageIndex' | 'transactionIndex' | 'transactionId'> & {
  observationIndex: number | null
  segmentIndex: number
  field: '508' | '520' | '521' | '527'
  status: 'error' | 'review'
  reason: 'invalid_resolution' | 'hourly_agreement_unverified' | 'invalid_quality' | 'register_required' |
    'E97' | 'quantity_limit_unverified' | 'missing_peak' | 'invalid_peak'
}

// F05. On receipt, unused C506 components do not identify the register.
function hasOwnRegister(obs: CanonicalUtiltsObservation) {
  const refs = obs.references.filter(ref => ref.qualifier === 'AES')
  const [ref] = refs
  if (refs.length !== 1 || !ref.directReferenceSlot || !ref.value || ref.value.trim() !== ref.value || ref.value.length > 70) return false
  if (obs.references.length > 2 || (ref === obs.references[1] && ref.segmentIndex !== obs.references[0].segmentIndex + 1)) return false
  return obs.segments.find(segment => segment.index === ref.segmentIndex)?.elements.length === 2
}

/** Diagnostics for a received transaction. No receipt, delivery or policy decisions. */
export function checkUtiltsObservations(
  code: string, tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice,
): ObservationFinding[] {
  const findings: ObservationFinding[] = []
  const { transactionId, transactionIndex, messageIndex } = tx
  function add(
    observationIndex: number | null, segmentIndex: number, field: ObservationFinding['field'],
    status: ObservationFinding['status'], reason: ObservationFinding['reason'],
  ) {
    findings.push({ transactionId, transactionIndex, messageIndex, observationIndex, segmentIndex, field, status, reason })
  }

  // F04. Presence requirements belong to the message profile. NY.29 permits 508 for peak power.
  const resolution = tx.segments.find(s => s.tag === 'DTM' && segmentComposite(s, 1, una)[0]?.trim() === '354')
  if (resolution && ['E31', 'E66', 'S02', 'S03', 'S05', 'S07'].includes(code)) {
    const dtm = utiltsHeaderDtm(tx, '354', una)
    const valid = dtm && (dtm.format === '806'
      ? ['15', '60'].includes(dtm.value)
      : ['801', '802', '804'].includes(dtm.format) && dtm.value === '1')
    if (!valid || (code === 'S02' && dtm.format !== '802')) {
      add(null, resolution.index, '508', 'error', 'invalid_resolution')
    } else if (dtm.format === '806' && dtm.value === '60') {
      add(null, resolution.index, '508', 'review', 'hourly_agreement_unverified')
    }
  }

  for (const obs of tx.observations) {
    const index = obs.observationIndex
    if ((code === 'E66' || code === 'S07') && obs.quantities.some(q => q.qualifier === '220') && !hasOwnRegister(obs)) {
      add(index, obs.segmentIndex, '527', 'error', 'register_required')
    }
    for (const qty of obs.quantities) {
      // F08. Product-specific prohibitions (including S01 shares) stay in fieldMatrixConditions.
      if (code === 'E31' && qty.qualifier === '136') {
        try {
          utiltsPhysicalQuantityQuality(obs, qty, una)
        } catch {
          add(index, qty.segmentIndex, '520', 'error', 'invalid_quality')
        }
      }
      if (code !== 'E66' || qty.qualifier !== '42') continue
      if (qty.value === 'NULL') {
        add(index, qty.segmentIndex, '521', 'review', 'missing_peak')
        continue
      }
      // NY.29. E90 needs a documented product limit, which is not on the wire.
      try {
        if (canonicalUtiltsDecimal(qty.value ?? '', una.decimalMark) === '0') {
          add(index, qty.segmentIndex, '521', 'error', 'E97')
        } else {
          add(index, qty.segmentIndex, '521', 'review', 'quantity_limit_unverified')
        }
      } catch {
        add(index, qty.segmentIndex, '521', 'error', 'invalid_peak')
      }
    }
  }
  return findings
}
