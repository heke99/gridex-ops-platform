// Ediel audit 2026-12-02 F2: the shared service-envelope syntax authority must
// not accept an interchange whose service string advice, syntax identifier or
// character repertoire is invalid. Before, validateEdifactEnvelope (and thus
// validateEdifactSyntax) answered ok for a UNA with a space release character
// or alphanumeric separators, UNB/S001 "XXXX:3", "UNOC" without version,
// "UNOC:9" (which also skipped the UNB date check), and data characters outside
// the declared repertoire. That leads to a positive CONTRL for corrupt data.
// T24-A-6 §6/§6.1: PRODAT/UTILTS/APERAK use UNOC:3 (C0, DEL and C1 are not UNOC
// data); CONTRL may use UNOB:2.
import { describe, expect, it } from 'vitest'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'

function interchange(input: { una?: string; syntax?: string; ftx?: string; separator?: string } = {}) {
  const segments = [
    `UNB+${input.syntax ?? 'UNOC:3'}+7365560000003:14+7359992000004:14+261201:1200+REF1`,
    'UNH+1+APERAK:D:96A:UN:E2SE6A',
    'BGM+313+DOC1+9',
    `FTX+AAO+++${input.ftx ?? 'Mätpunkten är okänd'}`,
    'UNT+4+1',
    'UNZ+1+REF1',
  ]
  return `${input.una ?? ''}${segments.join(`'${input.separator ?? ''}`)}'`
}

function codes(raw: string) {
  return validateEdifactEnvelope(raw).issues.filter(issue => issue.severity === 'error').map(issue => issue.code)
}

function syntaxCodes(raw: string) {
  return validateEdifactSyntax({ raw_payload: raw, message_family: 'APERAK', message_code: 'APERAK', status: 'received',
    syntax_check_status: null, validation_report: null, failure_reason: null } as unknown as Parameters<typeof validateEdifactSyntax>[0])
    .issues.filter(issue => issue.severity === 'error').map(issue => issue.code)
}

describe('accepted service syntax (positive regressions)', () => {
  it.each([
    ['UNOC:3 with Swedish letters', interchange()],
    ['UNOC:3 with Latin-1 symbols', interchange({ ftx: 'Pris 5 kr/kWh, ±2 %, §4, ÅÄÖ é ü ß' })],
    ['default UNA', interchange({ una: "UNA:+.? '" })],
    ['custom UNA with comma decimal mark', interchange({ una: "UNA:+,? '" })],
    ['CRLF between segments', interchange({ separator: '\r\n' })],
    ['LF between segments', interchange({ separator: '\n' })],
    ['released separators in data', interchange({ ftx: "A?+B?:C?'D??E" })],
    ['CONTRL-style UNOB:2', interchange({ syntax: 'UNOB:2', ftx: 'Plain ascii text' })],
    ['UNOA:2 upper-case text', interchange({ syntax: 'UNOA:2', ftx: 'OBJECT NOT FOUND' })],
  ])('%s', (_name, raw) => {
    expect(codes(raw)).toEqual([])
    expect(validateEdifactEnvelope(raw).syntaxOk).toBe(true)
  })
})

describe('service string advice (UNA)', () => {
  it.each([
    ['space as release character', "UNA:+. ?'"],
    ['alphanumeric component separator', "UNAX+.? '"],
    ['alphanumeric segment terminator', "UNA:+.? Z"],
    ['duplicate separators', "UNA++.? '"],
    ['decimal mark equal to a separator', "UNA:+:? '"],
    ['letter as decimal mark', "UNA:+D? '"],
    ['non-space repetition position for syntax 3', "UNA:+.?*'"],
  ])('rejects %s', (_name, una) => {
    const raw = una.endsWith("'") ? interchange({ una }) : `${una}UNB+UNOC:3+1:14+2:14+261201:1200+REF1ZUNH+1+APERAK:D:96A:UN:E2SE6AZUNT+2+1ZUNZ+1+REF1Z`
    expect(codes(raw)).toContain('una_service_string_invalid')
    expect(validateEdifactEnvelope(raw).syntaxOk).toBe(false)
  })
})

describe('syntax identifier (UNB/S001)', () => {
  it.each([
    ['unknown identifier', 'XXXX:3'],
    ['identifier without version', 'UNOC'],
    ['unsupported version', 'UNOC:9'],
    ['syntax version 4 (not Ediel)', 'UNOC:4'],
    ['extra component', 'UNOC:3:1'],
    ['lower-case identifier', 'unoc:3'],
    ['UTF-8 identifier outside the Ediel profile', 'UNOY:3'],
  ])('rejects %s', (_name, syntax) => {
    const raw = interchange({ syntax })
    expect(codes(raw)).toContain('unb_syntax_identifier_invalid')
    expect(syntaxCodes(raw)).toContain('unb_syntax_identifier_invalid')
  })

  it('still checks the UNB date when the version is unsupported', () => {
    const raw = interchange({ syntax: 'UNOC:9' }).replace('261201:1200', '991399:2599')
    expect(validateEdifactEnvelope(raw).syntaxOk).toBe(false)
  })
})

describe('character repertoire', () => {
  it.each([
    ['euro sign under UNOC', 'UNOC:3', 'Avgift 10 €'],
    ['C0 control under UNOC', 'UNOC:3', 'Text\u0001här'],
    ['replacement character under UNOC', 'UNOC:3', 'Tr�sk'],
    ['C1 control under UNOC', 'UNOC:3', 'Text\u0085'],
    ['DEL under UNOC', 'UNOC:3', 'Text\u007f'],
    ['tab inside data under UNOC', 'UNOC:3', 'A\tB'],
    ['Swedish letters under UNOA', 'UNOA:2', 'MÄTPUNKT'],
    ['Latin-1 under UNOB', 'UNOB:2', 'Café'],
  ])('rejects %s', (_name, syntax, ftx) => {
    const raw = interchange({ syntax, ftx })
    expect(codes(raw)).toContain('character_repertoire_invalid')
    expect(syntaxCodes(raw)).toContain('character_repertoire_invalid')
  })

  it('does not echo the offending data in the diagnostic', () => {
    const issue = validateEdifactEnvelope(interchange({ ftx: 'Hemlig € text' })).issues
      .find(entry => entry.code === 'character_repertoire_invalid')
    expect(issue?.message).not.toContain('Hemlig')
    expect(issue?.message).toContain('U+20AC')
  })
})
