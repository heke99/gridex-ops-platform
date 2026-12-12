// ediel-defect: V2-313, V2-Z15-C829, C2-X1131, C2-Z02-MOTTAG, V2-Z06-A904, G2-REG2-242, G2-FELKOD-41-42
// ediel-defect: C2-217-254-KOD, V2-KODLISTA-MOTT, G2-233-209, V2-205, V2-227, C1-SE2, V2-260, G2-PRODAT-BILAGA4
// ediel-defect: G2-SG14-KARDINALITET, C2-GEMEN, C2-L654Q, V2-311-312, V2-Z14-MOTT, V2-SEND-KODLISTA, G2-STRUKTUR-MAX
// ediel-defect: G2-Z06-210, G2-Z10M-214, C2-Z10M, E-Z10-224-225
//
// Beteendetester för PRODAT-mottagningens registerstyrda fältvalidering (steg 6, spår 6c).
// Facit: regelmatris v55 (regelmatris-v55-omg20-47eec4ab1a66), matris-ID i regelfilerna.
// Syntetiska meddelanden och syntetiska person- och organisationsnummer.
import { describe, expect, it } from 'vitest'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { projectProdatDiagnostics } from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import { evaluateProdatFaltregler, mottagningskrav } from '@/lib/ediel/prodat/mottagning/registerregler'
import { editionHash, getRule } from '@/lib/ediel/rules/registry'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { raw, line, characteristic, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'
import { permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'

const AT = '2026-10-02T12:00:00Z'
const point = '735123456789012345'
const ud: Parts = ['NAD', 'UD', ['001', '', '89'], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE']
const it_: Parts = ['NAD', 'IT', [point, '', '9'], '', '', 'Street', 'City', '', '12345', 'SE']
const brp: Parts = ['NAD', 'Z02', ['54321', '160', 'SVK'], '', '', '', '', '', '', 'SE']

function validate(wire: string) {
  const result = validateRulebookMessage({ family: 'PRODAT', direction: 'inbound', rawPayload: wire, mode: 'parse', admissionAt: AT })
  const projected = projectProdatDiagnostics(result.issues)
  return {
    result,
    errors: projected.applicationErrors.map(e => ({ erc: e.ercCode, falt: e.fieldCode ?? '', text: e.text })),
    logg: (result.prodatRegelutfall ?? []).filter(u => u.utfall.status === 'fail' && u.period.lage === 'logg').map(u => u.ruleId),
  }
}

/** Registrets fältregler direkt mot mottagningskoden (inte hela kedjan). */
function regler(wire: string, code: string, subtype: string, at = AT, riktning: 'tar_emot' | 'skickar' = 'tar_emot') {
  const t = tokenizeEdifact(wire)
  return evaluateProdatFaltregler({ code, subtype, rawSegments: t.segments.map(s => s.raw), una: t.una, at, riktning })
}
const fallerade = (r: ReturnType<typeof regler>) => r.utfall.filter(u => u.utfall.status === 'fail').map(u => u.ruleId)

const z06 = (p: { c217?: string; c254?: string; cav242?: Parts; extra?: Parts[]; date157?: string; date92?: string } = {}): Parts[] => [
  ...head(),
  line('1', point, undefined, '9'), ['DTM', ['157', p.date157 ?? '202610010000', '203']], ['DTM', ['354', '15', '806']],
  ...(p.date92 ? [['DTM', ['92', p.date92, '203']] as Parts] : []),
  ...characteristic('Z13', 'E64'), ...characteristic('Z04', p.c217 ?? 'Z04'), ...characteristic('Z12', 'D', 3),
  ...characteristic('Z15', p.c254 ?? 'Z32'), ['CCI', '', 'Z14'], p.cav242 ?? ['CAV', ['', '', '', 'L641Q']],
  ...(p.extra ?? []),
  ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], it_, brp,
]
const z04 = (p: { extra?: Parts[]; refs?: Parts[]; ud?: Parts; it?: Parts } = {}): Parts[] => [
  ...head(),
  line('1', point, undefined, '9'), ['DTM', ['92', '202610010000', '203']], ['DTM', ['354', '15', '806']],
  ...characteristic('Z13', 'Z22'), ...(p.extra ?? characteristic('Z04', 'Z04')),
  ...(p.refs ?? [['RFF', ['MG', 'METER']], ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']]]),
  p.ud ?? ud, ...(p.it ? [p.it] : []), brp,
]
const field242 = (errors: { falt: string }[]) => errors.filter(e => e.falt === '242')

describe('registret styr PRODAT-mottagningens fältregler', () => {
  it('reglerna läses ur registret med rulesForStage och bär regel-id, utgåva och period', () => {
    const r = regler(raw(z04({ extra: characteristic('Z04', 'ZZ') }), 'Z04'), 'Z04', 'L')
    const fel = r.utfall.find(u => u.ruleId === 'PRODAT-MOTT-217-KOD')!
    expect(fel).toMatchObject({ editionHash: editionHash(), utfall: { status: 'fail', detalj: { falt: '217', varde: 'ZZ' } }, period: { lage: 'logg', giltigTill: '2027-03-31' } })
    expect(fel.period.matrisId).toContain('FK-PF-Z04L-217')
    // 26.A-raden gäller till och med 2027-03-31; från 2027-04-01 gäller 27.A-perioden (steg 7), båda ur registret.
    const fel27 = regler(raw(z04({ extra: characteristic('Z04', 'ZZ') }), 'Z04'), 'Z04', 'L', '2027-04-01T12:00:00Z').utfall.find(u => u.ruleId === 'PRODAT-MOTT-217-KOD')!
    expect(fel27).toMatchObject({ utfall: { status: 'fail' }, period: { giltigFran: '2027-04-01', giltigTill: null } })
    expect(fel27.period.matrisId).toContain('FK-P27-PF-Z04L-217')
  })
  it('vidFel kommer ur regeln', () => {
    expect(getRule('PRODAT-MOTT-217-KOD').vidFel).toMatchObject({ typ: 'ERC', kod: '42' })
    expect(getRule('PRODAT-MOTT-Z06-217-KOD').vidFel).toMatchObject({ typ: 'ERC', kod: '42' })
    expect(getRule('PRODAT-MOTT-313-KRAV').vidFel.typ).toBe('IGNORE')
  })
})

describe('rättade avvisningar (läge aktiv)', () => {
  it('V2-313: utelämnad 313 ger ingen 41/313; ogiltig 313 ger fortfarande 42/313', () => {
    expect(mottagningskrav({ code: 'Z06', subtype: 'F', at: AT }).saknasUtanFel.has('313')).toBe(true)
    const utan = validate(raw(z06(), 'Z06').replace('BGM+Z06+D+9+AB', 'BGM+Z06+D+9'))
    expect(utan.errors.filter(e => e.falt === '313')).toEqual([])
    const z02 = (bgm: string) => validate(raw([...head(), line('1', point, undefined, '9'), ['DTM', ['92', '202610010000', '203']], ...characteristic('Z13', 'Z22'),
      ...characteristic('Z04', 'Z04'), ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud, it_], 'Z02').replace('BGM+Z02+D+9+AB', bgm))
    expect(z02('BGM+Z02+D+9').errors).toEqual([])
    expect(z02('BGM+Z02+D+9+XX').errors).toContainEqual(expect.objectContaining({ erc: '42', falt: '313' }))
  })
  it('V2-Z15-C829: ett medskickat C829 i Z15 ger ingen negativ APERAK', () => {
    const obj = permissionAckObject('Z15', 'S17', 'A74', 'B79')
    obj[0] = ['LIN', '1', '', [point, '', '', '9'], ['1', '1']]
    const r = validate(permissionAckMessage('Z15', 'S17', 'A74', 'B79', undefined, obj).raw_payload!)
    expect(r.errors.filter(e => e.falt === '258')).toEqual([])
  })
  it('G2-FELKOD-41-42: saknat 209 i Z02 ger 41/209, inte 42', () => {
    const r = validate(raw([...head(), ['LIN', '1', '', ['', '', '', '9']], ['DTM', ['92', '202610010000', '203']], ...characteristic('Z13', 'Z22'),
      ...characteristic('Z04', 'Z04'), ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud, it_], 'Z02'))
    expect(r.errors.filter(e => e.falt === '209')).toEqual([expect.objectContaining({ erc: '41' })])
  })
  it('M-05 (regelmatris v57): saknat 209 i Z02 har koden för saknat värde (41), fel innehåll behåller formatkoden (42)', () => {
    const z02 = (lin: Parts) => raw([...head(), lin, ['DTM', ['92', '202610010000', '203']], ...characteristic('Z13', 'Z22'),
      ...characteristic('Z04', 'Z04'), ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud, it_], 'Z02')
    const falt209 = (wire: string) => {
      const r = validate(wire)
      return {
        erc: r.errors.filter(e => e.falt === '209').map(e => e.erc),
        issues: r.result.issues.filter(i => i.fieldPath?.includes('LIN') && i.blocking).map(i => ({ code: i.code, title: i.title })),
      }
    }
    const saknas = falt209(z02(['LIN', '1', '', ['', '', '', '9']]))
    expect(saknas.erc).toEqual(['41'])
    expect(saknas.issues).toEqual([expect.objectContaining({ code: 'FIELD_MATRIX_REQUIRED_FIELD_MISSING' })])
    expect(saknas.issues[0].title).not.toMatch(/ogiltig registerstruktur/)
    const fel = falt209(z02(['LIN', '1', '', ['7'.repeat(26), '', '', '9']]))
    expect(fel.erc).toEqual(['42'])
    expect(fel.issues).toEqual([expect.objectContaining({ code: 'FIELD_MATRIX_FIELD_FORMAT_INVALID' })])
  })
  it('G2-FELKOD-41-42: 223 i en oanvänd CAV-position i Z05 ger 41/223, inte 42', () => {
    const r = validate(raw([...head(), line('1', point, undefined, '9'), ['DTM', ['93', '202610010000', '203']], ['CCI', '', 'Z13'], ['CAV', ['', '', '', 'Z24']],
      ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud, it_, brp], 'Z05'))
    expect(r.errors.filter(e => e.falt === '223')).toEqual([expect.objectContaining({ erc: '41' })])
  })
  it('V2-Z06-A904: ogiltig 217 eller 254 i Z06F ger A904 217 respektive 254, inte 242', () => {
    const a = validate(raw(z06({ c217: 'ZZ' }), 'Z06'))
    expect(a.errors).toContainEqual(expect.objectContaining({ erc: '42', falt: '217' }))
    expect(field242(a.errors)).toEqual([])
    const b = validate(raw(z06({ c254: 'ZZ' }), 'Z06'))
    expect(b.errors).toContainEqual(expect.objectContaining({ erc: '42', falt: '254' }))
    expect(field242(b.errors)).toEqual([])
  })
  it('V2-Z06-A904 efter 2027-04-01: 27.A-perioden ger fortfarande A904 217/254', () => {
    const at = '2027-04-02T12:00:00Z'
    expect(regler(raw(z06({ c217: 'ZZ' }), 'Z06'), 'Z06', 'F', at).utfall.find(u => u.ruleId === 'PRODAT-MOTT-Z06-217-KOD')).toMatchObject({ utfall: { status: 'fail' }, period: { giltigFran: '2027-04-01', lage: 'aktiv' } })
    expect(regler(raw(z06({ c254: 'ZZ' }), 'Z06'), 'Z06', 'G', at).utfall.find(u => u.ruleId === 'PRODAT-MOTT-Z06-254-KOD')?.utfall.status).toBe('fail')
  })
  it('C2-Z02-MOTTAG: Z06F med 217 = Z02 avvisas inte (L917/Z31 och L641Q/Z32)', () => {
    for (const [c242, c254] of [['L917', 'Z31'], ['L641Q', 'Z32']]) {
      const r = validate(raw(z06({ c217: 'Z02', cav242: ['CAV', ['', '', '', c242]], c254 }), 'Z06'))
      expect(r.errors.filter(e => ['217', '242', '254'].includes(e.falt))).toEqual([])
    }
  })
  it('oförenlig produkt och mätmetod avvisas fortfarande med 42/242 (befintligt beteende)', () => {
    const r = validate(raw(z06({ c217: 'Z01' }), 'Z06'))
    expect(field242(r.errors)).toEqual([expect.objectContaining({ erc: '42' })])
  })
  it('C2-X1131: extra värde i oanvänd 1131 (CAV+:X::L641Q) ger ingen negativ APERAK', () => {
    const r = validate(raw(z06({ cav242: ['CAV', ['', 'X', '', 'L641Q']] }), 'Z06'))
    expect(field242(r.errors)).toEqual([])
  })
  it('G2-REG2-242: produktkod i register 2 ignoreras vid mottagning', () => {
    const body: Parts[] = [...head(),
      line('1', point, '1', '9'), ['DTM', ['157', '202610010000', '203']], ['DTM', ['354', '15', '806']],
      ...characteristic('Z13', 'E64'), ...characteristic('Z04', 'Z04'), ...characteristic('Z12', 'D', 3), ...characteristic('Z15', 'Z32'),
      ['CCI', '', 'Z14'], ['CAV', ['', '', '', 'L641Q']], ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], it_, brp,
      line('2', point, '2', '9'), ['CCI', '', 'Z14'], ['CAV', ['', '', '', 'L917']]]
    expect(field242(validate(raw(body, 'Z06')).errors)).toEqual([])
  })
})

describe('nya avvisningar mäts i läget logg och styr ingen kvittens', () => {
  it('C2-GEMEN: produktkod i gemener godtas som tidigare men loggas', () => {
    const r = validate(raw(z06({ cav242: ['CAV', ['', '', '', 'l641q']] }), 'Z06'))
    expect(field242(r.errors)).toEqual([])
    expect(r.logg).toContain('PRODAT-MOTT-242-KOD')
  })
  it('C2-217-254-KOD och V2-KODLISTA-MOTT: ogiltiga koder i Z04 loggas utan avvisning', () => {
    const wire = raw(z04({ extra: [...characteristic('Z04', 'ZZ'), ...characteristic('Z15', 'Z99'), ['CCI', '', 'Z14'], ['CAV', ['', '', '', 'L999Q']],
      ...characteristic('Z09', 'X'), ...characteristic('Z12', 'H', 3)] }), 'Z04')
    expect(fallerade(regler(wire, 'Z04', 'L'))).toEqual(expect.arrayContaining(['PRODAT-MOTT-217-KOD', 'PRODAT-MOTT-254-KOD', 'PRODAT-MOTT-242-KOD', 'PRODAT-MOTT-220-KOD', 'PRODAT-MOTT-222-KOD']))
    const r = validate(wire)
    expect(r.errors.filter(e => ['217', '254', '242', '220', '222'].includes(e.falt))).toEqual([])
    expect(r.logg).toContain('PRODAT-MOTT-217-KOD')
    // Läget logg mäter: inget utfall blir en issue eller en negativ kvittens.
    expect(r.result.issues.filter(i => i.code.startsWith('EDIEL_RULE'))).toEqual([])
    expect(r.result.prodatRegelutfall?.every(u => u.editionHash === editionHash())).toBe(true)
  })
  it('giltiga koder ger pass', () => {
    const r = regler(raw(z04(), 'Z04'), 'Z04', 'L')
    expect(r.utfall.find(u => u.ruleId === 'PRODAT-MOTT-217-KOD')?.utfall.status).toBe('pass')
  })
  it('G2-233-209: 233 som skiljer sig från 209 loggas', () => {
    const fel = regler(raw(z04({ it: ['NAD', 'IT', ['735999999999999999', '', '9'], '', '', 'Street', 'City', '', '12345', 'SE'] }), 'Z04'), 'Z04', 'L')
    expect(fallerade(fel)).toContain('PRODAT-MOTT-233-LIKA-209')
    expect(fallerade(regler(raw(z04({ it: it_ }), 'Z04'), 'Z04', 'L'))).not.toContain('PRODAT-MOTT-233-LIKA-209')
  })
  it('V2-205: meddelandedatum framåt i tiden loggas', () => {
    const framtid = raw(z04(), 'Z04').replace('DTM+137:202609171200:203', 'DTM+137:202612241200:203')
    expect(fallerade(regler(framtid, 'Z04', 'L'))).toContain('PRODAT-MOTT-205-FRAMTID')
    expect(fallerade(regler(raw(z04(), 'Z04'), 'Z04', 'L'))).not.toContain('PRODAT-MOTT-205-FRAMTID')
  })
  it('V2-227 och C1-SE2: kund-id prövas efter typ (SE2 12 siffror med kontrollsiffra, SE1, födelsedatum)', () => {
    const med = (id: string, kod: string) => fallerade(regler(raw(z04({ ud: ['NAD', 'UD', [id, kod.split('/')[0], kod.split('/')[1]], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE'] }), 'Z04'), 'Z04', 'L'))
    expect(med('191212121212', 'SE2/260')).not.toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('191212121213', 'SE2/260')).toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('1212121212', 'SE2/260')).toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('5560000001', 'SE1/260')).not.toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('5560000002', 'SE1/260')).toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('19900230', '1/260')).toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('19900228', '1/260')).not.toContain('PRODAT-MOTT-227-KUNDID')
    expect(med('001', '/89')).not.toContain('PRODAT-MOTT-227-KUNDID')
  })
  it('V2-260: nätområdes-id som inte är treställigt loggas', () => {
    const r = (area: string) => fallerade(regler(raw(z04({ refs: [['RFF', ['MG', 'METER']], ['RFF', ['Z05', area]], ['RFF', ['LI', 'CASE']]] }), 'Z04'), 'Z04', 'L'))
    expect(r('NETTT')).toContain('PRODAT-MOTT-260-FORMAT')
    expect(r('SUN')).not.toContain('PRODAT-MOTT-260-FORMAT')
  })
  it('G2-PRODAT-BILAGA4 och G2-Z10M-214: 214 och 218 ska vara större än noll, 310 = Z41', () => {
    const r = fallerade(regler(raw(z04({ extra: [...characteristic('Z04', 'Z04'), ...characteristic('Z02', '0', 3), ...characteristic('Z05', 'X', 3)] }), 'Z04'), 'Z04', 'L'))
    expect(r).toEqual(expect.arrayContaining(['PRODAT-MOTT-214-POSITIV', 'PRODAT-MOTT-218-POSITIV']))
    const dod = raw([...head(), line('1', point, undefined, '9'), ['DTM', ['157', '202610010000', '203']], ...characteristic('Z13', 'E34'), ...characteristic('Z17', 'Z40'),
      ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud, it_], 'Z06')
    expect(fallerade(regler(dod, 'Z06', 'E'))).toContain('PRODAT-MOTT-310-KOD')
  })
  it('G2-SG14-KARDINALITET: två CAV i samma CCI loggas', () => {
    const r = fallerade(regler(raw(z04({ extra: [['CCI', '', 'Z04'], ['CAV', 'Z04'], ['CAV', 'Z01']] }), 'Z04'), 'Z04', 'L'))
    expect(r).toContain('PRODAT-MOTT-217-EN-CAV')
  })
  it('C2-L654Q: L654Q före 2026-10-01 loggas', () => {
    const tidig = raw(z06({ cav242: ['CAV', ['', '', '', 'L654Q']], date157: '202609300000' }), 'Z06')
    expect(fallerade(regler(tidig, 'Z06', 'F'))).toContain('PRODAT-MOTT-L654Q-START')
    expect(fallerade(regler(raw(z06({ cav242: ['CAV', ['', '', '', 'L654Q']] }), 'Z06'), 'Z06', 'F'))).not.toContain('PRODAT-MOTT-L654Q-START')
  })
  // Versionen (312) ägs av spår 6a:s versionsregel; här prövas bara applikationsreferensen.
  it('V2-311-312: fel applikationsreferens loggas', () => {
    const r = fallerade(regler(raw(z04(), 'Z04').replace('23-DDQ-PRODAT', '23-XXX-PRODAT').replace('E2SE6A', 'E2SE9A'), 'Z04', 'L'))
    expect(r).toContain('PRODAT-MOTT-311-KOD')
    expect(r).not.toContain('PRODAT-MOTT-312-KOD')
    expect(fallerade(regler(raw(z04(), 'Z04'), 'Z04', 'L'))).not.toContain('PRODAT-MOTT-311-KOD')
  })
  it('V2-Z14-MOTT: 217, 222 och 513 i mottaget Z14V prövas mot kodlistan', () => {
    const z14 = raw([...head(), line('1', point, undefined, '9'), ...characteristic('Z13', 'S17'), ...characteristic('Z04', 'ZZ'), ...characteristic('Z12', 'H', 3),
      ...characteristic('Z22', 'E20'), ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'CASE']], ud], 'Z14')
    expect(fallerade(regler(z14, 'Z14', 'V'))).toEqual(expect.arrayContaining(['PRODAT-MOTT-217-KOD', 'PRODAT-MOTT-222-KOD', 'PRODAT-MOTT-513-KOD']))
  })
  it('G2-STRUKTUR-MAX: fler FTX i huvudet än tillåtet loggas', () => {
    const wire = raw(z04(), 'Z04').replace("DTM+ZZZ:1:805'", "DTM+ZZZ:1:805'FTX+AAI+++A'FTX+AAI+++B'")
    expect(fallerade(regler(wire, 'Z04', 'L'))).toContain('PRODAT-MOTT-FTX-HUVUD-MAX')
  })
  it('G2-Z06-210: ogiltigt startdatum i Z06 loggas', () => {
    expect(fallerade(regler(raw(z06({ date92: '202613010000' }), 'Z06'), 'Z06', 'F'))).toContain('PRODAT-MOTT-Z06-210-DATUM')
  })
  it('C2-Z10M och E-Z10-224-225: 216 kl. 06:00 och 224 = 225 i Z10M loggas', () => {
    const z10 = (klocka: string, gammal: string) => raw([...head(), line('1', point, undefined, '9'), ['DTM', ['157', `20261001${klocka}`, '203']], ['DTM', ['354', '15', '806']],
      ...characteristic('Z13', 'E58'), ...characteristic('Z04', 'Z04'), ...characteristic('Z12', 'D', 3), ...characteristic('Z02', '1', 3),
      ['RFF', ['MG', 'NEW']], ['RFF', ['Z02', gammal]], ['RFF', ['Z05', 'NET']], ['RFF', ['LI', 'EVENT']], brp], 'Z10')
    expect(fallerade(regler(z10('0600', 'NEW'), 'Z10', 'M'))).toEqual(expect.arrayContaining(['PRODAT-MOTT-Z10-216-KLOCKSLAG', 'PRODAT-MOTT-Z10-224-225']))
    expect(fallerade(regler(z10('0000', 'OLD'), 'Z10', 'M'))).toEqual([])
  })
})

describe('sändning (V2-SEND-KODLISTA)', () => {
  it('egen Z03 med ogiltig 217 loggas när meddelandet byggs, utan att stoppa bygget', () => {
    const wire = raw([...head(), line('1', point, undefined, '9'), ['DTM', ['92', '202610010000', '203']], ...characteristic('Z13', 'Z22'), ...characteristic('Z04', 'Z01'),
      ['RFF', ['LI', 'CASE']], ['RFF', ['Z05', 'NET']], ['RFF', ['ANJ', 'AGREEMENT']], ud, brp], 'Z03')
    expect(fallerade(regler(wire, 'Z03', 'L', AT, 'skickar'))).toContain('PRODAT-SAND-Z03-217-KOD')
    const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z03', subtypeOrReasonCode: 'L', direction: 'outbound', referenceDate: '2026-10-02', applicationReference: '23-DDQ-PRODAT', mode: 'catalog_evidence' })
    const t = tokenizeEdifact(wire)
    const utfall: string[] = []
    const issues = validateCanonicalPolicyFields({ policy, rawPayload: wire, rawSegments: t.segments.map(s => s.raw), una: t.una,
      onRegelutfall: u => utfall.push(...u.filter(x => x.utfall.status === 'fail').map(x => x.ruleId)) })
    expect(utfall).toContain('PRODAT-SAND-Z03-217-KOD')
    expect(issues.filter(i => i.code.startsWith('EDIEL_RULE'))).toEqual([])
  })
})
