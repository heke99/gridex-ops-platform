import { expect, it } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { fieldRulesForMessage, fieldRulePresent, validateFieldMatrixPayload } from '@/lib/ediel/rulebook/fieldMatrix'
import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { resolveUtiltsHeaderGuideIssues } from '@/lib/ediel/utilts/headerGuide'

// R44.3 U25, pages 50–51, 53–54 and 62. Synthetic header samples only.
const fields = ['311', '312', '202', '203', '204', '313', '205', '206', '501', '502', '207', '208', '509']
const profiles = [
  ['S02', 'S02', 'S', 'E04'],
  ['S03', 'S03', 'S', 'E04'],
  ['E31', 'E31', 'T', 'E02'],
  ['E66', 'E66', 'T', 'E02'],
  ['S05', 'S05', 'S', 'E03'],
  ['S07', 'S07', 'S', 'E03'],
  ['E73', 'S02', 'S', 'E04'],
  ['E74', 'S03', 'S', 'E04'],
]
const at = '2026-12-13T10:00:00Z'
for (const [code, target, suffix, phase] of profiles) {
  const cases = fields.map((field, i) => {
    const [page, row] =
      code === 'E73' || code === 'E74'
        ? [62, i + 5]
        : code === 'S02' || code === 'S03'
          ? i < 8
            ? [50, i + 4]
            : [51, i - 5]
          : i < 4
            ? [53, i + 4]
            : [54, i - 1]
    return { id: 'FK-U-F-0' + page + '-1-' + String(row).padStart(2, '0') + '/' + code, field }
  })
  it.for(cases)('$id', ({ field }, { task }) => {
    const rule = fieldRulesForMessage('UTILTS', code).find((r) => r.fieldNumber === field && r.scope === 'header')!
    expect(rule.requirement).toBe('required')
    const application = '23-DDQ-' + target + '-' + suffix
    function run(omit = '', shadow = false) {
      const source = [
        'UNB+UNOC:3+91100+21660+261213:1000+I++' + (omit === '311' ? '' : application),
        'UNH+M+UTILTS:D:02B:UN:' + (omit === '312' ? '' : 'E5SE5A'),
        'BGM+' +
          (omit === '202' ? '' : code) +
          (code.startsWith('S') ? ':SVK' : ':') +
          ':260+' +
          (omit === '203' ? '' : 'DOC') +
          '+' +
          (omit === '204' ? '' : '9') +
          '+' +
          (omit === '313' ? '' : 'AB'),
        omit === '205' ? '' : 'DTM+137:202612131000:203',
        omit === '206' ? '' : 'DTM+735:?+0100:406',
        omit === '501' ? '' : 'MKS+23+' + (omit === '502' ? '' : phase) + '::260',
        omit === '207' ? '' : 'NAD+MS+91100:SVK:260',
        omit === '208' ? '' : 'NAD+MR+21660:SVK:260',
        omit === '509' ? '' : 'NAD+DDQ',
        'IDE+24+TX',
        ...(shadow ? ['NAD+DDQ+21660:SVK:260', 'NAD+MS+91100:SVK:260', 'NAD+MR+21660:SVK:260'] : []),
      ].filter(Boolean)
      const raw = [...source, 'UNT+' + source.length + '+M', 'UNZ+1+I'].join("'") + "'"
      const tokens = tokenizeEdifact(raw)
      const wire = {
        family: 'UTILTS',
        code,
        mode: 'parse' as const,
        una: tokens.una,
        rawSegments: tokens.segments.map((s) => s.raw),
        applicationReference: EdifactEnvelopeCodec.decode(raw).applicationReference,
      }
      const issues = validateFieldMatrixPayload(wire, [rule])
        .filter((i) => i.blocking)
        .map((i) => i.code)
      const guide = resolveUtiltsHeaderGuideIssues({ raw_payload: raw, created_at: at, message_received_at: at }, code)
        .filter((i) => i.aperakFieldCode === field)
        .map((i) => i.aperakErcCode)
      return { present: fieldRulePresent(rule, wire), issues, guide }
    }
    const full = run()
    const absent = run(field)
    Object.assign(task.meta, { code, target, phase, application, field, full, absent })
    expect(full).toEqual({ present: true, issues: [], guide: [] })
    expect(absent.present).toBe(false)
    expect(absent.issues).toContain(rule.errorCodeIfMissing)
    if (['207', '208', '509'].includes(field)) expect(run(field, true).present).toBe(false)
    if (field === '311') {
      expect(
        resolveVerifiedUtiltsApplicationReference({
          messageCode: code,
          applicationReference: application,
          mottagenVid: at,
        }),
      ).toBe(application)
      if (code === 'E66')
        expect(() =>
          resolveVerifiedUtiltsApplicationReference({
            messageCode: code,
            applicationReference: '23-DDQ-E66-A17',
            mottagenVid: at,
          }),
        ).toThrow()
    }
  })
}

it.each([
  ['202', 'BGM+::260+DOC+9+AB'],
  ['203', 'BGM+E66::260++9+AB'],
  ['501', 'MKS++E02::260'],
  ['502', 'MKS+23+::260'],
  ['207', 'NAD+MS+:SVK:260'],
  ['208', 'NAD+MR+:SVK:260'],
  ['205', 'DTM+137::203'],
  ['206', 'DTM+735::406'],
  ['312', 'UNH+M+UTILTS:D::UN::E5SE5A'],
  ['509', 'IDE+24+TX'],
  ['311', 'UNB+UNOC:3+91100+21660+261213:1000+I++'],
])('E66 does not borrow missing %s from another component, IDE or following message', (field, segment) => {
  const rule = fieldRulesForMessage('UTILTS', 'E66').find((r) => r.fieldNumber === field)!
  const rawSegments = [
    segment,
    'UNT+2+M',
    'UNH+N+UTILTS:D:02B:UN:E5SE5A',
    'BGM+E66::260+DOC+9+AB',
    'MKS+23+E02::260',
    'NAD+MS+91100:SVK:260',
    'NAD+MR+21660:SVK:260',
    'NAD+DDQ',
    'DTM+137:202612131000:203',
    'DTM+735:?+0100:406',
  ]
  expect(
    fieldRulePresent(rule, {
      family: 'UTILTS',
      code: 'E66',
      rawSegments,
      applicationReference: '23-DDQ-E66-T',
      mode: 'parse',
    }),
  ).toBe(false)
})
it('preserves empty slots and escaped delimiters with custom UNA', () => {
  const parsed = tokenizeEdifact(
    'UNA*;,! ~UNH;M;UTILTS*D*02B*UN*E5SE5A~BGM;E66**260;DOC!;9;;AB~MKS;23;**260~NAD;DGI~IDE;24;T~NAD;MS;91100*SVK*260~',
  )
  const wire = {
    family: 'UTILTS',
    code: 'E66',
    rawSegments: parsed.segments.map((s) => s.raw),
    una: parsed.una,
    mode: 'parse' as const,
  }
  const rules = fieldRulesForMessage('UTILTS', 'E66')
  for (const field of ['312', '202', '203', '204', '313', '502', '509', '207']) {
    const rule = rules.find((r) => r.fieldNumber === field)!
    expect(fieldRulePresent(rule, wire), field).toBe(!['204', '502', '207'].includes(field))
  }
})

// SG2 presence is distinct from authority and the profile-specific F311 check.
for (const mode of ['parse', 'send'] as const) {
  it(`keeps F509 physical roles and F311 application scope separate in ${mode}`, () => {
    const rule = fieldRulesForMessage('UTILTS', 'E66').find(r => r.fieldNumber === '509')!
    const roles = ['DDK','DDQ','DDX','DEA','DEC','DER','DGG','DGI','EZ','MDR','PQ']
    expect(rule.segmentPath?.split('|')).toEqual(roles.map(role => 'NAD+' + role))
    const present = (...rawSegments: string[]) => fieldRulePresent(rule, { family: 'UTILTS', code: 'E66', mode, rawSegments })
    for (const role of roles) expect(present('NAD+' + role)).toBe(true)
    for (const role of ['MS', 'MR', 'UNKNOWN', '']) expect(present('NAD+' + role, 'IDE+24+TX', 'NAD+DDK')).toBe(false)
    expect(present('UNH+A+UTILTS:D:02B:UN:E5SE5A','UNH+B+UTILTS:D:02B:UN:E5SE5A','NAD+DDK')).toBe(false)
    const applicationReference = '23-DDK-E66-T'
    expect(resolveVerifiedUtiltsApplicationReference({ messageCode: 'E66', applicationReference, mottagenVid: at })).toBe(applicationReference)
    expect(() => resolveVerifiedUtiltsApplicationReference({ messageCode: 'S02', applicationReference: '23-DDK-S02-S', mottagenVid: at })).toThrow()
  })
  it(`keeps the dedicated UTILTS_ERR rules separate in ${mode}`, () => {
    const rules = fieldRulesForMessage('UTILTS_ERR', 'UTILTS_ERR')
    expect(rules.map(rule => rule.fieldKey)).toEqual(['error_message','functional_status','source_reference'])
    const input = { family: 'UTILTS_ERR', code: 'UTILTS_ERR', mode, rawSegments: ['BGM+ERR', 'STS+E01', 'RFF+ACW:ID'] }
    for (const rule of rules) expect(fieldRulePresent(rule, input)).toBe(true)
  })
}
