import { prodatAssociationCodes } from '../rulebook/guideRegistry'
import { EDIFACT_MESSAGE_REFERENCE_CONSTRAINTS } from './edifactReferenceConstraints'
import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact } from './edifactTokenizer'

// R44.3 FK-ENV and FK-CONTRL (T, UNB/UNH and §16 UCI).
// Only for our own output. A received extra field has a separate assessment.
const envelopeTypes = new Set(EDIFACT_MESSAGE_REFERENCE_CONSTRAINTS.profiles.map(p => p.technicalProfile.join(':')))
// The 0062 constraints alone do not list every published PRODAT edition.
for (const code of prodatAssociationCodes()) {
  envelopeTypes.add('PRODAT:D:97A:UN:' + code)
  envelopeTypes.add('APERAK:D:96A:UN:' + code)
}
const contrl = 'CONTRL:2:2:UN:EDIEL2'

export function outboundEnvelopeExclusions(raw: string): string[] {
  const { segments, una } = tokenizeEdifact(raw)
  const fields: string[] = []
  let type = ''
  let hasContrl = false
  let hasEnvelope = false
  for (const segment of segments) {
    if (segment.tag === 'UNT') type = ''
    if (!['UNH', 'UCI'].includes(segment.tag)) continue
    const physical = { ...segment, raw: segmentUntrimmedRaw(segment) }
    const parts = (index: number) => segmentComposite(physical, index, una)
    const check = (index: number, first: string, second?: string) => {
      const values = parts(index)
      if (values[0]) fields.push(first)
      if (second && values[1]) fields.push(second)
      if (values.slice(second ? 2 : 1).some(Boolean)) fields.push(first)
    }
    if (segment.tag === 'UNH') {
      const components = parts(2)
      type = components.slice(0, 5).join(':')
      if (type !== contrl && !envelopeTypes.has(type)) continue
      hasEnvelope = true
      if (type === contrl) hasContrl = true
      check(3, 'UNH/0068')
      check(4, 'UNH/S010/0070', 'UNH/S010/0073')
    } else if (segment.tag === 'UCI' && type === contrl) {
      check(5, 'UCI/0085')
      check(6, 'UCI/0013')
      check(7, 'UCI/S011/0098', 'UCI/S011/0104')
    }
  }
  if (hasEnvelope) {
    for (const segment of segments.filter(s => s.tag === 'UNB')) {
      const physical = { ...segment, raw: segmentUntrimmedRaw(segment) }
      const password = segmentComposite(physical, 6, una)
      if (password[0] || password.slice(2).some(Boolean)) fields.push('UNB/S005/0022')
      if (password[1]) fields.push('UNB/S005/0025')
      if (segmentComposite(physical, 8, una).some(Boolean)) fields.push('UNB/0029')
      if (hasContrl && segmentComposite(physical, 9, una).some(Boolean)) fields.push('UNB/0031')
      if (segmentComposite(physical, 10, una).some(Boolean)) fields.push('UNB/0032')
    }
  }
  return fields
}
