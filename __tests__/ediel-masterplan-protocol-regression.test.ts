import { buildEdielInterchangeReference } from '@/lib/ediel/core/referenceRegistry'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { deriveEdielAckDefaults } from '@/lib/ediel/core/ackPolicy'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { renewEdifactWireReferences } from '@/lib/ediel/outbox/interchangeReissue'
import { planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { head, own, source } from './fixtures/prodat-identity'
import { raw, line } from './fixtures/prodat-register'
import { expectOwnReferencePair } from './helpers/p16bHold'
import { describe, expect, it, vi } from 'vitest'
import { buildAckDraftForSource, buildContrlDraft } from '@/lib/ediel/ack'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { evaluateProdatDependentConditions } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { inferEdielFamilyAndCodeFromRawPayload } from '@/lib/ediel/classify'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'

const parentFields = ['END_USER_GROUP', '227', '228', '316', 'INSTALLATION_GROUP', '233', '234', '235', '236', '237']
function parentPolicy(subtype: string, direction: 'inbound' | 'outbound' = 'inbound') {
  return {
    family: 'PRODAT', code: 'Z14', subtype, direction,
    fieldRules: canonicalProdat26AFieldRules('Z14').filter(rule => parentFields.includes(rule.fieldNumber!)),
    prodatDependentConditions: evaluateProdatDependentConditions({ messageCode: 'Z14', facts: { canonicalSubtype: subtype } }),
  } as unknown as CanonicalEdielPolicy
}

describe('masterplan PRODAT parent applicability', () => {
  it('omits Z14N parent groups at construction even when customer and site data are populated', () => {
    const context = {
      code: 'Z14' as const, bgmReference: 'MESSAGE', transactionReference: 'CASE',
      senderEdielId: '12345', legalSenderId: '12345', receiverEdielId: '54321', customerName: 'TEST CUSTOMER',
      customerId: 'CUSTOMER', meterPointId: 'OBJECT', siteAddress: 'TEST STREET',
    }
    const rejected = buildProfiledProdatSegments({ context, variant: 'N', mode: 'test', generatedAt: new Date('2026-09-15T12:00:00Z') })
    expect(rejected.segments.some(segment => segment.startsWith('NAD+UD+') || segment.startsWith('NAD+IT+'))).toBe(false)
    const positive = buildProfiledProdatSegments({ context, variant: 'V', mode: 'test', generatedAt: new Date('2026-09-15T12:00:00Z') })
    expect(positive.segments.some(segment => segment.startsWith('NAD+UD+'))).toBe(true)
    expect(positive.segments.some(segment => segment.startsWith('NAD+IT+'))).toBe(true)
  })
  it('accepts omitted Z14N groups without requiring their children or unrelated business facts', () => {
    expect(validateCanonicalPolicyFields({ policy: parentPolicy('N'), rawSegments: ['CCI++Z13', 'CAV+Z96'] })).toEqual([])
  })
  it('does not require business facts for inapplicable Z14N parent D cells', () => {
    const evaluations = evaluateProdatDependentConditions({ messageCode: 'Z14', facts: { canonicalSubtype: 'N' } })
    for (const field of ['END_USER_GROUP', '227', '228', 'INSTALLATION_GROUP']) {
      expect(evaluations.find(row => row.fieldNumber === field)?.status).toBe('not_required')
    }
  })
  it('retains mandatory children for positive Z14', () => {
    const issues = validateCanonicalPolicyFields({ policy: parentPolicy('V'), rawSegments: [] })
    expect(issues.some(issue => issue.title === 'installation_id saknas')).toBe(true)
    expect(issues.some(issue => issue.title === 'end_user_country saknas')).toBe(true)
  })
  it('ignores incoming inapplicable groups but blocks their outgoing construction', () => {
    // The object wire reason, not the policy snapshot, selects Z14N.
    const rawSegments = ['CCI++Z13', 'CAV+Z96', 'NAD+IT+OBJECT+++STREET', 'NAD+UD+CUSTOMER++NAME+++++SE']
    expect(validateCanonicalPolicyFields({ policy: parentPolicy('N'), rawSegments })).toEqual([])
    expect(validateCanonicalPolicyFields({ policy: parentPolicy('N', 'outbound'), rawSegments })
      .some(issue => issue.code === 'FIELD_MATRIX_FORBIDDEN_FIELD_PRESENT')).toBe(true)
  })
})

describe('masterplan UTILTS ERR acknowledgement profile', () => {
  const source = {
    id: 'audit-source', direction: 'inbound', message_standard: 'edifact',
    message_family: 'UTILTS_ERR', message_code: 'ERR', environment: 'test', test_flag: true,
    sender_ediel_id: '12345', receiver_ediel_id: '54321', application_reference: '23-DDQ-E66-T',
    external_reference: 'ORIGINAL', transaction_reference: 'SOURCE-TX',
    raw_payload: "UNB+UNOC:3+12345:14+54321:14+260910:1200+I++23-DDQ-E66-T++1++1'UNH+M+UTILTS:D:02B:UN:E5SE5A'BGM+ERR::260+ORIGINAL+9+AB'DTM+137:202609101200:203'DTM+735:?+0100:406'MKS+23+E02::260'NAD+MS+12345:SVK:260'NAD+MR+54321:SVK:260'NAD+DDQ'IDE+24+SOURCE-TX'STS+E01::260+41+E51::260'RFF+TN:ORIGINAL-TX'RFF+E66:ORIGINAL-DOC'UNT+13+M'UNZ+1+I'",
  } as unknown as EdielMessageRow
  it.each(['positive', 'negative'] as const)('validates %s stored-ERR acknowledgement through the outbound runtime gate', outcome => {
    const inferred = inferEdielFamilyAndCodeFromRawPayload(source.raw_payload!)
    expect(inferred.messageCode).toBe('UTILTS_ERR')
    const draft = buildAckDraftForSource({
      sourceMessage: { ...source, message_code: inferred.messageCode! }, ackFamily: 'APERAK', outcome,
      applicationErrors: outcome === 'negative' ? [{ ercCode: '41', fieldCode: '209', text: 'MANDATORY FIELD MISSING' }] : null,
    })
    const result = validateRulebookMessage({
      family: 'APERAK', code: 'APERAK', direction: 'outbound', mode: 'send', environment: 'test',
      businessDate: '2026-09-15', version: draft.messageVersion, rawPayload: draft.rawPayload!,
      applicationReference: draft.applicationReference,
      parsedPayload: { ...draft.parsedPayload, canonicalSourceMessageFamily: 'UTILTS_ERR' },
    })
    expect(result.issues).toEqual([])
    expect(result.ok).toBe(true)
    expect(draft.rawPayload).toContain('DOC+ERR::260+ORIGINAL')
    expect(draft.rawPayload).not.toContain('DOC+UTILTS_ERR')
    expect(draft.rawPayload).toContain(outcome === 'positive' ? 'BGM+312+' : 'BGM+313+')
  })
  it('renders U-APERAK for the stored UTILTS_ERR alias, including original DOC', () => {
    const result = buildAckDraftForSource({ sourceMessage: source, ackFamily: 'APERAK', outcome: 'positive' })
    expect(result.rawPayload).toContain('APERAK:D:04A:UN:E5SE5A')
    expect(result.rawPayload).toContain('BGM+312+')
    expect(result.rawPayload).toContain('DOC+ERR::260+ORIGINAL')
    expect(result.rawPayload).not.toContain('BGM+++34')
    expect(result.messageVersion).toBe('E5SE5A')
  })
  it('retains P-APERAK for PRODAT and rejects an ERR reply loop', () => {
    // A P-family row must contain a P-family wire, not the UTILTS ERR wire
    // from the shared fixture. Keep the original document and actor identities.
    const prodatSource = { ...source, message_family: 'PRODAT', message_code: 'Z01',
      raw_payload: "UNB+UNOC:3+12345:14+54321:14+260910:1200+I++23-DDQ-PRODAT++1++1'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+ORIGINAL+9+AB'DTM+137:202609101200:203'DTM+ZZZ:1:805'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735123456789012345:::9'RFF+LI:SOURCE-LI'UNT+9+M'UNZ+1+I'",
    } as EdielMessageRow
    // Both known own references are preserved in one ERC (P16B resolved,
    // E2SE6A): the actual final builder renders the P-APERAK.
    expectOwnReferencePair([String(buildAckDraftForSource({ sourceMessage: prodatSource, ackFamily: 'APERAK' }).rawPayload)])
    expect(() => buildAckDraftForSource({ sourceMessage: { ...source, message_family: 'PRODAT', message_code: 'Z01' }, ackFamily: 'APERAK' }))
      .toThrow(expect.objectContaining({disposition:expect.objectContaining({code:'EDIEL_ACK_ORIGINAL_LEGAL_PARTIES_UNQUALIFIED'})}))
    expect(() => buildAckDraftForSource({ sourceMessage: source, ackFamily: 'UTILTS_ERR' })).toThrow()
  })
})

function atReplyDate<T>(date: string, render: () => T): T {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(date + 'T10:00:00Z'))
    return render()
  } finally {
    vi.useRealTimers()
  }
}

function prodatReply(date: string, code = 'Z03', point = '735123456789012345') {
  const original = raw([...head(), line('1', point, undefined, '9'), ['RFF', ['LI', 'OWN-A']]], code)
    .replace('UNOC:3+S+R+', 'UNOC:3+12345:14+54321:14+').replace("23-DDQ-PRODAT'", "23-DDQ-PRODAT++1++1'")
  const sourceMessage = { ...source(original, code), company_id: '10000000-0000-4000-8000-000000000001' }
  return atReplyDate(date, () => {
    const draft = buildAckDraftForSource({ sourceMessage, ackFamily: 'APERAK', outcome: 'positive' })
    return { original, response: draft.rawPayload! }
  })
}

const pFields = [
  ['UNB0026', /(UNB[^']*?\+)23-DDQ-PRODAT/, 'ACK_ORIGINAL_TECHNICAL_ROUTE_MISMATCH'],
  ['UNH0057', /(UNH\+[^+]+\+APERAK:D:96A:UN:)E2SE[67]A/, 'ACK_APERAK_PROFILE_INVALID'],
  ['A204', /(BGM\+\+\+)34/, 'ACK_PRODAT_MESSAGE_FUNCTION_INVALID'],
  ['A205', /(DTM\+137:)\d{12}/, 'ACK_APERAK_DOCUMENT_DATE_INVALID'],
  ['A255', /(RFF\+ACW:)D/, 'ACK_PRODAT_ORIGINAL_DOCUMENT_INVALID'],
  ['A207', /(NAD\+FR\+)54321/, 'ACK_APERAK_LEGAL_PARTY_INVALID'],
  ['A208', /(NAD\+DO\+)12345/, 'ACK_APERAK_LEGAL_PARTY_INVALID'],
  ['A902', /(ERC\+)100/, 'ACK_APERAK_ACCEPTANCE_CODE_INVALID'],
  ['A905', /(FTX\+AAO\+\+\+)OK/, 'ACK_APERAK_OWN_TEXT_INVALID'],
] as const

it.each(pFields.flatMap(([field, pattern, code]) => [
  { field, pattern, code, date: '2026-10-01', version: 'E2SE6A' },
  { field, pattern, code, date: '2027-04-14', version: 'E2SE7A' },
]))('P APERAK $version blocks missing $field', ({ date, version, pattern, code }) => {
  const { original, response } = prodatReply(date)
  expect(response).toContain('APERAK:D:96A:UN:' + version)
  const policy = resolveCanonicalEdielPolicy({
    family: 'APERAK', messageCode: 'APERAK', direction: 'outbound', referenceDate: date,
    associationAssignedCode: version, applicationReference: '23-DDQ-PRODAT', mode: 'send',
  })
  const check = (rawPayload: string) => {
    const wire = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({
      policy, rawPayload, rawSegments: wire.segments.map(s => s.raw), una: wire.una, sourceRawPayload: original,
    })
  }
  expect(check(response)).toEqual([])
  const mutated = response.replace(pattern, '$1')
  expect(mutated).not.toBe(response)
  expect(check(mutated)).toContainEqual(expect.objectContaining({ code, blocking: true }))
})

it('P APERAK UNH0057 applies the inbound window for the older P-APERAK profile', () => {
  const rawPayload = prodatReply('2026-10-01').response
  const received = (date: string) => validateRulebookMessage({
    family: 'APERAK', code: 'APERAK', direction: 'inbound', mode: 'parse', environment: 'test',
    admissionAt: date + 'T10:00:00Z', version: 'E2SE6A', rawPayload, applicationReference: '23-DDQ-PRODAT',
    parsedPayload: { canonicalSourceMessageFamily: 'PRODAT' },
  })
  expect(received('2027-04-14').issues).toEqual([])
  expect(received('2027-04-14').ok).toBe(true)
  expect(received('2027-04-14').canonicalPolicy?.guide.associationAssignedCode).toBe('E2SE6A')
  expect(received('2027-04-15').ok).toBe(false)
  expect(prodatReply('2027-04-14').response).toContain('APERAK:D:96A:UN:E2SE7A')
})

const pDates = ['2026-10-01', '2027-04-14']

it.each(pDates)('P APERAK %s A209 keeps the Z03 object and omits Z07 for Z13 without an object id', date => {
  expect(prodatReply(date).response).toContain("RFF+Z07:735123456789012345'")
  const z13 = prodatReply(date, 'Z13', '').response
  expect(z13).not.toContain('RFF+Z07')
  expect(z13).toContain("RFF+LI:OWN-A'")
})

it.each(pDates)('P APERAK %s A226 and A904 distinguish a missing LI from an accepted object', date => {
  const positive = prodatReply(date).response
  expect(positive).toContain("RFF+LI:OWN-A'")
  expect(positive).toContain("ERC+100::260'FTX+AAO+++OK'")
  const sourceMessage = source(raw([...head(), ...own('1', '735123456789012345', null)], 'Z01'), 'Z01')
  const plan = resolveCanonicalRuntimeDecision(sourceMessage).responsePlan.find(p => p.family === 'APERAK')
  expect(plan?.outcome).toBe('negative')
  const draft = atReplyDate(date, () => buildAckDraftForSource({
    sourceMessage, ackFamily: 'APERAK', outcome: 'negative', applicationErrors: plan?.applicationErrors,
  }))
  expect(draft.rawPayload).not.toContain('RFF+LI:')
  expect(draft.rawPayload).toContain("ERC+41::260'FTX+AAO++226::260+Ärendereferens saknas")
})

it.each(pDates)('P APERAK %s A903 uses the business reason for ERC 40 and A904 uses the field for 42', date => {
  const point = '735123456789012345'
  const sourceMessage = source(raw([...head(), ...own('1', point, 'CASE-A')], 'Z01'), 'Z01')
  const render = (ercCode: string, fieldCode: string, text: string) => atReplyDate(date, () => buildAckDraftForSource({
    sourceMessage, ackFamily: 'APERAK', outcome: 'negative',
    applicationErrors: [{ ercCode, fieldCode, text, referenceQualifier: 'Z07', referenceNumber: point, lineItemReference: 'CASE-A' }],
  }).rawPayload)
  expect(render('40', '105', 'Anläggningen kan inte identifieras')).toContain("ERC+40::260'FTX+AAO++105::260+")
  expect(render('42', '260', 'Felaktigt Nätområdesid BAD')).toContain("ERC+42::260'FTX+AAO++260::260+")
})

it.each([
  ['2026-10-01', 'E2SE6A'], ['2027-04-14', 'E2SE7A'],
] as const)('P APERAK A901 validates optional arrival at %s for %s', (date, version) => {
  const { response } = prodatReply(date)
  expect(response).toContain("DTM+178:202609301300:203'")
  const validate = (rawPayload: string) => validateRulebookMessage({
    family: 'APERAK', code: 'APERAK', direction: 'outbound', mode: 'send', environment: 'test',
    admissionAt: date + 'T10:00:00Z', version, rawPayload, applicationReference: '23-DDQ-PRODAT',
    parsedPayload: { canonicalSourceMessageFamily: 'PRODAT' },
  })
  expect(validate(response).issues).toEqual([])
  expect(validate(recountEdifactUnt(response.replace("DTM+178:202609301300:203'", ''))).ok).toBe(true)
  expect(validate(response.replace('178:202609301300', '178:202402292359')).ok).toBe(true)
  for (const bad of ['202702292359:203', '202602301300:203', '202609302400:203', '202609301300:102', ':203']) {
    const result = validate(response.replace('178:202609301300:203', '178:' + bad))
    expect(result.ok).toBe(false)
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: 'FIELD_MATRIX_FIELD_FORMAT_INVALID', fieldPath: 'DTM/A901', blocking: true,
    }))
  }
})

describe('CONTRL physical routing and original UCI', () => {
  it.each([
    { sender: '12345:ZZ:FROM', receiver: '54321:ZZ:TO', indicator: '1' },
    { sender: '12345', receiver: '54321', indicator: '' },
    { sender: '12345::FROM', receiver: '54321:ZZ', indicator: '' },
    { sender: '12345:ZZ', receiver: '54321::TO', indicator: '1' },
  ])('reflects $sender and $receiver with test indicator "$indicator"', ({ sender, receiver, indicator }) => {
    const raw_payload = [
      `UNB+UNOC:3+${sender}+${receiver}+260930:1200+ORIG++23-DDQ-PRODAT++1${indicator ? '++1' : ''}`,
      'UNH+M+PRODAT:D:97A:UN:E2SE6A', 'BGM+Z01+DOC+9+NA', 'UNT+3+M', 'UNZ+1+ORIG', '',
    ].join("'")
    const sourceMessage = {
      id: 'source', company_id: null, direction: 'inbound', message_standard: 'edifact',
      message_family: 'PRODAT', message_code: 'Z01', raw_payload,
      environment: indicator ? 'production' : 'test', test_flag: indicator ? 0 : 1,
    } as unknown as EdielMessageRow
    const draft = buildContrlDraft({ sourceMessage, outcome: 'negative' })
    const wire = tokenizeEdifact(draft.rawPayload)
    expect(wire.segments.map(s => s.tag)).toEqual(['UNB', 'UNH', 'UCI', 'UNT', 'UNZ'])
    const [unb, unh, uci, unt, unz] = wire.segments
    expect(segmentComposite(uci, 1, wire.una)).toEqual(['ORIG'])
    expect(segmentComposite(uci, 2, wire.una)).toEqual(sender.split(':'))
    expect(segmentComposite(uci, 3, wire.una)).toEqual(receiver.split(':'))
    expect(segmentComposite(uci, 4, wire.una)).toEqual(['4'])
    expect(segmentComposite(unb, 2, wire.una)[0]).toBe('54321')
    expect(segmentComposite(unb, 3, wire.una)[0]).toBe('12345')
    expect(segmentComposite(unb, 11, wire.una)).toEqual([indicator])
    expect(draft.testFlag).toBe(Number(indicator))
    expect(segmentComposite(unh, 2, wire.una)).toEqual(['CONTRL', '2', '2', 'UN', 'EDIEL2'])
    expect(segmentComposite(unt, 1, wire.una)).toEqual(['3'])
    expect(segmentComposite(unt, 2, wire.una)).toEqual(segmentComposite(unh, 1, wire.una))
    expect(segmentComposite(unz, 1, wire.una)).toEqual(['1'])
    expect(segmentComposite(unz, 2, wire.una)).toEqual(segmentComposite(unb, 5, wire.una))
  })
})

it.each(['0008', '0014'])('CONTRL UNB %s permits omission and 14 decoded characters but holds 15', field => {
  for (const address of ['', 'ABCDEFGHIJKLM+', 'ABCDEFGHIJKLM+N']) {
    const suffix = address ? ':' + address.replace('+', '?+') : ''
    const sender = '12345:ZZ' + (field === '0014' ? suffix : '')
    const receiver = '54321:ZZ' + (field === '0008' ? suffix : '')
    const rawPayload = `UNB+UNOC:3+${sender}+${receiver}+260930:1200+ORIG++23-DDQ-PRODAT++1++1'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+DOC+9+NA'UNT+3+M'UNZ+1+ORIG'`
    const plan = planOmbudContrl({
      rawPayload, interchangeReference: 'ANSWER', messageReference: 'R',
      serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(rawPayload)),
    })
    const draft = () => buildContrlDraft({
      sourceMessage: { id: 'source', direction: 'inbound', message_standard: 'edifact',
        message_family: 'PRODAT', message_code: 'Z01', raw_payload: rawPayload, environment: 'test',
      } as EdielMessageRow, outcome: 'negative',
    })
    if (address.length === 15) {
      expect(plan).toEqual({ status: 'held', reason: 'contrl_source_syntax_unqualified' })
      expect(draft).toThrow(/CONTRL kräver.*14 tecken/)
      continue
    }
    if (plan.status !== 'planned') throw new Error(plan.reason)
    for (const payload of [plan.rawPayload, draft().rawPayload]) {
      const wire = tokenizeEdifact(payload)
      for (const side of [2, 3]) {
        const expected = side === (field === '0008' ? 2 : 3) ? address : ''
        expect(segmentComposite(wire.segments[0], side, wire.una)[2] ?? '').toBe(expected)
      }
    }
  }
})

// T 24.A r7. Expected wires are independent of the production envelope codec.
it.each([
  {
    label: 'PRODAT winter positive', createdAt: '2026-12-31T23:07:00Z',
    input: "UNA:+.? 'UNB+UNOC:3+12345:ZZ:FROM+7350000000001:14:TO+261231:2359+IC1++23-DDQ-PRODAT++1++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612312359:203'UNT+4+1'UNZ+1+IC1'",
    outcome: 'positive', interchangeReference: 'ANSWER1', messageReference: 'A1',
    expected: "UNA:+.? 'UNB+UNOC:3+7350000000001:14:TO+12345:ZZ:FROM+270101:0007+ANSWER1++23-DDQ-PRODAT++++1'UNH+A1+CONTRL:2:2:UN:EDIEL2'UCI+IC1+12345:ZZ:FROM+7350000000001:14:TO+1'UNT+3+A1'UNZ+1+ANSWER1'",
  },
  {
    label: 'UTILTS summer negative with wrong UNT count', createdAt: '2026-07-14T22:08:00Z',
    input: "UNA:+.? 'UNB+UNOC:3+7350000000001:14+54321:ZZ+260714:2359+IC2++23-DDK-E31-T++1'UNH+2+UTILTS:D:02B:UN:E5SE5A'BGM+E31+DOC2+9'UNT+4+2'UNZ+1+IC2'",
    outcome: 'negative', interchangeReference: 'ANSWER2', messageReference: 'A2',
    expected: "UNA:+.? 'UNB+UNOC:3+54321:ZZ+7350000000001:14+260715:0008+ANSWER2++23-DDK-E31-T'UNH+A2+CONTRL:2:2:UN:EDIEL2'UCI+IC2+7350000000001:14+54321:ZZ+4'UNT+3+A2'UNZ+1+ANSWER2'",
  },
  {
    label: 'UTILTS summer positive with correct UNT count', createdAt: '2026-07-14T22:08:00Z',
    input: "UNA:+.? 'UNB+UNOC:3+7350000000001:14+54321:ZZ+260714:2359+IC2++23-DDK-E31-T++1'UNH+2+UTILTS:D:02B:UN:E5SE5A'BGM+E31+DOC2+9'UNT+3+2'UNZ+1+IC2'",
    outcome: 'positive', interchangeReference: 'ANSWER2', messageReference: 'A2',
    expected: "UNA:+.? 'UNB+UNOC:3+54321:ZZ+7350000000001:14+260715:0008+ANSWER2++23-DDK-E31-T'UNH+A2+CONTRL:2:2:UN:EDIEL2'UCI+IC2+7350000000001:14+54321:ZZ+1'UNT+3+A2'UNZ+1+ANSWER2'",
  },
  {
    label: 'no application reference and long escaped original', createdAt: '2026-12-10T10:00:00Z',
    input: "UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+261210:1059+123456789012?+XY'UNH+3+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOC3+9'UNT+9+3'UNZ+1+123456789012?+XY'",
    outcome: 'negative', interchangeReference: 'ANSWER3', messageReference: 'A3',
    expected: "UNA:+.? 'UNB+UNOC:3+54321:ZZ+12345:ZZ+261210:1100+ANSWER3'UNH+A3+CONTRL:2:2:UN:EDIEL2'UCI+123456789012?+X+12345:ZZ+54321:ZZ+4'UNT+3+A3'UNZ+1+ANSWER3'",
  },
])('CONTRL complete wire $label', ({ input, expected, outcome, createdAt, interchangeReference, messageReference }) => {
  const result = planOmbudContrl({
    rawPayload: input, createdAt: new Date(createdAt), interchangeReference, messageReference,
    serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(input)),
  })
  if (result.status !== 'planned') throw new Error(result.reason)
  expect(result.outcome).toBe(outcome)
  expect(result.rawPayload).toBe(expected)
})

function automaticContrl(original: string) {
  const raw_payload = `UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+261231:2359+${original}++23-DDQ-PRODAT++1++1'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612312359:203'UNT+4+M'UNZ+1+${original}'`
  const draft = buildContrlDraft({
    sourceMessage: { id: original, direction: 'inbound', message_standard: 'edifact', message_family: 'PRODAT',
      message_code: 'Z04', environment: 'test', interchange_reference: original, raw_payload,
    } as EdielMessageRow, outcome: 'positive',
  })
  const { rawPayload, interchangeReference } = draft
  if (!rawPayload || !interchangeReference) throw new Error('Missing CONTRL payload or reference')
  return { ...draft, rawPayload, interchangeReference }
}

it('CONTRL automatic UNB 0020 and UNH 0062 follow their own trailers and preserve UCI on reissue', () => {
  const ids = new Set<string>()
  for (const original of ['FIRST', 'SECOND', 'FIRST']) {
    const draft = automaticContrl(original)
    const wire = tokenizeEdifact(draft.rawPayload)
    const [unb, unh, uci, unt, unz] = wire.segments
    expect(wire.segments.map(s => s.tag)).toEqual(['UNB', 'UNH', 'UCI', 'UNT', 'UNZ'])
    const ref = segmentComposite(unb, 5, wire.una)[0]
    const message = segmentComposite(unh, 1, wire.una)[0]
    expect(ref).toMatch(/^[A-F0-9]{14}$/)
    expect(ids.has(ref)).toBe(false)
    ids.add(ref)
    expect(message).toBe('1')
    expect(draft.interchangeReference).toBe(ref)
    expect(draft.parsedPayload).toMatchObject({ generatedInterchangeReference: ref, generatedMessageReference: message })
    expect(segmentComposite(unt, 2, wire.una)).toEqual([message])
    expect(segmentComposite(unz, 2, wire.una)).toEqual([ref])
    expect(segmentComposite(uci, 1, wire.una)).toEqual([original])
    let seq = 0
    const retry = renewEdifactWireReferences(draft.rawPayload, () => 'REISSUE' + ++seq)
    const next = tokenizeEdifact(retry.rawPayload)
    expect(segmentComposite(next.segments[0], 5, next.una)).toEqual(['REISSUE1'])
    expect(segmentComposite(next.segments[4], 2, next.una)).toEqual(['REISSUE1'])
    expect(segmentComposite(next.segments[1], 1, next.una)).toEqual(['REISSUE2'])
    expect(segmentComposite(next.segments[3], 2, next.una)).toEqual(['REISSUE2'])
    expect(next.segments[2].raw).toBe(uci.raw)
  }
})

// Focused in-memory namespace trigger. No delivery, tenant RPC or native DB claim.
it('CONTRL UNB 0020 collision across companies rolls back even with a different UNH and UCI', async () => {
  const db = new PGlite()
  try {
    const snapshot = readFileSync('supabase/schema.sql', 'utf8')
    const migration = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
    const loadFunction = async (name: string) => {
      const start = snapshot.indexOf('CREATE FUNCTION ' + name + '(')
      const sql = snapshot.slice(start).match(/^CREATE FUNCTION [\s\S]*?AS (\$\w*\$)[\s\S]*?\1;/)?.[0]
      if (!sql) throw new Error(name)
      await db.exec(sql.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
    }
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema extensions; create schema gridex_utilts_binding; create schema gridex_ediel_ack_guide;
      create function extensions.digest(bytea,text) returns bytea language sql immutable as 'select sha256($1)';`)
    await db.exec(snapshot.match(/CREATE TABLE public\.ediel_messages \([\s\S]*?\n\);/)![0])
    await db.exec('alter table public.ediel_messages add primary key(id)')
    await loadFunction('gridex_utilts_binding.wire_tokens_by_split_v1')
    await loadFunction('gridex_utilts_binding.wire_tokens_v1')
    await loadFunction('gridex_ediel_ack_guide.utilts_reference_constraints_v1')
    await db.exec(migration('20260930171116_ediel_wire_reference_namespace'))
    await loadFunction('gridex_ediel_wire_namespace.keys')
    await db.exec(migration('20261208530000_ediel_wire_namespace_legacy_ledger'))
    const uid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const insert = (id: number, company: number, raw: string) => db.query(
      "insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload) values($1,$2,'test','outbound','CONTRL','CONTRL',$3)",
      [uid(id), uid(company), raw])
    const first = automaticContrl('FIRST')
    const second = automaticContrl('SECOND')
    await insert(1, 101, first.rawPayload)
    const changed = second.rawPayload.replace('UNH+1+', 'UNH+2+').replace("UNT+3+1'", "UNT+3+2'")
    const collision = changed.replaceAll(second.interchangeReference, first.interchangeReference)
    expect(collision).toContain("UNH+2+CONTRL:2:2:UN:EDIEL2'UCI+SECOND+")
    await expect(insert(2, 102, collision)).rejects.toThrow('ediel_wire_reference_namespace_collision')
    expect((await db.query('select id from ediel_messages')).rows).toEqual([{ id: uid(1) }])
    await insert(2, 102, changed)
    const owners = await db.query("select company_id, wire_reference from gridex_ediel_wire_namespace.reservations where reference_kind='UNB' order by company_id")
    expect(owners.rows).toEqual([{ company_id: uid(101), wire_reference: first.interchangeReference },
      { company_id: uid(102), wire_reference: second.interchangeReference }])
  } finally {
    await db.close()
  }
}, 30000)

// FK-ENV. Isolate technical envelope behaviour from business payload validation.
const envelopeCases = [
  ['PRODAT', 'Z03', 'PRODAT', '2027-03-31', 'PRODAT:D:97A:UN:E2SE6A'],
  ['PRODAT', 'Z03', 'PRODAT', '2027-04-01', 'PRODAT:D:97A:UN:E2SE7A'],
  ['APERAK', 'APERAK', 'PRODAT', '2027-03-31', 'APERAK:D:96A:UN:E2SE6A'],
  ['APERAK', 'APERAK', 'PRODAT', '2027-04-01', 'APERAK:D:96A:UN:E2SE7A'],
  ['UTILTS', 'E66', 'UTILTS', '2026-12-10', 'UTILTS:D:02B:UN:E5SE5A'],
  ['APERAK', 'APERAK', 'UTILTS', '2026-12-10', 'APERAK:D:04A:UN:E5SE5A'],
] as const

it.each(envelopeCases)('FK-ENV %s %s from %s on %s full envelope and 0062 limits', (family, code, sourceMessageFamily, referenceDate, token) => {
  const { messageTypeToken } = selectRulebookVersion({ family, code, sourceMessageFamily, referenceDate })
  const { requiresContrl } = deriveEdielAckDefaults({ family, code })
  const prodat = sourceMessageFamily === 'PRODAT'
  const application = prodat ? '23-DDQ-PRODAT' : '23-DDQ-E66-T'
  const create = (messageReference: string) => EdifactEnvelopeCodec.encode({
    sender: '12345', receiver: '54321', interchangeReference: 'OWN',
    senderSubAddress: prodat ? 'RETURN' : null, receiverSubAddress: prodat ? 'DEST' : null,
    applicationReference: application, acknowledgementRequest: requiresContrl,
    environment: prodat ? 'test' : 'production', createdAt: new Date(referenceDate + 'T09:05:00Z'),
    messages: [{ messageTypeToken, messageReference, businessSegments: ['BGM+X', 'FTX+AAO+++A?+B'] }],
  })
  const parties = prodat ? '12345:ZZ:RETURN+54321:ZZ:DEST' : '12345:ZZ+54321:ZZ'
  const clock = referenceDate === '2027-03-31' ? '270331:1105' : referenceDate === '2027-04-01' ? '270401:1105' : '261210:1005'
  const wire = create('1234567890123+')
  const expected = `UNA:+.? 'UNB+UNOC:3+${parties}+${clock}+OWN++${application}++1${prodat ? '++1' : ''}'UNH+1234567890123?++${token}'BGM+X'FTX+AAO+++A?+B'UNT+4+1234567890123?+'UNZ+1+OWN'`
  expect(wire).toBe(expected)
  expect(validateEdifactEnvelope(wire).syntaxOk).toBe(true)
  expect.soft(() => create('1234567890123+X')).toThrow('edifact_message_reference_length_invalid')
  const oversized = wire.replaceAll('1234567890123?+', '1234567890123?+X')
  expect(validateEdifactEnvelope(oversized).issues.filter(i => i.code === 'message_reference_length_invalid')).toHaveLength(2)
})

it.each(['PRODAT', 'APERAK'])('FK-ENV P27 %s inbound rejects long references even with matching UNT', family => {
  const token = family === 'PRODAT' ? 'PRODAT:D:97A:UN:E2SE7A' : 'APERAK:D:96A:UN:E2SE7A'
  const rawPayload = `UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+270401:1200+I++23-DDQ-PRODAT++1++1'UNH+123456789012345+${token}'BGM+++27'UNT+3+123456789012345'UNZ+1+I'`
  const result = validateRulebookMessage({
    rawPayload, family, code: family === 'PRODAT' ? 'Z03' : 'APERAK', direction: 'inbound', environment: 'test',
    companyId: '10000000-0000-4000-8000-000000000001', admissionAt: '2027-04-01T10:00:00Z', mode: 'parse',
  })
  expect(result.ok).toBe(false)
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'message_reference_length_invalid', blocking: true }))
})

it('FK-ENV checks UNH uniqueness and each UNT and UNZ trailer independently', () => {
  const create = (second: string) => EdifactEnvelopeCodec.encode({
    sender: '12345', receiver: '54321', interchangeReference: 'OWN', environment: 'test',
    acknowledgementRequest: true, applicationReference: '23-DDQ-PRODAT',
    messages: ['A', second].map(messageReference => ({
      messageReference, messageTypeToken: 'APERAK:D:96A:UN:E2SE7A', businessSegments: ['BGM+++27'],
    })),
  })
  expect(() => create('A')).toThrow('edifact_message_reference_duplicate')
  const good = create('B')
  expect(validateEdifactEnvelope(good).syntaxOk).toBe(true)
  expect(good).toContain("UNT+3+B'UNZ+2+OWN'")
  for (const [bad, code] of [
    [good.replace('UNH+B+', 'UNH+A+').replace("UNT+3+B'", "UNT+3+A'"), 'duplicate_message_reference'],
    [good.replace('UNT+3+B', 'UNT+4+B'), 'unt_count_mismatch'],
    [good.replace('UNT+3+B', 'UNT+3+C'), 'unt_unh_reference_mismatch'],
    [good.replace('UNZ+2+OWN', 'UNZ+1+OWN'), 'unz_count_mismatch'],
    [good.replace('UNZ+2+OWN', 'UNZ+2+OTHER'), 'unz_unb_reference_mismatch'],
  ]) {
    const result = validateEdifactEnvelope(bad)
    expect(result.syntaxOk).toBe(false)
    expect(result.issues).toContainEqual(expect.objectContaining({ code, severity: 'error' }))
  }
})

it('FK-ENV P27 SQL forward applies 0062 to both positions and preserves existing grants', async () => {
  const db = new PGlite()
  try {
    const read = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
    const lexer = read('20260923135706_ediel_utilts_consumption_binding_v1')
    const previous = read('20261001044856_ediel_source_profile_message_reference_bounds')
    const fn = 'gridex_ediel_ack_guide.message_reference_profile_violation_v1'
    await db.exec('create schema gridex_utilts_binding; create schema gridex_ediel_ack_guide')
    await db.exec('create role anon;create role authenticated;create role service_role;')
  const MIGRATIONS = [
  '20261208610000_ediel_rule_editions.sql',
  '20261208610100_ediel_rule_edition_publish.sql',
  '20261208710100_ediel_rule_edition_brp_bortfall.sql',
  '20261208729000_ediel_rule_edition_s3_kundinfo.sql',
  '20261210610000_ediel_rule_edition_s6_regelregister.sql',
  '20261212590000_ediel_rule_edition_s7_s13_faltkatalog.sql',
  '20261213290000_ediel_rule_edition_s8_s10_rest.sql',
  '20261213700000_ediel_rule_edition_regelmatris_v57.sql',

]
  await db.exec("CREATE TABLE public.ediel_messages(id uuid,company_id uuid,environment text,direction text,raw_payload text)")
  const wireSchema = readFileSync('supabase/schema.sql', 'utf8')
  await db.exec('CREATE SCHEMA gridex_ediel_wire_namespace;')
  const coverageStart = wireSchema.indexOf('CREATE TABLE gridex_ediel_wire_namespace.coverage (')
  await db.exec(wireSchema.slice(coverageStart,wireSchema.indexOf(');',coverageStart)+2))
  const ledgerStart = wireSchema.indexOf('CREATE TABLE gridex_ediel_wire_namespace.legacy_ledger (')
  await db.exec(wireSchema.slice(ledgerStart,wireSchema.indexOf(');',ledgerStart)+2))
  await db.exec('ALTER TABLE gridex_ediel_wire_namespace.legacy_ledger ADD PRIMARY KEY (singleton)')
  for (const fnName of ['keys_fingerprint_v1','inspect_legacy_v1']) {
    const start = wireSchema.indexOf('CREATE FUNCTION gridex_ediel_wire_namespace.'+fnName+'()')
    await db.exec(wireSchema.slice(start,wireSchema.indexOf('$$;',start)+3))
  }

  for (const name of MIGRATIONS) await db.exec(readFileSync("supabase/migrations/"+name,"utf8"))
    await db.exec(lexer.slice(lexer.indexOf('CREATE FUNCTION gridex_utilts_binding.wire_tokens_v1'),
      lexer.indexOf('REVOKE ALL ON FUNCTION gridex_utilts_binding.wire_tokens_v1')))
    await db.exec(previous.slice(previous.indexOf('CREATE FUNCTION ' + fn), previous.indexOf('END $$;') + 7))
    await db.exec(`revoke all on function ${fn}(text) from public`)
    const identity = async () => (await db.query(`select oid, proowner, proacl::text, provolatile, proconfig
      from pg_proc where oid = '${fn}(text)'::regprocedure`)).rows
    const before = await identity()
    const invalid = async (token: string, header: string, trailer: string) => {
      const raw = `UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+270401:1200+I++23-DDQ-PRODAT++1++1'UNH+${header}+${token}'BGM+++27'UNT+3+${trailer}'UNZ+1+I'`
      return (await db.query<{ invalid: boolean }>(`select ${fn}($1) invalid`, [raw])).rows[0].invalid
    }
    const valid = '1234567890123?+'
    const long = valid + 'X'
    expect(await invalid('PRODAT:D:97A:UN:E2SE7A', long, long)).toBe(false)
    await db.exec(read('20261216000709_ediel_p27_message_reference_bounds'))
    expect(await identity()).toEqual(before)
    for (const [, , , , token] of envelopeCases) {
      expect(await invalid(token, valid, valid)).toBe(false)
      expect(await invalid(token, long, valid)).toBe(true)
      expect(await invalid(token, valid, long)).toBe(true)
    }
    expect(await invalid('CONTRL:2:2:UN:EDIEL2', long, long)).toBe(false)
  } finally {
    await db.close()
  }
}, 30000)

it.each(envelopeCases)('FK-ENV UNB 0020 %s %s from %s on %s allocates and reissues without changing the route', (family, code, sourceFamily, date, token) => {
  const allocate = () => buildEdielInterchangeReference()
  const original = allocate()
  const raw = EdifactEnvelopeCodec.encode({
    sender: '12345', receiver: '54321', interchangeReference: original, environment: 'test',
    applicationReference: sourceFamily === 'PRODAT' ? '23-DDQ-PRODAT' : '23-DDQ-E66-T',
    acknowledgementRequest: deriveEdielAckDefaults({ family, code }).requiresContrl,
    createdAt: new Date(date + 'T09:00:00Z'),
    messages: [{ messageTypeToken: token, messageReference: 'MSG', businessSegments: ['BGM+X+DOC', 'RFF+ACW:ORIGINAL'] }],
  })
  const retry = renewEdifactWireReferences(raw, allocate)
  const next = retry.renewed[original]
  expect(original).toMatch(/^[A-F0-9]{14}$/)
  expect(next).toMatch(/^[A-F0-9]{14}$/)
  expect(next).not.toBe(original)
  expect(retry.rawPayload).toBe(raw.replaceAll(original, next).replaceAll('MSG', retry.renewed.MSG).replace('+DOC', '+' + retry.renewed.DOC))
  expect(EdifactEnvelopeCodec.decode(retry.rawPayload).interchangeReference).toBe(next)
  expect(retry.rawPayload).toContain("UNZ+1+" + next + "'")
  expect(validateEdifactEnvelope(retry.rawPayload).syntaxOk).toBe(true)
  expect(() => renewEdifactWireReferences(raw, () => original)).toThrow('ediel_interchange_reference_invalid')
})

it('FK-ENV UNB 0020 renews ordinary alphanumeric references matching inherited property names', () => {
  const raw = "UNA:+.? 'UNB+UNOC:3+12345:ZZ+54321:ZZ+261210:1200+constructor++23-DDQ-PRODAT++1++1'UNH+toString+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC+9'UNT+3+toString'UNZ+1+constructor'"
  expect(validateEdifactEnvelope(raw).syntaxOk).toBe(true)
  let index = 0
  const retry = renewEdifactWireReferences(raw, () => 'NEW' + ++index)
  expect(retry.rawPayload).toBe(raw.replaceAll('constructor', 'NEW1').replaceAll('toString', 'NEW2').replace('DOC', 'NEW3'))
})
