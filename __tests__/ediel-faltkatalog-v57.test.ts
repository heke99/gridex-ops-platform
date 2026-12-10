// Karakterisering av steg 6: de gamla fältkatalogerna (prodat26AFieldMatrix.ts och
// utiltsFieldMatrix.ts) ersätts av regelregistret utan att något fältkrav försvinner.
// Ägarbeslut 2026-12-10: matrisen vinner, katalogen fyller luckor.
// Cellerna och katalogens värden står i quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json,
// skriven ur katalogerna innan de togs bort.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { faltkrav, faltkravMatrisLogg } from '@/lib/ediel/rulebook/faltkrav'
import { getRule } from '@/lib/ediel/rules/registry'

type Cell = {
  familj: 'PRODAT' | 'UTILTS'
  meddelande: string
  falt: string
  semantik?: string
  katalog: string
  matris: string[] | null
  galler: string
  kalla: 'matris' | 'matris-logg' | 'katalog' | 'ingen'
  matrisVarde?: string
  id?: string
}
const data = JSON.parse(readFileSync('quality/sources/ediel-faltkatalog-v57/FALTKATALOG_LUCKOR_v57.json', 'utf8')) as {
  celler: Cell[]
  sammanfattning: { celler: number; luckor: number; skillnader: number }
}

describe('fältkraven ur registret (karakterisering före/efter)', () => {
  it('ger det gällande värdet för varje katalogcell', () => {
    const avvikande = data.celler.filter((c) => faltkrav(c.familj, c.meddelande, c.falt, { semantik: c.semantik }) !== c.galler)
    expect(avvikande).toEqual([])
  })

  it('inget fältkrav försvinner: varje cell har katalogens värde', () => {
    expect(data.celler.filter((c) => c.galler !== c.katalog)).toEqual([])
  })

  it('de 37 skillnaderna: matrisens värde körs i läget logg och kan jämföras', () => {
    const skillnader = data.celler.filter((c) => c.kalla === 'matris-logg')
    expect(skillnader.length).toBe(37)
    expect(data.sammanfattning.skillnader).toBe(37)
    for (const c of skillnader) {
      expect(c.matrisVarde).not.toBe(c.katalog)
      expect(faltkravMatrisLogg(c.familj, c.meddelande, c.falt, { semantik: c.semantik })).toBe(c.matrisVarde)
    }
    // Z14 209: katalogen D gäller, matrisen säger R.
    expect(faltkrav('PRODAT', 'Z14', '209')).toBe('D')
    expect(faltkravMatrisLogg('PRODAT', 'Z14', '209')).toBe('R')
    expect(faltkravMatrisLogg('PRODAT', 'Z03', '217')).toBeNull()
  })

  it('matrisen gäller där den är enig med katalogen, och oeniga varianter ger D', () => {
    // Z06 508: Z06E O, Z06F R, Z06G O; katalogen D.
    expect(faltkrav('PRODAT', 'Z06', '508')).toBe('D')
    expect(data.celler.filter((c) => c.kalla === 'matris').length).toBeGreaterThan(500)
  })

  it('katalogen fyller luckor med HÄRLEDDA registerregler', () => {
    const luckor = data.celler.filter((c) => c.kalla === 'katalog')
    expect(luckor.length).toBe(data.sammanfattning.luckor)
    const rule = getRule('KAT-PRODAT-Z02-311')
    expect(rule.perioder[0].sakerhet).toBe('HÄRLEDD')
    expect(rule.perioder[0].kalla.dokument).toBe('gammal fältkatalog lib/ediel/prodat/prodat26AFieldMatrix.ts')
    expect(faltkrav('PRODAT', 'Z02', '311')).toBe('R')
    expect(faltkrav('UTILTS', 'E30', '311', { semantik: 'application_reference' })).toBe('R')
  })

  it('ett fält som inte används i meddelandet ger -', () => {
    expect(faltkrav('PRODAT', 'Z01', '225')).toBe('-')
  })
})
