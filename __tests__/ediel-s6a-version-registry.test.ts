// ediel-rule: PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION, CONTRL-VERSION
// ediel-defect: G-UTGANGEN-VERSION, G-26A-REVISION
// Meddelandeversioner läses ur Ediel-regelregistret (kategori version), inte ur konstanter
// eller datumjämförelser i versionSelector.ts och guideRegistry.ts. Tidsresa runt PRODAT-bytet
// 2027-04-01 (BD-01, V02–V04, Svk13): t.o.m. 2027-03-31 E2SE6A; 2027-04-01–04-14 sänds E2SE7A
// och tas E2SE7A och E2SE6A emot; från 2027-04-15 gäller E2SE7A.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertGuideFieldMatrixCertified,
  prodatInboundVersionRule,
  resolveAuthoritativeEdielGuide,
  resolveEdielGuideAcceptance,
} from '@/lib/ediel/rulebook/guideRegistry'
import { prodatInboundVersionDecision, selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { editionHash, getRule, param, ruleOrigin } from '@/lib/ediel/rules/registry'

const prodat = (referenceDate: string) => selectRulebookVersion({ family: 'PRODAT', code: 'Z03', referenceDate })
const aperak = (referenceDate: string, sourceMessageFamily: string) =>
  selectRulebookVersion({ family: 'APERAK', code: 'Z03', referenceDate, sourceMessageFamily })

describe('versionsregler i registret', () => {
  it('är handskrivna regler i kategorin version', () => {
    for (const id of ['PRODAT-VERSION-SAND', 'PRODAT-VERSION-MOTTAG', 'UTILTS-VERSION', 'CONTRL-VERSION']) {
      expect(ruleOrigin(id)).toBe('handskriven')
      expect(getRule(id).kategori).toBe('version')
    }
  })

  it('karakterisering: dagens val (2026-12-10) är oförändrat', () => {
    expect(prodat('2026-12-10')).toMatchObject({
      selectedVersion: '26A', previousVersion: null, acceptedVersions: ['26A'], messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      guideRevision: '26-A', effectiveFrom: '2026-04-01',
    })
    expect(aperak('2026-12-10', 'PRODAT')).toMatchObject({ selectedVersion: 'E2SE6A', acceptedVersions: ['E2SE6A'], messageTypeToken: 'APERAK:D:96A:UN:E2SE6A' })
    expect(aperak('2026-12-10', 'UTILTS')).toMatchObject({ selectedVersion: 'E5SE5A', acceptedVersions: ['E5SE5A'], messageTypeToken: 'APERAK:D:04A:UN:E5SE5A' })
    expect(selectRulebookVersion({ family: 'UTILTS', referenceDate: '2026-12-10' })).toMatchObject({ selectedVersion: 'E5SE5A', previousVersion: null, messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A' })
    expect(selectRulebookVersion({ family: 'CONTRL', referenceDate: '2026-12-10' })).toMatchObject({ selectedVersion: 'EDIEL2', acceptedVersions: ['EDIEL2'], messageTypeToken: 'CONTRL:2:2:UN:EDIEL2' })
  })

  it.each([
    ['2027-03-31', '26A', 'E2SE6A', ['26A'], ['E2SE6A'], 'logg'],
    ['2027-04-01', '27A', 'E2SE7A', ['27A', '26A'], ['E2SE7A', 'E2SE6A'], 'logg'],
    ['2027-04-14', '27A', 'E2SE7A', ['27A', '26A'], ['E2SE7A', 'E2SE6A'], 'logg'],
    ['2027-04-15', '27A', 'E2SE7A', ['27A', '26A'], ['E2SE7A'], 'logg'],
  ] as const)('PRODAT %s: sänder %s/%s, tar emot %j, regeln tillåter %j', (datum, vald, unh, tasEmot, strikta, lage) => {
    const val = prodat(datum)
    expect(val.selectedVersion).toBe(vald)
    expect(val.messageTypeToken).toBe(`PRODAT:D:97A:UN:${unh}`)
    expect(val.acceptedVersions).toEqual(tasEmot)
    expect(val.inboundVersionRule).toMatchObject({ ruleId: 'PRODAT-VERSION-MOTTAG', lage, striktaVersioner: strikta, editionHash: editionHash() })
    expect(aperak(datum, 'PRODAT').messageTypeToken).toBe(`APERAK:D:96A:UN:${unh}`)
    expect(param('PRODAT-VERSION-SAND', 'versioner', `${datum}T12:00:00Z`)).toEqual([unh])
  })

  it('läge logg från 2027-04-15: E2SE6A tas fortfarande emot, men regeln tillåter bara E2SE7A', () => {
    expect(prodatInboundVersionRule('2027-04-15')).toMatchObject({ versioner: ['E2SE7A', 'E2SE6A'], striktaVersioner: ['E2SE7A'], lage: 'logg' })
  })

  it.each(['2026-10-01', '2027-03-31', '2027-04-01', '2027-04-14', '2027-04-15'])('UTILTS och CONTRL byter inte version %s', (datum) => {
    expect(selectRulebookVersion({ family: 'UTILTS', referenceDate: datum }).messageTypeToken).toBe('UTILTS:D:02B:UN:E5SE5A')
    expect(aperak(datum, 'UTILTS').messageTypeToken).toBe('APERAK:D:04A:UN:E5SE5A')
    expect(selectRulebookVersion({ family: 'CONTRL', referenceDate: datum }).messageTypeToken).toBe('CONTRL:2:2:UN:EDIEL2')
  })

  it('karakterisering: UTILTS tvåveckorsfönster 2026-10-01–10-14 är oförändrat', () => {
    const anvisningar = (datum: string) =>
      resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: datum, associationAssignedCode: 'E5SE5A' }).acceptedInbound.map((guide) => guide.guideRevision)
    expect(anvisningar('2026-09-30')).toEqual(['25-A-3'])
    expect(anvisningar('2026-10-01')).toEqual(['25-A-5', '25-A-3'])
    expect(anvisningar('2026-10-14')).toEqual(['25-A-5', '25-A-3'])
    expect(anvisningar('2026-10-15')).toEqual(['25-A-5'])
    expect(resolveEdielGuideAcceptance({ family: 'UTILTS', referenceDate: '2026-10-05' }).acceptedOutbound.map((guide) => guide.guideRevision)).toEqual(['25-A-5'])
  })

  it('PRODAT 27.A: fältmatrisen certifieras via registret i steg 7 (fältdata för 27.A finns i perioderna)', () => {
    const guide = resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate: '2027-04-01' })
    expect(guide).toMatchObject({ guideRevision: '27-A', associationAssignedCode: 'E2SE7A', effectiveFrom: '2027-04-01', effectiveTo: null, fieldMatrixStatus: 'certified' })
    expect(() => assertGuideFieldMatrixCertified(guide)).not.toThrow()
    expect(() => assertGuideFieldMatrixCertified(resolveAuthoritativeEdielGuide({ family: 'PRODAT', referenceDate: '2027-03-31' }))).not.toThrow()
    expect(() => assertGuideFieldMatrixCertified({ ...guide, fieldMatrixStatus: 'pending' })).toThrow('ediel_guide_field_matrix_not_certified:PRODAT:27-A')
  })

  it('motorerna har inga egna versionskonstanter eller datumjämförelser', () => {
    const selector = readFileSync(path.join(process.cwd(), 'lib/ediel/rulebook/versionSelector.ts'), 'utf8')
    expect(selector).not.toMatch(/E2SE[0-9][A-Z]|E5SE5A|EDIEL2|'26A'/)
    expect(selector).not.toMatch(/>=?\s*'20\d\d-/)
    const registry = readFileSync(path.join(process.cwd(), 'lib/ediel/rulebook/guideRegistry.ts'), 'utf8')
    expect(registry).not.toMatch(/addUtcDays|graceEnd/)
  })
})

describe('G-UTGANGEN-VERSION: utgången version vid mottagning', () => {
  it('ger regelns beslut ERC 42 / A904 312 för E2SE5A, i läge logg', () => {
    const beslut = prodatInboundVersionDecision({ version: 'E2SE5A', referenceDate: '2026-12-10' })
    expect(beslut).toMatchObject({
      ruleId: 'PRODAT-VERSION-MOTTAG',
      editionHash: editionHash(),
      utfall: { status: 'fail', detalj: { tillatna: 'E2SE6A' } },
      vidFel: { typ: 'ERC', kod: '42' },
      period: { lage: 'logg', matrisId: ['Svk13'] },
    })
    expect(beslut.vidFel.beskrivning).toContain('A904 312')
  })

  it.each([
    ['E2SE6A', '2027-03-31', 'pass'],
    ['E2SE7A', '2027-03-31', 'fail'],
    ['E2SE6A', '2027-04-01', 'pass'],
    ['E2SE7A', '2027-04-01', 'pass'],
    ['E2SE6A', '2027-04-14', 'pass'],
    ['E2SE6A', '2027-04-15', 'fail'],
    ['E2SE7A', '2027-04-15', 'pass'],
    ['E2SE5A', '2027-04-15', 'fail'],
  ] as const)('%s mottagen %s: %s', (version, referenceDate, status) => {
    expect(prodatInboundVersionDecision({ version, referenceDate }).utfall.status).toBe(status)
  })
})

describe('G-26A-REVISION: gällande anvisning är P 26.A revision 4', () => {
  // Revisionen står i regelregistret (revision 4). Guidens dokumentnamn är källspårets identitet
  // och binds av databasens projektioner (ediel_technical_expectation_source_trace_required); det
  // byts först när projektionerna byggs om, så det är fortfarande 260630-namnet.
  it('guiden för PRODAT och PRODAT-APERAK har revision 4 i registret, slutdatum ur registret och databasens källspårsnamn', () => {
    for (const family of ['PRODAT', 'APERAK'] as const) {
      expect(resolveAuthoritativeEdielGuide({ family, referenceDate: '2026-12-10', associationAssignedCode: family === 'APERAK' ? 'E2SE6A' : null })).toMatchObject({
        guideRevision: '26-A',
        documentName: '260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B',
        latestUpdated: '2026-06-30',
        effectiveFrom: '2026-04-01',
        effectiveTo: '2027-03-31',
      })
    }
    expect(prodat('2026-12-10').sourceDocument).toBe('260630_Ediel_PRODAT_APERAK_Anvisning_version_26-A_16-B')
    expect(param('PRODAT-VERSION-SAND', 'revision', '2026-12-10T12:00:00Z')).toBe(4)
    expect(param('PRODAT-VERSION-SAND', 'anvisning', '2026-12-10T12:00:00Z')).toBe('26-A')
  })
})
