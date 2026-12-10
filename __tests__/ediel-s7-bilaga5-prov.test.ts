// ediel-defect: G2-A-BILAGA5-PROV, 27A-GLOBAL
// ediel-rule: PRODAT-VERSION-MOTTAG, PRODAT-ENERGIDELNING-FORMAGA
//
// Bilaga 5:s tryckta trådar (UNA–UNZ) används som prov (Gridex-krav V31-WIRE-K01). Trådarna läses
// ordagrant ur den låsta regelmatrisen v55 (raderna V31-WIRE-P26-Z15V/Z15C/Z18V och
// V31-WIRE-P27-Z15V/Z15C/Z18V, kolumnen "Maskerad tråd"), inte ur syntetiska fixturer.
// Proven har maskerade sambandsvärden; därför prövas kuvert, tolkning, segmentprofil,
// versionsregeln vid trådens egen dag och DGI-policyn, inte affärsinnehållets värden.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { wireEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'

type Rad = { id: string; kolumner: Record<string, string> }
const rader = new Map(gunzipSync(readFileSync(path.join(process.cwd(), 'quality/sources/ediel-regelmatris-v55/regler_v55.jsonl.gz')))
  .toString('utf8').split('\n').filter(Boolean).map((rad) => JSON.parse(rad) as Rad).map((rad) => [rad.id, rad]))

const TRADAR = ['V31-WIRE-P26-Z15V', 'V31-WIRE-P26-Z15C', 'V31-WIRE-P26-Z18V', 'V31-WIRE-P27-Z15V', 'V31-WIRE-P27-Z15C', 'V31-WIRE-P27-Z18V'] as const

function trad(id: (typeof TRADAR)[number]) {
  const rad = rader.get(id)
  if (!rad) throw new Error(`${id} saknas i den låsta exporten`)
  const wire = rad.kolumner['Maskerad tråd']
  const t = tokenizeEdifact(wire)
  const seg = (tag: string) => t.segments.filter((s) => s.tag === tag)
  const el = (tag: string, e: number) => segmentComposite(seg(tag)[0], e, t.una)
  const dtm137 = seg('DTM').map((s) => segmentComposite(s, 1, t.una)).find((c) => c[0] === '137')![1]
  return { rad, wire, t, seg, el, dag: `${dtm137.slice(0, 4)}-${dtm137.slice(4, 6)}-${dtm137.slice(6, 8)}` }
}

describe('G2-A-BILAGA5-PROV: Bilaga 5:s tryckta trådar som prov (V31-WIRE-K01)', () => {
  it('matrisen har alla sex trådarna och raden V31-WIRE-K01', () => {
    expect(rader.get('V31-WIRE-K01')?.kolumner['Byggvillkor']).toContain('Använd hela tryckta tråden från UNA till UNZ')
    for (const id of TRADAR) expect(trad(id).wire.startsWith('UNA:+.? \'UNB+')).toBe(true)
  })

  it.each(TRADAR)('%s: kuvertet stämmer (UNB/UNZ, UNH/UNT, antal)', (id) => {
    const { t, seg, el, rad } = trad(id)
    expect(el('UNB', 5)[0]).toBe(el('UNZ', 2)[0])
    expect(el('UNH', 1)[0]).toBe(el('UNT', 2)[0])
    const unh = t.segments.findIndex((s) => s.tag === 'UNH')
    const unt = t.segments.findIndex((s) => s.tag === 'UNT')
    expect(String(unt - unh + 1)).toBe(el('UNT', 1)[0])
    expect(el('UNT', 1)[0]).toBe(rad.kolumner['Tryckt UNT'])
    expect(el('UNZ', 1)[0]).toBe(String(seg('UNH').length))
  })

  it.each(TRADAR)('%s: segmentprofilen och tolkningen godtar tråden utan kuvert- eller versionsfel', (id) => {
    const { wire } = trad(id)
    const result = preflightEdielPayload({ rawPayload: wire, mode: 'parse', messageStandard: 'edifact' })
    expect(result.family).toBe('PRODAT')
    expect(result.issues.filter((issue) => /UNH|UNT|UNZ|UNB|PROFILE|REFERENCE|COUNT/.test(issue.code))).toEqual([])
  })

  it.each(TRADAR)('%s: versionen tas emot på trådens egen dag och avvisas utanför sin anvisning', (id) => {
    const { el, dag } = trad(id)
    const version = el('UNH', 2)[4]
    expect(version).toBe(id.includes('-P27-') ? 'E2SE7A' : 'E2SE6A')
    expect(prodatInboundVersionDecision({ version, referenceDate: dag }).utfall.status).toBe('pass')
    const annan = id.includes('-P27-') ? '2027-03-31' : '2027-04-15'
    expect(prodatInboundVersionDecision({ version, referenceDate: annan }).utfall.status).toBe('fail')
  })

  it.each(TRADAR)('%s: DGI-tråden (23-DGI-PRODAT) med S17/Z24 är datadelning, inte energidelning, och får en policy', (id) => {
    const { el, seg, t, dag } = trad(id)
    expect(el('UNB', 7)[0]).toBe('23-DGI-PRODAT')
    const code = el('BGM', 1)[0]
    const cci = seg('CCI').map((s) => segmentComposite(s, 2, t.una)[0])
    const reason = segmentComposite(seg('CAV')[cci.indexOf('Z13')], 1, t.una)[0]
    expect(['S17', 'Z24']).toContain(reason)
    expect(wireEdielCapability({ messageCode: code, subtypeOrReasonCode: reason, referenceDate: dag })).toBeNull()
    const direction = code === 'Z18' ? 'outbound' : 'inbound'
    const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: reason, direction, referenceDate: dag,
      associationAssignedCode: el('UNH', 2)[4], applicationReference: '23-DGI-PRODAT', mode: direction === 'outbound' ? 'catalog_evidence' : undefined })
    expect(policy).toMatchObject({ code, associationAssignedCode: el('UNH', 2)[4], guide: { guideRevision: id.includes('-P27-') ? '27-A' : '26-A' } })
  })
})
