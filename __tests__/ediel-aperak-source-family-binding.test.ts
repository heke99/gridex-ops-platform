// E058 / GOV-03: behaviour form of the former source-string checks in
// scripts/gridex-aperak-canonical-evidence-regression.cjs. Since steg 6 the guide
// registry binds APERAK through the rule registry and ack.ts takes the wire profile
// from selectRulebookVersion, so the invariants are asserted on the real code.
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: vi.fn() }))
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { buildAperakDraft } from '@/lib/ediel/ack'
import { resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { raw as prodatRaw, line } from './fixtures/prodat-register'
import { head, source } from './fixtures/prodat-identity'

const company = '10000000-0000-4000-8000-000000000001', sourceId = '30000000-0000-4000-8000-000000000001'
const utiltsSource = () => EdifactEnvelopeCodec.encode({ sender: 'TRANSPORT_S', receiver: 'TRANSPORT_R', interchangeReference: 'SOURCEI', environment: 'test', acknowledgementRequest: true,
  applicationReference: '23-DDQ-E66-T', messages: [{ messageReference: 'SOURCEM', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A', businessSegments: ['BGM+E66+SOURCEDOC+9', 'DTM+137:202609301200:203',
    'DTM+735:?+0100:406', 'MKS+23+E02::260', 'NAD+MS+LEGAL_S:SVK:260', 'NAD+MR+LEGAL_R:SVK:260', 'NAD+DDQ', 'IDE+24+T1', 'LOC+172+POINT::9', 'LIN+++8716867000030:::9',
    'DTM+324:202609010000202609010015:719', 'STS+7++E88::260', 'MEA+AAZ++KWH', 'SEQ++1', 'QTY+136:1', 'DTM+597:202609010000:203'] }] })
const utiltsRow = () => ({ id: sourceId, company_id: company, direction: 'inbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E66',
  raw_payload: utiltsSource(), environment: 'test', test_flag: 1 }) as unknown as EdielMessageRow
const prodatRow = () => ({ ...source(prodatRaw([...head(), line('1', '735123456789012345', undefined, '9'), ['RFF', ['LI', 'OWN-A']]], 'Z06'), 'Z06'), company_id: company }) as unknown as EdielMessageRow
const unh = (draft: { rawPayload?: string | null }) => EdifactEnvelopeCodec.decode(draft.rawPayload ?? '').segments.find(s => s.tag === 'UNH')!.raw

afterEach(() => { vi.useRealTimers() })

describe('APERAK follows the source family (guide registry)', () => {
  it('binds PRODAT-origin APERAK to 26-A/E2SE6A and UTILTS-origin to 25-A-3/E5SE5A, never 16-B or a generic guide', () => {
    const prodat = resolveAuthoritativeEdielGuide({ family: 'APERAK', referenceDate: '2026-09-30', associationAssignedCode: 'E2SE6A' })
    expect([prodat.guideRevision, prodat.associationAssignedCode]).toEqual(['26-A', 'E2SE6A'])
    const utilts = resolveAuthoritativeEdielGuide({ family: 'APERAK', referenceDate: '2026-09-30', associationAssignedCode: 'E5SE5A' })
    expect([utilts.guideRevision, utilts.associationAssignedCode]).toEqual(['25-A-3', 'E5SE5A'])
    for (const code of ['E2SE6A', 'E5SE5A']) expect(resolveAuthoritativeEdielGuide({ family: 'APERAK', referenceDate: '2026-09-30', associationAssignedCode: code }).guideRevision).not.toBe('16-B')
    expect(() => resolveAuthoritativeEdielGuide({ family: 'APERAK', referenceDate: '2026-09-30' })).toThrow(/ediel_guide_resolution_ambiguous:APERAK/)
  })

  it('selector and validator fail closed without source family or source-bound profile', () => {
    expect(() => selectRulebookVersion({ family: 'APERAK', code: 'APERAK', referenceDate: '2026-09-30' })).toThrow('ediel_aperak_source_family_required:missing')
    // Without source metadata only a known source-family association selects a guide.
    const aperak = (token: string) => EdifactEnvelopeCodec.encode({ sender: 'A', receiver: 'B', interchangeReference: 'I', environment: 'test', acknowledgementRequest: false,
      applicationReference: '23-DDQ-PRODAT', messages: [{ messageReference: 'M', messageTypeToken: token, businessSegments: ['BGM+++34', 'DTM+137:202609301200:203', 'RFF+ACW:D',
        'NAD+FR+A:160:SVK', 'NAD+DO+B:160:SVK', 'ERC+100::260', 'FTX+AAO+++OK'] }] })
    const descriptions = (token: string) => validateRulebookMessage({ family: 'APERAK', code: 'APERAK', direction: 'inbound', rawPayload: aperak(token), referenceDate: '2026-09-30' } as never).issues.map(i => i.description ?? '')
    expect(descriptions('APERAK:D:96A:UN:E9ZZ9A')).toEqual(['canonical_aperak_source_profile_required:E9ZZ9A'])
    expect(descriptions('APERAK:D:96A:UN:E2SE6A').some(d => d.includes('canonical_aperak_source_profile_required'))).toBe(false)
  })
})

describe('APERAK drafts take their wire profile from the selected version (ack.ts)', () => {
  it('a PRODAT original gets APERAK:D:96A:UN:E2SE6A and a UTILTS original APERAK:D:04A:UN:E5SE5A', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-16T10:00:00+01:00'))
    const prodat = buildAperakDraft({ sourceMessage: prodatRow(), outcome: 'positive' })
    expect([prodat.messageVersion, unh(prodat)]).toEqual(['E2SE6A', expect.stringContaining('APERAK:D:96A:UN:E2SE6A')])
    const utilts = buildAperakDraft({ sourceMessage: utiltsRow(), outcome: 'positive', relatedTransactionReference: 'T1' })
    expect([utilts.messageVersion, unh(utilts)]).toEqual(['E5SE5A', expect.stringContaining('APERAK:D:04A:UN:E5SE5A')])
  })

  it('at the 2027-04-01 period boundary the PRODAT APERAK switches 26-A/E2SE6A -> 27-A/E2SE7A at send time; UTILTS stays E5SE5A', () => {
    const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)) }
    at('2027-03-31T23:59:00+02:00')
    expect(selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT' })).toMatchObject({ selectedVersion: 'E2SE6A', guideRevision: '26-A', messageTypeToken: 'APERAK:D:96A:UN:E2SE6A', acceptedVersions: ['E2SE6A'] })
    at('2027-04-01T00:00:00+02:00')
    expect(selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: 'PRODAT' })).toMatchObject({ selectedVersion: 'E2SE7A', previousVersion: 'E2SE6A', guideRevision: '27-A', messageTypeToken: 'APERAK:D:96A:UN:E2SE7A', acceptedVersions: ['E2SE7A', 'E2SE6A'] })
    for (const family of ['UTILTS', 'UTILTS_ERR'] as const) expect(selectRulebookVersion({ family: 'APERAK', sourceMessageFamily: family })).toMatchObject({ selectedVersion: 'E5SE5A', messageTypeToken: 'APERAK:D:04A:UN:E5SE5A' })
  })

  // 27-A s.SG4/RFF: E2SE7A keeps the own RFF+Z07 / RFF+LI pair in SG4 of one ERC,
  // so the national D.96A widening must follow E2SE7A as well as E2SE6A.
  it.each(['2027-04-01T10:00:00+02:00', '2027-04-14T23:00:00+02:00', '2027-04-15T10:00:00+02:00'])(
    'an E2SE6A PRODAT original answered at %s builds a passing APERAK:D:96A:UN:E2SE7A envelope', (iso) => {
      vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso))
      const draft = buildAperakDraft({ sourceMessage: prodatRow(), outcome: 'positive' })
      expect([draft.messageVersion, unh(draft)]).toEqual(['E2SE7A', expect.stringContaining('APERAK:D:96A:UN:E2SE7A')])
      const refs = EdifactEnvelopeCodec.decode(draft.rawPayload ?? '').segments.filter(s => s.tag === 'RFF').map(s => s.raw)
      expect(refs.some(r => r.startsWith('RFF+Z07:'))).toBe(true)
      expect(refs.some(r => r.startsWith('RFF+LI:OWN-A'))).toBe(true)
    })
})

describe('UNSM grammar: national SG4 own-reference pair', () => {
  const aperak = (version: string, refs: string[]) => EdifactEnvelopeCodec.encode({ sender: 'A', receiver: 'B', interchangeReference: 'I', environment: 'test', acknowledgementRequest: false,
    applicationReference: '23-DDQ-PRODAT', messages: [{ messageReference: 'M', messageTypeToken: `APERAK:D:96A:UN:${version}`, businessSegments: ['BGM+++34', 'DTM+137:202704011200:203', 'RFF+ACW:D',
      'NAD+FR+A:160:SVK', 'NAD+DO+B:160:SVK', 'ERC+100::260', ...refs, 'FTX+AAO+++OK'] }] })
  const errors = (raw: string) => validateUnsmGrammar(raw).issues.filter(i => i.severity === 'error').map(i => i.code)
  it.each(['E2SE6A', 'E2SE7A'])('%s accepts RFF+Z07 then RFF+LI and rejects any other two-RFF shape', (version) => {
    expect(errors(aperak(version, ['RFF+Z07:735999888777777778', 'RFF+LI:1']))).toEqual([])
    expect(errors(aperak(version, ['RFF+LI:1', 'RFF+LI:2']))).toContain('UNSM_MESSAGE_STRUCTURE_INVALID')
  })
  it('a non-national association keeps the D.96A SG4 cardinality of one', () => {
    expect(errors(aperak('E9ZZ9A', ['RFF+Z07:735999888777777778', 'RFF+LI:1']))).toContain('UNSM_MESSAGE_STRUCTURE_INVALID')
  })
})
