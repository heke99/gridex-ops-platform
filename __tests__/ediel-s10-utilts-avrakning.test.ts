// ediel-defect: F-516-AGG, F-PRODKATALOG, F-VILLKOR
import { describe, expect, it } from 'vitest'
import { utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import { periodAt } from '@/lib/ediel/rules/registry'

const at = '2026-11-02T10:00:00Z'
const e31 = (pia: string, nad: readonly string[], qty = '100') => ["UNA:+.? '", "UNB+UNOC:3+91100:ZZ+21660:ZZ+261101:1000+REF1++23-DDQ-E31-T++1'", "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+E31::260+E1+9+AB'", "DTM+137:202611011000:203'", "DTM+735:?+0100:406'", "MKS+23+E04::260'", "NAD+MS+91100:SVK:260'", "NAD+MR+21660:SVK:260'", "NAD+DDQ'",
  "IDE+24+T1'", "LOC+107+ABC:SVK:260'", ...nad, `PIA+1+${pia}'`, "DTM+324:202611010000202611010100:719'", "DTM+354:60:806'", "MEA+AAZ++KWH'",
  "SEQ++1'", `QTY+136:${qty}'`, "UNT+9+1'", "UNZ+1+REF1'"].join('\n')
const L917 = 'Z04:PC:SVK:260+U85:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z04:BAP:SVK:260'
const M904Q = 'Z04:PC:SVK:260+Z51:PT:SVK:260+Z02:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'
const mätt = (raw: string, id: string) => utiltsRegisterKontroll({ rawPayload: raw, messageCode: 'E31', at }).loggade.filter((m) => m.ruleId === id)

describe('F-516-AGG: fel tecken för aggregat mäts som UTILTS-ERR E98 (läge logg)', () => {
  const L633Q = 'Z01:PC:SVK:260+U65:PT:SVK:260+Z06:OT:SVK:260+Z54:LOD:SVK:260+Z04:BAP:SVK:260'
  it('produktion och förbrukning har motsatta tecken enligt TSP kolumn 38', () => {
    expect(mätt(e31(M904Q, [], '-3'), 'UTILTS-MOTT-E98-AGGREGAT')).toEqual([])
    expect(mätt(e31(M904Q, []), 'UTILTS-MOTT-E98-AGGREGAT')).toEqual([expect.objectContaining({ vidFel: '531 E98', varde: 'POSITIV', transaktion: 'T1' })])
    expect(mätt(e31(L633Q, []), 'UTILTS-MOTT-E98-AGGREGAT')).toEqual([])
    expect(mätt(e31(L633Q, [], '-3'), 'UTILTS-MOTT-E98-AGGREGAT')).toEqual([expect.objectContaining({ vidFel: '531 E98', varde: 'NEGATIV', transaktion: 'T1' })])
    expect(periodAt('UTILTS-MOTT-E98-AGGREGAT', at).lage).toBe('logg')
  })
})

describe('F-PRODKATALOG: 262 och 510 mot tidsserieproduktlistan (läge logg)', () => {
  it('L917 kräver 262 och 510', () => {
    const med = ["NAD+DDK+77777:SVK:260'", "NAD+DDQ+21660:SVK:260'"]
    expect(mätt(e31(L917, med), 'UTILTS-MOTT-PRODUKT-262')).toEqual([])
    expect(mätt(e31(L917, med), 'UTILTS-MOTT-PRODUKT-510')).toEqual([])
    expect(mätt(e31(L917, [med[0]]), 'UTILTS-MOTT-PRODUKT-510')).toEqual([expect.objectContaining({ falt: '510', varde: 'KRAVS:EJ' })])
  })
  it('M904Q anger varken 262 eller 510; medskickat 510 mäts', () => {
    expect(mätt(e31(M904Q, []), 'UTILTS-MOTT-PRODUKT-510')).toEqual([])
    expect(mätt(e31(M904Q, ["NAD+DDQ+21660:SVK:260'"]), 'UTILTS-MOTT-PRODUKT-510')).toEqual([expect.objectContaining({ varde: 'EJ:KRAVS' })])
  })
  it('okänd produkt prövas inte här', () => {
    expect(mätt(e31('Z99:PC:SVK:260+Z99:PT:SVK:260+Z99:OT:SVK:260+Z99:LOD:SVK:260+Z99:BAP:SVK:260', []), 'UTILTS-MOTT-PRODUKT-262')).toEqual([])
  })
})

describe('F-VILLKOR: 507b bara när 507a finns och skiljer sig (läge logg)', () => {
  const med = (huvud: readonly string[], obs: string) => e31(M904Q, []).replace("MEA+AAZ++KWH'", ["MEA+AAZ++KWH'", ...huvud].join('\n')).replace(/QTY\+136:100'/, `QTY+136:100'\nCCI+++Z01'\nCAV+${obs}'`)
  it('507b som skiljer från 507a godtas', () => {
    expect(mätt(med(["CCI+++Z01'", "CAV+10'"], '12'), 'UTILTS-MOTT-507B-VILLKOR')).toEqual([])
  })
  it('507b utan 507a eller lika med 507a mäts', () => {
    expect(mätt(med([], '12'), 'UTILTS-MOTT-507B-VILLKOR')).toEqual([expect.objectContaining({ falt: '507b', varde: 'UTAN_507A:OK' })])
    expect(mätt(med(["CCI+++Z01'", "CAV+10'"], '10'), 'UTILTS-MOTT-507B-VILLKOR')).toEqual([expect.objectContaining({ varde: 'LIKA_507A:OK' })])
  })
})
