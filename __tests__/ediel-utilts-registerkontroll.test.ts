// Spår 6b (rättningsplanen steg 6): UTILTS-mottagningen läser regelregistrets regler.
// ediel-defect: F-313
// ediel-defect: F-OANVANT-X
// ediel-defect: F-202
// ediel-defect: F-311
// ediel-defect: F-311-BPI
// ediel-defect: F-312
// ediel-defect: F-223
// ediel-defect: F-254-513
// ediel-defect: F-264
// ediel-defect: F-502
// ediel-defect: F-506
// ediel-defect: F-509
// ediel-defect: F-511
// ediel-defect: G2-UTILTS-UNH-KATALOG
// ediel-defect: G2-UTILTS-BILAGA1
// ediel-defect: G2-ELEMENT-MOTT
// ediel-defect: E-UTILTS-KODLISTOR
// ediel-defect: G2-UTILTS-508-UPPLOSNING
// ediel-defect: G2-UTILTS-FRAMTID
// ediel-defect: G2-S05-PROCESSTYP
// ediel-defect: G-E16-E31T-BPI
// ediel-defect: G2-UTILTS-E10-E50
import { describe, expect, it } from 'vitest'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { editionHash, getRule, periodAt, rulesForStage } from '@/lib/ediel/rules/registry'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { runUtiltsRuntimeForMessage, type UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import { utiltsRegelTidpunkt, utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { energyHandoffMessage as handoff } from './helpers/utiltsObservationHandoff'
// G2-206-OFFSET: den delade fixturen har +0200 från svensk avsändare; här används källans +0100
// så att baslinjen inte har några mätta regelutfall.
const energyHandoffMessage = (...args: Parameters<typeof handoff>) => {
  const message = handoff(...args)
  message.raw_payload = message.raw_payload!.replace('DTM+735:?+0200:406', 'DTM+735:?+0100:406')
  return message
}

const AT = '2026-10-01T20:00:00Z'

function med(source: EdielMessageRow, ...andringar: Array<[string, string]>): EdielMessageRow {
  let raw = source.raw_payload!
  for (const [fran, till] of andringar) {
    expect(raw.includes(fran), `syntetiskt meddelande saknar ${fran}`).toBe(true)
    raw = raw.replace(fran, till)
  }
  return { ...source, raw_payload: medUnt(raw) }
}

/** Räknar om UNT/0074 så att ett ändrat syntetiskt meddelande förblir syntaktiskt giltigt. */
function medUnt(raw: string): string {
  const rader = raw.split('\n')
  const unh = rader.findIndex((r) => r.startsWith('UNH+'))
  const unt = rader.findIndex((r) => r.startsWith('UNT+'))
  rader[unt] = rader[unt].replace(/^UNT\+\d+/, `UNT+${unt - unh + 1}`)
  return rader.join('\n')
}

/** Byter typ och BPI i det syntetiska E66-meddelandet (för registerkontrollen, inte för hela kedjan). */
function somTyp(typ: string, bpi: string): string {
  return energyHandoffMessage().raw_payload!.replace('BGM+E66::260', `BGM+${typ}::260`).replace('23-DDQ-E66-T', bpi)
}

function matt(runtime: UtiltsRuntimeResult, ruleId: string) {
  return (runtime.regelMatning ?? []).filter((m) => m.ruleId === ruleId)
}

function fel(runtime: UtiltsRuntimeResult, falt: string) {
  return runtime.validation.issues.filter((i) => i.severity === 'error' && i.aperakFieldCode === falt)
}

const bas = runUtiltsRuntimeForMessage(energyHandoffMessage())

describe('UTILTS-mottagning läser regelregistret', () => {
  it('kör registrets regler för steget validering, med vidFel och läge ur regeln', () => {
    const regler = rulesForStage('validering', { familj: 'UTILTS', meddelande: 'E66', riktning: 'tar_emot' }, AT)
      .filter((r) => r.utvardering.typ === 'utiltsfaltkontroll')
    expect(regler.map((r) => r.id)).toContain('UTILTS-MOTT-313-KOD')
    expect(regler.every((r) => (r.vidFel.typ === 'ERC' && ['41', '42'].includes(r.vidFel.kod ?? '')) || (r.vidFel.typ === '531' && r.vidFel.kod === 'E50'))).toBe(true)
    const raw = energyHandoffMessage().raw_payload!.replace('+9+AB', '+9+XX')
    const kontroll = utiltsRegisterKontroll({ rawPayload: raw, messageCode: 'E66', at: AT })
    expect(kontroll.aktivaHuvud).toEqual([
      expect.objectContaining({
        code: 'UTILTS_REGEL_UTILTS-MOTT-313-KOD',
        aperakErcCode: getRule('UTILTS-MOTT-313-KOD').vidFel.kod,
        aperakFieldCode: '313',
        aperakText: 'INCORRECT DATA XX',
      }),
    ])
    expect(kontroll.aktivaHuvud[0].description).toContain(editionHash())
  })

  it('baslinjen: det syntetiska E66-meddelandet har inga fel och inga mätta regelutfall', () => {
    expect(bas.validation.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(bas.regelMatning).toBeUndefined()
  })
})

describe('F-313: kvittensbegäran', () => {
  it('ett saknat fält 313 ger ingen negativ kvittens', () => {
    const runtime = runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ['+9+AB', '+9']))
    expect(fel(runtime, '313')).toEqual([])
    expect(runtime.ackPlan.utiltsHeaderRejection).toBeUndefined()
    expect(runtime.transactionDispositions).toEqual(bas.transactionDispositions)
  })

  it('NA godtas och en annan kod ger negativt huvud-APERAK 42/313 ur regeln', () => {
    const na = runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ['+9+AB', '+9+NA']))
    expect(fel(na, '313')).toEqual([])
    const source = med(energyHandoffMessage(), ['+9+AB', '+9+XX'])
    const runtime = runUtiltsRuntimeForMessage(source)
    expect(runtime.ackPlan.utiltsHeaderRejection?.applicationErrors).toEqual([
      expect.objectContaining({ ercCode: '42', fieldCode: '313', text: 'INCORRECT DATA XX', referenceNumber: null }),
    ])
    expect(runtime.transactionDispositions.every((d) => d.disposition === 'guide_rejected')).toBe(true)
    // Kvittensbyggaren prövar huvudomfånget mot samma huvudprövning.
    const rendered = renderAperakEdiel({
      source: { id: source.id, messageFamily: 'UTILTS', messageCode: 'E66', rawPayload: source.raw_payload, messageReceivedAt: source.message_received_at, createdAt: source.created_at },
      refs: { documentReference: 'GRIDEX2607E66MSG001' }, externalReference: 'OWN-AP', transactionReference: 'OWN-DM', outcome: 'negative',
      applicationErrors: runtime.ackPlan.utiltsHeaderRejection!.applicationErrors, utiltsHeaderRejected: true,
    })
    const wire = tokenizeEdifact(rendered.segments.map((s) => `${s}'`).join(''))
    expect(wire.segments.filter((s) => s.tag === 'ERC').map((s) => segmentComposite(s, 1, wire.una)[0])).toEqual(['42'])
  })
})

describe('F-OANVANT-X: fält som inte används i typen', () => {
  it('ett medskickat X-fält (532 i E66) ger ingen negativ APERAK vid mottagning', () => {
    const runtime = runUtiltsRuntimeForMessage(med(energyHandoffMessage(),
      ["DTM+597:202607010020:203'", "DTM+597:202607010020:203'\nDTM+368:202607010000:203'"]))
    expect(runtime.validation.syntaxOk).toBe(true)
    expect(fel(runtime, '532')).toEqual([])
    expect(runtime.transactionDispositions).toEqual(bas.transactionDispositions)
  })
})

describe('nya avvisningar ur registret körs i läge logg: mäts men styr inte kvittensen', () => {
  const fall: Array<[string, string, Array<[string, string]>, string]> = [
    ['F-223 (Z03)', 'UTILTS-MOTT-223-KOD', [['STS+7++E88::260', 'STS+7++Z03::260']], 'Z03'],
    ['G2-ELEMENT-MOTT (STS/3055)', 'UTILTS-MOTT-223-3055', [['STS+7++E88::260', 'STS+7++E88::999']], '999'],
    ['F-502 (E04 i E66)', 'UTILTS-MOTT-502-TYP', [['MKS+23+E02::260', 'MKS+23+E04::260']], 'E04'],
    ['F-264 (okänd enhet)', 'UTILTS-MOTT-264-KOD', [['MEA+AAZ++KWH', 'MEA+AAZ++XYZ']], 'XYZ'],
    ['F-506 (okänd produkt)', 'UTILTS-MOTT-506-KOD', [['LIN+++8716867000030:::9', 'LIN+++1234567890123:::9']], '1234567890123'],
    ['G2-ELEMENT-MOTT (LIN/3055)', 'UTILTS-MOTT-506-3055', [['LIN+++8716867000030:::9', 'LIN+++8716867000030:::8']], '8'],
    ['G2-UTILTS-508-UPPLOSNING (30:806)', 'UTILTS-MOTT-508-PAR', [['DTM+354:15:806', 'DTM+354:30:806']], '806:30'],
    ['F-311-BPI (roll mot 509)', 'UTILTS-MOTT-311-ROLL', [['23-DDQ-E66-T', '23-DGI-E66-T']], 'DGI:DDQ'],
    ['F-311-BPI (suffix mot upplösning)', 'UTILTS-MOTT-311-UPPLOSNING', [['23-DDQ-E66-T', '23-DDQ-E66-S']], 'S:806'],
    ['G2-UTILTS-FRAMTID (512)', 'UTILTS-MOTT-512-FRAMTID', [['DTM+597:202607010020:203', 'DTM+597:202612010020:203']], '2026-12-01T00:20:00+01:00'],
  ]
  for (const [namn, ruleId, andringar, varde] of fall) {
    it(`${namn}: ${ruleId} mäts med regel-id och utgåva`, () => {
      const runtime = runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ...andringar))
      // Fixturen är mottagen före 2026-12-31, då 311-ROLL blir aktiv (SIM-11, eget prov i r4456-e66-series-basis).
      expect(periodAt(ruleId, utiltsRegelTidpunkt(energyHandoffMessage())).lage).toBe('logg')
      expect(matt(runtime, ruleId)).toEqual([expect.objectContaining({ ruleId, editionHash: editionHash(), varde, erc: getRule(ruleId).vidFel.kod })])
      expect(runtime.validation.issues.filter((i) => i.code === `UTILTS_REGEL_${ruleId}`)).toEqual([])
    })
  }

  it('F-509 och F-254-513: saknad underordnad roll och saknad anläggningstyp mäts som 41', () => {
    const runtime = runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ["NAD+DDQ'\n", ''], ["CCI+++E12::260'\nCAV+E17::260'\n", '']))
    expect(matt(runtime, 'UTILTS-MOTT-509-SAKNAS')).toEqual([expect.objectContaining({ erc: '41', falt: '509', transaktion: null })])
    expect(matt(runtime, 'UTILTS-MOTT-513-SAKNAS')).toEqual([expect.objectContaining({ erc: '41', falt: '513', transaktion: 'GRIDEX2607E66001' })])
  })

  it('G2-UTILTS-E10-E50: värden för en känd anläggning utanför leveransen mäts som UTILTS-ERR E50', () => {
    const matchad = (supplyFrom: string, supplyTo: string | null): EdielMessageRow => ({
      ...energyHandoffMessage(),
      parsed_payload: { utiltsTransactionMatches: [{ transactionReference: 'GRIDEX2607E66001', externalMeteringPointId: '735999260731000007',
        meteringPointId: 'meter-tenant-a', gridOwnerId: 'grid-a', matchStatus: 'matched', supplyFrom, supplyTo }] },
    })
    const utanfor = runUtiltsRuntimeForMessage(matchad('2026-08-01T00:00:00+02:00', null))
    expect(matt(utanfor, 'UTILTS-MOTT-E50-LEVERANS')).toEqual([expect.objectContaining({ vidFel: '531 E50', transaktion: 'GRIDEX2607E66001' })])
    expect(utanfor.ackPlan.utiltsErrCodes).not.toContain('E50')
    expect(matt(runUtiltsRuntimeForMessage(matchad('2026-06-01T00:00:00+02:00', null)), 'UTILTS-MOTT-E50-LEVERANS')).toEqual([])
    expect(matt(runUtiltsRuntimeForMessage(matchad('2026-06-01T00:00:00+02:00', '2026-07-01T00:10:00+02:00')), 'UTILTS-MOTT-E50-LEVERANS')).toHaveLength(1)
    // Utan leveransperiod i matchningen prövas inget (karantänen ägs av steg 9).
    expect(matt(bas, 'UTILTS-MOTT-E50-LEVERANS')).toEqual([])
  })

  it('G2-ELEMENT-MOTT: en SEQ utan observationsnummer mäts som 41/514', () => {
    const runtime = runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ['SEQ++1', 'SEQ+']))
    expect(matt(runtime, 'UTILTS-MOTT-514-SAKNAS')).toEqual([expect.objectContaining({ erc: '41', falt: '514' })])
  })
})

describe('regler för meddelanden som i dag stoppas före kvittensen (läge logg)', () => {
  const kontroll = (raw: string, typ: string) => utiltsRegisterKontroll({ rawPayload: raw, messageCode: typ, at: AT, mottagenAt: AT })

  it('F-202: okänd dokumentkod mäts som 42/202 på familjenivå', () => {
    const raw = somTyp('Z99', '23-DDQ-E66-T')
    expect(kontroll(raw, 'Z99').loggade).toEqual([expect.objectContaining({ ruleId: 'UTILTS-MOTT-202-KOD', erc: '42', falt: '202', varde: 'Z99' })])
  })

  it('F-312 och G2-UTILTS-UNH-KATALOG: fel version och fel meddelandeidentitet mäts', () => {
    const raw = energyHandoffMessage().raw_payload!.replace('UNH+1+UTILTS:D:02B:UN:E5SE5A', 'UNH+1+UTILTS:D:96A:UN:E5SE1B')
    const loggade = kontroll(raw, 'E66').loggade
    expect(loggade).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'UTILTS-MOTT-312-KOD', falt: '312', varde: 'E5SE1B' }),
      expect.objectContaining({ ruleId: 'UTILTS-MOTT-UNH-KATALOG', varde: '0054:96A' }),
    ]))
  })

  it('F-311: en okänd BPI mäts som 42/311 (i dag stoppas den i policyn utan kvittens)', () => {
    expect(() => runUtiltsRuntimeForMessage(med(energyHandoffMessage(), ['23-DDQ-E66-T', '23-DDQ-E66-X'])))
      .toThrow('utilts_application_reference_not_allowed:E66:23-DDQ-E66-X')
    expect(kontroll(somTyp('E66', '23-DDQ-E66-X'), 'E66').loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-311-BPI'))
      .toEqual([expect.objectContaining({ erc: '42', falt: '311', varde: '23-DDQ-E66-X' })])
  })

  it('G-E16-E31T-BPI: E31-T mäts som 42/311 medan E31-S godtas', () => {
    const t = kontroll(somTyp('E31', '23-DDQ-E31-T'), 'E31').loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-311-BPI')
    expect(t).toEqual([expect.objectContaining({ erc: '42', falt: '311', varde: '23-DDQ-E31-T' })])
    expect(kontroll(somTyp('E31', '23-DDQ-E31-S'), 'E31').loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-311-BPI')).toEqual([])
  })

  it('G2-S05-PROCESSTYP: S05 med processtyp i BPI godtas vid mottagning men inte vid sändning', () => {
    expect(kontroll(somTyp('S05', '23-DDQ-S05-A06'), 'S05').loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-311-BPI')).toEqual([])
    expect(resolveVerifiedUtiltsApplicationReference({ messageCode: 'S05', applicationReference: '23-DDQ-S05-A06', mottagenVid: AT })).toBe('23-DDQ-S05-A06')
    expect(() => resolveVerifiedUtiltsApplicationReference({ messageCode: 'S05', applicationReference: '23-DDQ-S05-A06' }))
      .toThrow('utilts_application_reference_not_allowed:S05:23-DDQ-S05-A06')
    expect(() => resolveVerifiedUtiltsApplicationReference({ messageCode: 'S05', applicationReference: '23-DDQ-S05-Q99', mottagenVid: AT }))
      .toThrow('utilts_application_reference_not_allowed')
  })

  it('F-254-513 och F-511: avräkningsmetod och kodtyp i PIA prövas i E31', () => {
    const raw = somTyp('E31', '23-DDQ-E31-S')
      .replace("CCI+++E12::260'", "PIA+1+A06:XX:SVK:260'\nCCI+++E02::260'\nCAV+E09::260'\nCCI+++E12::260'")
    const loggade = kontroll(raw, 'E31').loggade
    expect(loggade).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: 'UTILTS-MOTT-254-KOD', falt: '254', varde: 'E09' }),
      expect.objectContaining({ ruleId: 'UTILTS-MOTT-511-7143', falt: '511', varde: 'XX' }),
    ]))
    const utanMetod = kontroll(somTyp('E31', '23-DDQ-E31-S'), 'E31').loggade
    expect(utanMetod).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: 'UTILTS-MOTT-254-SAKNAS', erc: '41', falt: '254' })]))
  })

  it('G2-UTILTS-FRAMTID: framtida 532 och 530a mäts, men inte utan mottagningstid', () => {
    const raw532 = somTyp('E31', '23-DDQ-E31-S').replace("STS+7++E88::260'", "STS+7++E88::260'\nDTM+368:202612010000:203'")
    expect(kontroll(raw532, 'E31').loggade).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: 'UTILTS-MOTT-532-FRAMTID', falt: '532' })]))
    expect(utiltsRegisterKontroll({ rawPayload: raw532, messageCode: 'E31', at: AT }).loggade.filter((m) => m.ruleId === 'UTILTS-MOTT-532-FRAMTID')).toEqual([])
    const raw530 = energyHandoffMessage().raw_payload!.replace("QTY+136:500'", "QTY+220:500'\nDTM+597:202612010000:203'")
    expect(kontroll(raw530, 'E66').loggade).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: 'UTILTS-MOTT-530A-FRAMTID', falt: '530a' })]))
  })
})
