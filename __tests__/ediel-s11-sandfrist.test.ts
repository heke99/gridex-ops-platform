// Rättningsplanen: C2-SANDFRIST, G2-Z09B-MANADSSTART (rättningsplanen steg 11)
import { describe, expect, it } from 'vitest'
import { evaluateOwnSendWindow } from '@/lib/ediel/rulebook/ownSendWindow'
import { isStockholmMonthStart } from '@/lib/ediel/rulebook/brpMonthStart'
import { getRule } from '@/lib/ediel/rules/registry'

const now = new Date('2026-12-10T15:00:00+01:00')

describe('Sändfrist för Z08H (C2-SANDFRIST)', () => {
  it('godtar sändning senast hävningsdagen', () => {
    // NY.13, T17: leveransen upphör klockan 00.00 dygnet efter hävningsdagen. Hävningsdag 10 december.
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', '2026-12-11T00:00:00+01:00', now)).toMatchObject({ ok: true, date: '2026-12-10' })
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', '2026-12-20', now).ok).toBe(true)
  })
  it('håller en Z08H efter hävningsdagen', () => {
    // NY.13, T17: hävningsdag 9 december får inte sändas den 10. Det vore bakåt i tiden.
    const result = evaluateOwnSendWindow('Z08H-SANDFONSTER', '2026-12-10T00:00:00+01:00', now)
    expect(result).toMatchObject({ ok: false, date: '2026-12-09', earliest: '2026-12-10' })
  })
  it('regeln är aktiv och belagd i matrisen', () => {
    expect(getRule('Z08H-SANDFONSTER').perioder[0]).toMatchObject({ lage: 'aktiv', matrisId: ['V21-Z08-K05'] })
  })
})

describe('Z09F/G utan retroaktiv tidpunkt (C2-SANDFRIST)', () => {
  it('godtar dagens datum och senare', () => {
    expect(evaluateOwnSendWindow('Z09FG-SANDFONSTER', '2026-12-10', now).ok).toBe(true)
    expect(evaluateOwnSendWindow('Z09FG-SANDFONSTER', '2027-01-01T00:00:00+01:00', now).ok).toBe(true)
  })
  it('håller ett retroaktivt datum', () => {
    expect(evaluateOwnSendWindow('Z09FG-SANDFONSTER', '2026-12-09', now).ok).toBe(false)
  })
})

describe('Z09B kräver månadsstart (G2-Z09B-MANADSSTART)', () => {
  it('godtar dygnsgränsen den första i månaden, även under sommartid', () => {
    expect(isStockholmMonthStart('2027-01-01T00:00:00+01:00')).toBe(true)
    expect(isStockholmMonthStart('2027-07-01T00:00:00+01:00')).toBe(true)
  })
  it('avvisar mitt i månaden och fel klockslag', () => {
    expect(isStockholmMonthStart('2027-01-15T00:00:00+01:00')).toBe(false)
    expect(isStockholmMonthStart('2027-07-01T00:00:00+02:00')).toBe(false)
    expect(isStockholmMonthStart('ogiltig')).toBe(false)
  })
})
