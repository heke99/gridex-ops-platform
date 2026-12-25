// r4456: NY.06, NY.20, NY.21, NY.22, NY.25, NY.26, NY.27, R5.20, R5.23
import { createHash } from 'node:crypto'
import { reviewProdatValues } from '@/lib/ediel/prodat/outboundValueReview'
import { expect, it } from 'vitest'
import { matchesAckRoute } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { checkInterchangeFile } from '@/lib/ediel/ack/ombudContrl'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { getUtiltsApplicationReferenceTarget, isStaticUtiltsApplicationReferenceAllowed } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { renderProdatDateField } from '@/lib/ediel/prodat/prodatDateFields'
import { parseInterchange, splitInterchangePerMessage } from '@/lib/ediel/core/parsedInterchange'
import { singleMessage } from '@/lib/ediel/utilts/receivedStructuralSources'
import { prodatPartySegment } from '@/lib/ediel/prodat/render/segments'
import { validateProdatFreeText } from '@/lib/ediel/prodat/prodatFreeText'
import { utiltsQuantityUnitGuideIssues } from '@/lib/ediel/utilts/quantityUnitScope'
import { applyUtiltsEffectiveDatePolicyToRuntimeResult, runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { isUtiltsAperakSourceText } from '@/lib/ediel/utilts/aperakSourceText'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { blocked, line, raw, input } from './fixtures/prodat-register'

it('NY.06 resolves the requested target and rejects a request naming itself', () => {
  const request = { messageCode: 'E73', requestedMessageCode: 'E66', applicationReference: '23-DGI-E66-T' }
  expect(getUtiltsApplicationReferenceTarget(request)).toBe('E66')
  expect(isStaticUtiltsApplicationReferenceAllowed(request)).toBe(true)
  expect(isStaticUtiltsApplicationReferenceAllowed({ ...request, applicationReference: '23-DDQ-E73-S' })).toBe(false)
})

it.each([['FR', '207'], ['DO', '208']])('NY.20 checks country on the correct %s party', (party, field) => {
  const payload = raw([
    ['NAD','FR',['11111','160','SVK'],'','','','','','','SE'],
    ['NAD','DO',['22222','160','SVK'],'','','','','','','SE'], line('1','A'),
  ])
  const withCountry = (value: string) => payload.replace(new RegExp('(NAD\\+' + party + "[^']*)SE'"), "$1" + value + "'")
  expect(blocked(payload, [field])).toBe(false)
  expect(blocked(withCountry(''), [field])).toBe(true)
  const role = party === 'FR' ? 'FR' : 'DO'
  expect(prodatPartySegment(role, '12345')).toBe('NAD+' + role + '+12345:160:SVK+++++++SE')
  expect(() => prodatPartySegment(role, '12345', '')).toThrow()
})

it.each(['Z04', 'Z06', 'Z10'])('NY.21 / NY.25 checks both counters and subline indicator on %s', code => {
  const payload = raw([line('1','A','1'), line('2','A','2'), line('3','B','1'), line('4','B','2')], code)
  expect(blocked(payload, undefined, code)).toBe(false)
  for (const bad of [payload.replace('LIN+3+', 'LIN+1+'), payload.replace('B:::89+1:1', 'B:::89+1:3'),
    payload.replace('A:::89+1:2', 'A:::89+2:2')]) {
    expect(blocked(bad, undefined, code)).toBe(true)
  }
})

it('NY.22 distinguishes original and replacement from an unsupported function', () => {
  const original = raw([line('1','A')])
  expect(blocked(original, ['204'])).toBe(false)
  expect(blocked(original.replace('+9+AB', '+5+AB'), ['204'])).toBe(false)
  expect(blocked(original.replace('+9+AB', '+7+AB'), ['204'])).toBe(true)
})

it.each(['210', '211', '216', '302'])('NY.25 preserves summer calendar midnight in %s', field => {
  expect(renderProdatDateField(field, '2027-07-12')).toContain(':202707120000:203')
  expect(() => renderProdatDateField(field, '2027-02-29')).toThrow()
  expect(renderProdatDateField(field, '2027-07-12T00:00:00+01:00')).toContain(':202707120000:203')
})

it('NY.26 / NY.27 / R5.23 checks actual header diagnostics and the invalid value independently', () => {
  const errors = (value: string) => {
    const source = energyHandoffMessage()
    source.raw_payload = source.raw_payload!.replace('+9+AB', '+' + value + '+AB')
    return runUtiltsRuntimeForMessage(source).ackPlan.utiltsHeaderRejection?.applicationErrors ?? []
  }
  expect(errors('9')).toEqual([])
  expect(errors('5')).toEqual([])
  expect(errors('7')).toMatchObject([{ fieldCode: '204', text: 'INCORRECT DATA 7' }])
  expect(errors('')).toMatchObject([{ fieldCode: '204', text: 'MANDATORY FIELD MISSING' }])
  expect(isUtiltsAperakSourceText('42', 'Ogiltig kod')).toBe(false)
})

function double(payload: string) {
  const body = payload.slice(payload.indexOf('UNH+'), payload.indexOf('UNZ+'))
  const next = body.replace('UNH+1+', 'UNH+2+').replace(/(UNT\+\d+\+)1'/, "$12'")
  return payload.replace('UNZ+1+', next + 'UNZ+2+')
}

it('R5.20 separates two PRODAT documents', () => {
  const documents = double(raw([line('1','A')]).replace('UNH+M+', 'UNH+1+').replace("+M'", "+1'"))
  const parts = splitInterchangePerMessage(parseInterchange(documents))
  expect(parts).toHaveLength(2)
  parts.forEach((value, i) => {
    expect(parseInterchange(value).messages).toHaveLength(1)
    expect(value).toContain('UNH+' + (i + 1) + '+PRODAT')
  })
})

it('R5.20 requires one UTILTS in the structural source guard', () => {
  const payload = energyHandoffMessage().raw_payload!
  expect(singleMessage(payload, 'UTILTS')).not.toBeNull()
  expect(singleMessage(double(payload), 'UTILTS')).toBeNull()
})

it('R5.20 isolates APERAK references when splitting a PRODAT response', () => {
  const wire = "UNA:+.? 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+F3++23-DDQ-PRODAT'" +
    "UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++34'RFF+ACW:DOC1'UNT+4+1'" +
    "UNH+2+APERAK:D:96A:UN:E2SE6A'BGM+++34'RFF+ACW:DOC2'UNT+4+2'UNZ+2+F3'"
  const parts = splitInterchangePerMessage(parseInterchange(wire))
  expect(parts).toHaveLength(2)
  expect(parts[0]).toContain('ACW:DOC1')
  expect(parts[0]).not.toContain('ACW:DOC2')
  expect(parts[1]).toContain('ACW:DOC2')
  expect(parts[1]).not.toContain('ACW:DOC1')
})

it('NY.25 validates each text component and the component count', () => {
  const check = (texts: string[]) => validateProdatFreeText(input(raw([['FTX','AAI','','',texts], line('1','A')])))
  const valid = Array<string>(5).fill('Å'.repeat(70))
  expect(check(valid)).toEqual([])
  expect(check([...valid, 'F'])).toMatchObject([{ blocking: true }])
  expect(check(['A'.repeat(71)])).toMatchObject([{ blocking: true }])
})

it('R5.23 distinguishes maximum demand at an individual point from energy', () => {
  const payload = energyHandoffMessage().raw_payload!.replace('QTY+136:500', 'QTY+42:500')
  const issues = (value: string) => utiltsQuantityUnitGuideIssues(value).map(issue => issue.code)
  expect(issues(payload)).toContain('UTILTS_POWER_QUANTITY_UNIT_INVALID')
  expect(issues(payload.replace('MEA+AAZ++KWH', 'MEA+AAZ++KWT'))).not.toContain('UTILTS_POWER_QUANTITY_UNIT_INVALID')
})

// These are the observed gaps. A correction should make its assertion pass
// and Vitest will then require removal of the corresponding fails marker.
for (const party of ['FR', 'DO'] as const) {
  it('NY.20 outbound ' + party + ' should refuse a foreign country', () => {
    expect(() => prodatPartySegment(party, '12345', 'NO')).toThrow()
  })
}

for (const field of ['210', '211', '216', '302']) {
  it('NY.25 outbound ' + field + ' should refuse a non-midnight value', () => {
    expect(() => renderProdatDateField(field, '202707122300')).toThrow()
  })
}

function acceptedFile(payload: string) {
  return checkInterchangeFile(payload, applyInboundServiceCheckModes(checkInboundInterchangeService(payload))).outcome
}

it('R5.20 admits a single E66 at the file boundary', () => {
  expect(acceptedFile(energyHandoffMessage().raw_payload!)).toBe('accepted')
})

it('R5.20 checks UNZ independently of individual E66 content', () => {
  const file = double(energyHandoffMessage().raw_payload!)
  expect(acceptedFile(file)).toBe('accepted')
  expect(acceptedFile(file.replace('UNZ+2+', 'UNZ+1+'))).not.toBe('accepted')
  const mixed = file.replace('QTY+136:500', 'QTY+42:500')
  const parts = splitInterchangePerMessage(parseInterchange(mixed))
  expect(parts).toHaveLength(2)
  expect(parts.map(part => utiltsQuantityUnitGuideIssues(part).length > 0)).toEqual([true, false])
  expect(singleMessage(mixed, 'UTILTS')).toBeNull()
})

it.each(['2027-01-11','2027-03-28','2027-07-12','2027-10-31'])('NY.25 market midnight %s', day=>{
  for(const field of ['210','211','216','302']) {
    const expected = day.replaceAll('-','')+'0000'
    expect(renderProdatDateField(field,day+'T00:00:00+01:00')).toContain(expected)
    expect(renderProdatDateField(field,day+'T01:00:00+02:00')).toContain(expected)
    for(const time of ['00:00:00+02:00','00:01:00+01:00','00:00:01+01:00','00:00:00.001+01:00']) {
      expect(()=>renderProdatDateField(field,day+'T'+time)).toThrow()
    }
  }
})

it('NY.20 / NY.25 tasks are outbound only, including retries',()=>{
  const text = "UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+D+9'NAD+FR+11111:160:SVK+++++++NO'NAD+DO+22222:160:SVK+++++++'LIN+1'DTM+92:202707120001:203'LIN+2'DTM+93:202707120000:203'UNT+9+1'"
  expect(reviewProdatValues(text,'inbound')).toEqual([])
  expect(reviewProdatValues(text,'outbound').map(v=>[v.field,v.line,v.severity])).toEqual([
    ['207',0,'error'],['208',0,'error'],['210',1,'error']])
})

// Feed the effective-date filter an existing finding. This tests preservation,
// without claiming that the runtime itself detects the original deviation.
function retainsE97(maximum: boolean, referenceDate: string, attested = false) {
  const message = energyHandoffMessage()
  if (maximum) message.raw_payload = message.raw_payload!.replace('QTY+136:500', 'QTY+42:500').replace('MEA+AAZ++KWH', 'MEA+AAZ++KWT')
  if (attested) message.raw_payload = message.raw_payload!.replace('QTY+42:500', 'QTY+42:0').replace('8716867000030', '8716867000016')
  const result = runUtiltsRuntimeForMessage(message, { referenceDate })
  const position = { messageIndex: 0, transactionIndex: 0, observationIndex: 0,
    segmentIndex: tokenizeEdifact(message.raw_payload!).segments.find(segment => segment.tag === 'QTY')!.index }
  const issue = {
    kind: 'functional' as const, referenceNumber: 'GRIDEX2607E66001', utiltsPeakPosition: position, severity: 'error' as const, code: 'E97', title: 'E97', description: 'E97',
    utiltsErrCode: 'E97', segment: maximum ? 'QTY+42' : 'QTY+136',
  }
  const findings = { ...result, validation: { ...result.validation, issues: [...result.validation.issues, issue] } }
  const pointPeakLimit = attested ? () => ({
    ...position, companyId: message.company_id!, environment: message.environment, messageId: message.id,
    sourceSha256: createHash('sha256').update(message.raw_payload!).digest('hex'),
    receivedAt: '2026-10-01T20:00:00.000Z', meterPointId: '735999260731000007', limit: '9',
  }) : undefined
  return applyUtiltsEffectiveDatePolicyToRuntimeResult({ message, result: findings, referenceDate, pointPeakLimit })
    .validation.issues.some(entry => entry.utiltsErrCode === 'E97')
}

it('R5.23 isolates the post-cutover treatment of individual E66 quantities', () => {
  expect(retainsE97(true, '2026-09-30')).toBe(true)
  expect(retainsE97(false, '2026-10-01')).toBe(false)
})

it('R5.23 the maximum-demand exception should preserve an existing E97 for field 521', () => {
  expect(retainsE97(true, '2026-10-01')).toBe(false)
  expect(retainsE97(true, '2026-10-01', true)).toBe(true)
})

it('NY.06 verifies the application reference on the return route', () => {
  const payload = energyHandoffMessage().raw_payload!
  const reply = payload.replace('91100:ZZ+21660:ZZ', '21660:ZZ+91100:ZZ')
  const original = tokenizeEdifact(payload)
  expect(matchesAckRoute(tokenizeEdifact(reply), original)).toBe(true)
  expect(matchesAckRoute(tokenizeEdifact(reply.replace('23-DDQ-E66-T', '23-DGI-E66-T')), original)).toBe(false)
})

it('NY.27 keeps the positive acknowledgement literal independent of custom text', () => {
  const message = energyHandoffMessage()
  const rendered = renderAperakEdiel({
    source: { id: message.id, messageFamily: 'UTILTS', messageCode: 'E66', rawPayload: message.raw_payload!,
      messageReceivedAt: message.message_received_at, createdAt: message.created_at },
    refs: { documentReference: 'GRIDEX2607E66MSG001' },
    externalReference: 'REPLY1', transactionReference: 'ANSWER1', outcome: 'positive', messageText: 'Fritt svar',
  })
  expect(rendered.segments.filter(segment => segment.startsWith('FTX+'))).toEqual(['FTX+AAO+++OK'])
})
